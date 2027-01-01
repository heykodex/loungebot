import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS } from './harness.mjs';
import { PANELS, WEBSITE, SCAMS } from '../src/panels.mjs';
import { GUIDES } from '../src/guides.mjs';
import { CATEGORIES } from '../src/tickets.mjs';

const boot = async () => { const t = await setup(); t.env.STAFF_API_SECRET = 'secret'; t.env.PANEL_IMAGES_URL = 'https://example.com/a/'; t.discord.invites.set('studio', { guild: { id: '910000000000000009', name: 'Ceazy' }, expires_at: null }); return t; };
const send = async (t, as, type, data, extra = {}) => {
  const before = t.discord.replies.length, res = await (await t.signed({ ...t.interaction(as, data), type, ...extra })).json();
  return { res, reply: t.discord.replies.length > before ? t.discord.replies.at(-1) : null };
};
const press = (t, custom_id, values, extra) => send(t, 'other', 3, { custom_id, values }, extra);
const panel = async (t, message, permissions = '8', invite = 'https://discord.gg/studio') => {
  const i = t.interaction('boss', { name: 'panel', options: [{ name: 'message', value: message }, ...(invite ? [{ name: 'invite', value: invite }] : [])] });
  i.member.permissions = permissions; i.channel_id = '555000000000000001';
  await t.signed(i);
  return t.discord.channel.at(-1);
};
const size = e => [e.title, e.description, e.footer?.text, ...(e.fields ?? []).flatMap(f => [f.name, f.value])].join('').length;

test('/panel posts every message within Discord’s limits, for administrators only', async () => {
  const t = await boot();
  t.discord.places.push({ id: '555000000000000077', type: 0, name: '📜・rules' }, { id: '555000000000000078', type: 0, name: 'staff-rules' });
  assert.equal(await panel(t, 'info', '0'), undefined);
  for (const id of Object.keys(PANELS)) {
    const post = await panel(t, id), [e] = post.embeds;
    assert.match(e.image.url, /^attachment:\/\/[a-z-]+\.gif$/);
    const up = t.discord.uploads.at(-1); // the banner itself goes with the message
    assert.ok(e.image.url.endsWith(`/${up.name}`) && up.text === `GIF89a /a/${up.name}` && up.type === undefined, id);
    assert.ok(size(e) < 6000 && e.fields.every(f => f.value.length <= 1024), id);
    assert.deepEqual(post.allowed_mentions, { parse: [] });
    assert.ok(post.components.every(r => r.components.length <= 5));
  }
  const info = JSON.stringify(await panel(t, 'info'));
  t.discord.places.push({ id: '555000000000000080', type: 0, name: '│・chat' }, { id: '555000000000000081', type: 0, name: '🎭・roles' });
  const full = JSON.stringify(await panel(t, 'info'));
  assert.ok(full.includes('3. Pick your roles in <#555000000000000081>\\n4. Say hi in <#555000000000000080>'));
  t.discord.banners = false; // the file can't be read: the message still goes out, with the link
  assert.equal((await panel(t, 'info')).embeds[0].image.url, 'https://example.com/a/info.gif');
  assert.ok(info.includes('<#555000000000000077>') && !info.includes('0078') && info.includes('3. Say hi in **#chat**') && !/roles in/.test(info) && !/certified/i.test(info));
});

test('the Ceazy button answers with our invite, and it only posts with one that keeps working', async () => {
  const t = await boot(), post = await panel(t, 'ceazy', '8', '<https://discord.com/invite/studio?event=1>');
  assert.deepEqual(post.components, [{ type: 1, components: [{ type: 2, style: 1, label: 'Join Ceazy', custom_id: 'cz:join:studio' }] }]);
  const { res, reply } = await press(t, post.components[0].components[0].custom_id);
  assert.deepEqual(res, { type: 5, data: { flags: 64 } }, 'only they see the answer');
  assert.match(reply.content, /\nhttps:\/\/discord\.gg\/studio$/);
  assert.match(JSON.stringify(post.embeds), /DevLounge earns a share/);
  t.discord.invites.set('home', { guild: { id: '900000000000000001', name: 'DevLounge' }, expires_at: null });
  t.discord.invites.set('short', { guild: { id: '910000000000000009', name: 'Ceazy' }, expires_at: '2030-01-01T00:00:00Z' });
  const sent = t.discord.channel.length;
  for (const [invite, answer] of [[null, /Paste the Ceazy invite/], ['https://evil.example/discord.gg/studio', /Paste the Ceazy invite/], ['https://discord.gg/gone', /doesn’t work/], ['https://discord.gg/home', /is for DevLounge/], ['https://discord.gg/short', /stops working/]]) {
    await panel(t, 'ceazy', '8', invite);
    assert.match(JSON.stringify(t.discord.replies.at(-1)), answer);
  }
  assert.equal(t.discord.channel.length, sent, 'nothing was posted');
});

test('the RoSchool message says which classes cost money, and its button answers with their invite', async () => {
  const t = await boot(), post = await panel(t, 'roschool'), [free, paid] = post.embeds[0].fields;
  assert.deepEqual([free.name, paid.name], ['🎓 Free classes', '💳 Paid classes']);
  for (const name of ['Animation', 'Visual', 'Sound']) assert.ok(free.value.includes(name) && !paid.value.includes(name), name);
  for (const name of ['Scripting', 'Building', 'Modeling', 'Graphics']) assert.ok(paid.value.includes(name) && !free.value.includes(name), name);
  assert.match(JSON.stringify(post.embeds), /affiliate/);
  assert.deepEqual(post.components[1].components, [{ type: 2, style: 1, label: 'More Courses', custom_id: 'rs:join:studio' }]);
  const { res, reply } = await press(t, 'rs:join:studio');
  assert.deepEqual(res, { type: 5, data: { flags: 64 } });
  assert.equal(reply.content, 'Here’s your invite to RoSchool:\nhttps://discord.gg/studio');
  await panel(t, 'roschool', '8', null);
  assert.match(JSON.stringify(t.discord.replies.at(-1)), /Paste the RoSchool invite/);
});

test('every RoSchool guide opens privately, fits in Discord, and keeps the invite', async () => {
  const t = await boot(), [{ components: [topics] }] = (await panel(t, 'roschool')).components;
  assert.equal(topics.custom_id, 'rs:open:studio');
  assert.deepEqual(topics.options.map(o => o.value), Object.keys(GUIDES));
  for (const { value, label, description } of topics.options) {
    assert.ok(label.length <= 100 && description.length <= 100);
    const { res, reply } = await press(t, topics.custom_id, [value]), [e] = reply.embeds;
    assert.deepEqual(res, { type: 5, data: { flags: 64 } }, 'only they see it');
    assert.ok(e.title.startsWith(GUIDES[value].label) && /RoSchool/.test(e.footer.text));
    assert.ok(size(e) < 6000 && e.fields.length <= 25 && e.fields.every(f => f.name.length <= 256 && f.value.length <= 1024), value);
    assert.ok(e.fields.every(f => (f.value.match(/```/g) ?? []).length % 2 === 0 && (f.value.match(/\*\*/g) ?? []).length % 2 === 0), value);
    const [again] = reply.components[0].components;
    assert.equal(again.options.find(o => o.default).value, value);
    assert.equal(reply.components[1].components[0].custom_id, 'rs:join:studio');
    assert.deepEqual((await press(t, again.custom_id, [value])).res, { type: 6 }, 'the next one replaces it');
  }
  for (const bad of ['constructor', 'nope', undefined]) assert.match(JSON.stringify((await press(t, 'rs:next:studio', bad && [bad])).reply), /That guide is gone/);
});

test('website parts and scams open privately, then change in place', async () => {
  const t = await boot();
  for (const [key, topics] of [['in', WEBSITE], ['sc', SCAMS]]) {
    for (const id of Object.keys(topics)) {
      const { res, reply } = await press(t, `${key}:open`, [id]);
      assert.deepEqual(res, { type: 5, data: { flags: 64 } });
      assert.equal(reply.embeds[0].title, topics[id].label);
      assert.ok(reply.components[1].components.every(b => /^https:\/\/(appeal\.)?devlounge\.cc/.test(b.url)));
    }
    assert.deepEqual((await press(t, `${key}:next`, [Object.keys(topics)[1]])).res, { type: 6 });
    assert.match(JSON.stringify((await press(t, `${key}:open`, ['constructor'])).reply), /is gone/);
  }
});

test('a ticket: button, type, form, and the website opens it', async () => {
  const t = await boot();
  const { res, reply } = await press(t, 'tk:start');
  assert.deepEqual(res, { type: 5, data: { flags: 64 } });
  assert.deepEqual(reply.components[0].components[0].options.map(o => o.value), Object.keys(CATEGORIES));
  for (const [id, c] of Object.entries(CATEGORIES)) for (const form of [await press(t, 'tk:pick', [id]), await press(t, `tk:new:${id}`)]) {
    assert.equal(form.res.type, 9);
    assert.equal(form.res.data.components.length, c.fields.length);
    for (const { components: [f] } of form.res.data.components) assert.ok(f.label.length <= 45 && f.placeholder.length <= 100 && f.max_length <= 4000);
  }
  assert.equal((await press(t, 'tk:new:nope')).res.type, 4);

  t.discord.web = () => Response.json({ ok: true, id: 'TK-ABCD2345', url: 'https://devlounge.cc/tickets/TK-ABCD2345' });
  const form = { custom_id: 'tk:form:help', components: [['subject', 'My role'], ['details', 'It is **missing** since Monday'], ['proof', ' ']].map(([custom_id, value]) => ({ type: 1, components: [{ type: 4, custom_id, value }] })) };
  const made = await send(t, 'other', 5, form, { message: { flags: 64 } });
  assert.deepEqual(made.res, { type: 6 }, 'the private menu turns into the answer');
  assert.equal(made.reply.components[0].components[0].url, 'https://devlounge.cc/tickets/TK-ABCD2345');
  const call = t.discord.webCalls.at(-1);
  assert.deepEqual(call.body, { action: 'create', userId: USERS.other[0], username: USERS.other[1], category: 'help', answers: { subject: 'My role', details: 'It is **missing** since Monday' } });
  assert.deepEqual((await send(t, 'other', 5, form, { message: { flags: 0 } })).res, { type: 5, data: { flags: 64 } }, 'a shared message is left alone');

  t.discord.web = () => Response.json({ ok: false, error: 'You already have 5 open tickets.' });
  const no = (await send(t, 'other', 5, form)).reply;
  assert.match(no.embeds[0].description, /5 open tickets/);
  assert.match(no.embeds[0].fields[1].value, /since Monday/, 'what they typed isn’t lost');
});

test('the bot’s profile: picture, banner and About Me, and the old text is printed first', async () => {
  const { setProfile, ABOUT } = await import('../scripts/profile.mjs'), calls = [], said = [], log = console.log;
  console.log = x => said.push(x);
  try { await setProfile('secret-token', async (url, o) => { calls.push([o.method, url.split('/v10')[1], o.body && JSON.parse(o.body)]); return Response.json({ username: 'bot', avatar: 'a', banner: 'b', description: 'the old text' }); }); } finally { console.log = log; }
  assert.deepEqual(calls.map(c => c.slice(0, 2).join(' ')), ['GET /applications/@me', 'GET /users/@me', 'PATCH /users/@me', 'PATCH /applications/@me']);
  assert.ok(calls[2][2].avatar.startsWith('data:image/png;base64,') && calls[2][2].banner.startsWith('data:image/gif;base64,') && !('username' in calls[2][2]));
  assert.ok(ABOUT.length <= 400 && calls[3][2].description === ABOUT);
  assert.ok(said[0].includes('the old text') && !said.join('').includes('secret-token'));
  await assert.rejects(setProfile('secret-token', async () => new Response('no', { status: 401 })), /Discord 401/);
});

test('/goal is for administrators, and hands the goal to the live connection', async () => {
  const t = await boot(), asked = [];
  const ask = async (permissions, options) => { const i = t.interaction('boss', { name: 'goal', options }); i.member.permissions = permissions; i.channel_id = '555000000000000001'; await t.signed(i); return JSON.stringify(t.discord.replies.at(-1)); };
  const members = [{ name: 'members', value: 1250 }];
  assert.match(await ask('8', members), /live connection is off/);
  let answer = { count: 1124, goal: 1250, channel: '555000000000000001', posted: true };
  t.env.LOG = { idFromName: n => n, get: () => ({ fetch: async (_url, init) => { asked.push(JSON.parse(init.body)); return Response.json(answer); } }) };
  assert.match(await ask('0', members), /Only administrators/);
  assert.equal(asked.length, 0);
  assert.match(await ask('8', members), /goal is \*\*1,250\*\* members/);
  assert.deepEqual(asked, [{ goal: { goal: 1250, here: '555000000000000001' } }]);
  answer = { error: 'Pick a higher goal.' };
  assert.match(await ask('8', members), /Pick a higher goal/);
  answer = { cursors: {}, connected: true, waiting: 0 }; // what the connection's older code says, right after an update
  const early = await ask('8', members);
  assert.match(early, /just updated/); assert.doesNotMatch(early, /NaN|undefined/);
});
