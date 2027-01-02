import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS, ROLES, GUILD, text } from './harness.mjs';
import { idAt } from '../src/watch.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { levelOf, levelUpCard, progress, xpFor, xpForNext } from '../src/levels.mjs';
import { readWatchSettings } from '../src/watch-settings.mjs';

const id = n => String(555000000000000000n + BigInt(n));
const DOOR = id(1), CHAT = id(2), OTHER = id(3), QUIET = id(4), CATEGORY = id(5), WELCOME = id(6), START = id(7), ALERT = id(8), FORUM = id(9), THREAD = id(10), LOG = id(11);
const R = { 5: '810000000000000005', 10: '810000000000000010', 20: '810000000000000020' }, PING = '810000000000000099';
const ME = USERS.other[0], DAY = 86400;

/** The real bot with a server around it. Time only moves when a test says so. */
async function world(env = {}) {
  const t = await setup(), d = t.discord;
  let serial = 0n;
  d.joinChannel = DOOR;
  d.roleNames = Object.entries(R).map(([level, role]) => ({ id: role, name: `Level ${level}` }));
  d.places = [[DOOR, 0], [CHAT, 0], [OTHER, 0], [QUIET, 0, CATEGORY], [CATEGORY, 4], [WELCOME, 0], [ALERT, 0], [FORUM, 15], [THREAD, 11, FORUM]].map(([place, type, parent]) => ({ id: place, type, parent_id: parent ?? null, last_message_id: null }));
  Object.assign(t.env, {
    LEVELS: 'on', LEVEL_ROLES: Object.entries(R).map(e => e.join(':')).join(','), NO_XP_CHANNEL_IDS: CATEGORY,
    WELCOME_CHANNEL_ID: WELCOME, WELCOME_START_CHANNEL_ID: START, WELCOME_IMAGE_URL: 'https://example.com/w.gif',
    RAID_ALERT_CHANNEL_ID: ALERT, RAID_ALERT_ROLE_ID: PING, STAFF_LOG_CHANNEL_ID: LOG, ...env,
  });
  const write = (channel, user, { ago = 10, type = 0, ...more } = {}) => {
    const message = { id: String(BigInt(idAt((t.now() - ago) * 1000)) + ++serial), type, author: { id: user, avatar: null, username: 'someone', global_name: 'Someone' }, ...more };
    const list = d.written.get(channel) ?? [];
    list.push(message); list.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    d.written.set(channel, list);
    d.places.find(c => c.id === channel).last_message_id = list.at(-1).id;
    return message.id;
  };
  /** An account of this many days old. */
  const account = days => { const a = String(BigInt(idAt((t.now() - days * DAY) * 1000)) + ++serial); d.members.set(a, []); return a; };
  const join = (user, ago) => { write(DOOR, user, { type: 7, ago }); return user; };
  const crowd = (n, days, ago = 20) => Array.from({ length: n }, () => join(account(days), ago));
  let most = 0;
  const minute = async (seconds = 60) => { t.advance(seconds); };
  const run = async () => { const from = d.calls.length, all = () => d.calls.length + t.used.database, start = all(); await t.cron(); most = Math.max(most, all() - start); return d.calls.slice(from); };
  const next = async () => { await minute(); return run(); };
  const xp = async (user = ME) => Number((await t.query('SELECT xp FROM member_levels WHERE discord_id=?', [user]))[0]?.xp ?? 0);
  const setXp = (value, user = ME) => t.query('INSERT INTO member_levels (discord_id,xp,last_xp_at,checked_at) VALUES (?1,?2,0,?3) ON CONFLICT DO UPDATE SET xp=?2', [user, value, t.now()]);
  const posts = channel => d.calls.filter(c => c.method === 'POST' && c.path === `/channels/${channel}/messages`).map(c => c.body);
  const press = async (as, button) => { const i = t.interaction(as, { custom_id: button, component_type: 2 }, 3), n = d.replies.length; const ack = await (await t.signed(i)).json(); return { ack, reply: d.replies[n] }; };
  const latest = () => d.calls.findLast(c => c.path.startsWith(`/channels/${ALERT}/messages`) && ['POST', 'PATCH'].includes(c.method)).body;
  const button = label => latest().components[0].components.find(b => b.label.startsWith(label)).custom_id;
  const held = () => [...d.timeouts].filter(([, until]) => until).map(([user]) => user);
  await run(); // the first run only notes where it starts
  return { t, d, write, account, join, crowd, minute, run, next, xp, setXp, posts, press, latest, button, held, most: () => most };
}
const gained = (xp, times) => assert.ok(xp >= 15 * times && xp <= 25 * times, `${xp} XP should be ${times} messages`);

test('level maths', () => {
  assert.equal(levelOf(0), 0);
  for (const level of [1, 5, 10, 60]) { assert.equal(levelOf(xpFor(level)), level); assert.equal(levelOf(xpFor(level) - 1), level - 1); }
  assert.deepEqual(progress(xpFor(5) + 7), { level: 5, into: 7, needed: xpForNext(5) });
});

test('nothing runs until it is turned on', async () => {
  const t = await setup(), before = t.discord.calls.length;
  await t.cron();
  assert.equal(t.discord.calls.length, before);
  assert.equal((await t.query('SELECT data FROM watch_state'))[0].data, '{}');
});

test('old messages don’t count, and one message a minute does', async () => {
  const w = await world();
  w.write(CHAT, ME, { ago: 600 });
  await w.next();
  assert.equal(await w.xp(), 0);
  await w.minute();
  for (let i = 0; i < 8; i++) w.write(CHAT, ME, { ago: 50 - i });
  w.write(OTHER, ME, { ago: 20 });
  await w.run();
  gained(await w.xp(), 1);
  await w.next(); await w.next();
  gained(await w.xp(), 1);
});

test('a late run gives the same XP as one on time', async () => {
  const w = await world();
  await w.minute(600);
  for (let ago = 590; ago > 5; ago -= 30) w.write(CHAT, ME, { ago });
  await w.run();
  gained(await w.xp(), 10);
});

test('no XP for bots, webhooks, joining, quiet channels or their threads', async () => {
  const w = await world();
  await w.minute();
  w.write(CHAT, ME, { author: { id: ME, bot: true } });
  w.write(CHAT, ME, { webhook_id: '1' });
  w.write(CHAT, ME, { type: 7 });
  w.write(QUIET, ME);
  w.d.places.push({ id: id(20), type: 11, parent_id: QUIET, last_message_id: null });
  w.write(id(20), ME);
  await w.run();
  assert.equal(await w.xp(), 0);
  await w.minute();
  w.write(THREAD, ME);
  w.d.places.find(c => c.id === FORUM).last_message_id = THREAD;
  const calls = await w.run();
  gained(await w.xp(), 1);
  assert.ok(!calls.some(c => c.path === `/channels/${FORUM}/messages`), 'a forum has no messages of its own');
});

test('very busy: nobody loses XP and it stays inside the free limit', async () => {
  const w = await world();
  const channels = Array.from({ length: 60 }, (_, i) => { const c = id(100 + i); w.d.places.push({ id: c, type: 0, parent_id: null, last_message_id: null }); return c; });
  const people = channels.map((_, i) => String(700000000000000000n + BigInt(i)));
  for (const p of people) w.d.members.set(p, []);
  await w.minute();
  channels.forEach((c, i) => w.write(c, people[i]));
  for (let i = 0; i < 350; i++) w.write(CHAT, i === 349 ? ME : people[i % 60], { ago: 50 - i / 10 });
  for (let i = 0; i < 12; i++) await w.next();
  const all = await Promise.all([...people, ME].map(p => w.xp(p)));
  assert.ok(all.every(x => x >= 15), 'everyone got theirs, some a few minutes later');
  assert.ok(w.most() <= 48, `${w.most()} requests, and two to connect: the limit is 50`);
});

test('if Discord fails halfway, the next run catches up', async () => {
  const w = await world();
  await w.minute();
  w.write(CHAT, ME);
  w.d.failures.set(`GET /channels/${CHAT}/messages`, { status: 500 });
  await w.run();
  assert.equal(await w.xp(), 0);
  w.d.failures.clear();
  await w.next();
  gained(await w.xp(), 1);
  await w.minute(); w.write(CHAT, ME);
  w.d.failures.set(`GET /guilds/${GUILD}/channels`, { status: 500 });
  await w.run(); w.d.failures.clear(); await w.next();
  gained(await w.xp(), 2);
});

test('two runs at once don’t count twice, and a run that died is forgotten', async () => {
  const w = await world();
  await w.minute(); w.write(CHAT, ME); w.join(ME);
  await Promise.all([w.run(), w.run()]);
  gained(await w.xp(), 1);
  assert.equal(w.posts(WELCOME).length, 1);
  await w.t.query('UPDATE watch_state SET busy_until=?', [w.t.now() + 240]);
  await w.minute(); w.write(CHAT, ME); await w.run();
  gained(await w.xp(), 1);
  await w.minute(200); await w.run();
  gained(await w.xp(), 2);
});

test('reaching a reward swaps the role and sends one DM', async () => {
  const w = await world();
  await w.setXp(xpFor(5) - 5); await w.minute(); w.write(CHAT, ME); await w.run();
  assert.deepEqual(w.d.members.get(ME), [R[5]]);
  await w.setXp(xpFor(10) - 5); await w.minute(); w.write(CHAT, ME); await w.run();
  assert.deepEqual(w.d.members.get(ME), [R[10]], 'one level role at a time');
  assert.equal(w.d.dms.length, 2);
  assert.equal(w.d.dms[1].embeds[0].description, '🎉 You reached **level 10** in DevLounge and got the **Level 10** role!');
  assert.deepEqual([w.d.dms[1].to, w.d.dms[1].allowed_mentions], [ME, { parse: [] }]);
  await w.next(); await w.next();
  assert.equal(w.d.dms.length, 2);
});

test('every new level sends one DM, and a level with a role only its own', async () => {
  const w = await world({ LEVEL_CARDS_URL: 'https://example.com/cards' }), said = () => w.d.dms.map(m => m.embeds[0].description);
  const chat = async who => { await w.minute(); w.write(CHAT, who); await w.run(); };
  await w.setXp(xpFor(2) - 5); await chat(ME); await chat(ME);
  assert.deepEqual(said(), ['🎉 You reached **level 2** in DevLounge!']);
  const [card] = w.d.dms.at(-1).embeds;
  assert.equal(card.thumbnail, undefined); assert.ok(card.author.icon_url);
  assert.equal(w.d.dms[0].embeds[0].image.url, 'https://example.com/cards/level-2.gif');
  assert.equal(w.d.dms[0].to, ME);
  await w.setXp(xpFor(5) - 5); await chat(ME); await chat(ME);
  assert.equal(said().length, 2);
  assert.match(said()[1], /level 5\*\* in DevLounge and got the \*\*Level 5\*\* role/);
  w.d.closedDms.add(ME);
  await w.setXp(xpFor(7) - 5); await chat(ME); w.d.closedDms.clear(); await chat(ME);
  assert.equal(said().length, 2, 'closed DMs aren’t tried again');
});

test('many level ups at once: everyone gets theirs, inside the free limit', async () => {
  const w = await world(), people = Array.from({ length: 40 }, (_, i) => String(700000000000000000n + BigInt(i)));
  for (const p of people) { w.d.members.set(p, []); await w.setXp(xpFor(2) - 5, p); }
  await w.minute(); for (const p of people) w.write(CHAT, p); await w.run();
  assert.ok(w.d.dms.length < 40);
  for (let i = 0; i < 5; i++) await w.next();
  assert.deepEqual(w.d.dms.map(m => m.to).sort(), people);
  assert.ok(w.most() <= 48, `${w.most()} requests`);
});

test('closed DMs still get the role, and a higher role given by hand stays', async () => {
  const w = await world();
  w.d.closedDms.add(ME);
  await w.setXp(xpFor(5)); await w.next();
  assert.deepEqual(w.d.members.get(ME), [R[5]]);
  w.d.members.set(ME, [R[20]]);
  await w.setXp(xpFor(10)); await w.next();
  assert.deepEqual(w.d.members.get(ME), [R[20]]);
});

test('missing permissions: one warning, and the role comes once it is fixed', async () => {
  const w = await world();
  await w.setXp(xpFor(5));
  w.d.failures.set(`PUT /guilds/${GUILD}/members/${ME}/roles`, { status: 403, code: 50013 });
  await w.next(); await w.next(); await w.next();
  assert.equal(w.posts(LOG).length, 1);
  assert.match(w.posts(LOG)[0].content, /Manage Roles/);
  assert.equal(w.d.dms.length, 0);
  w.d.failures.clear(); await w.next();
  assert.deepEqual([w.d.members.get(ME), w.d.dms.length], [[R[5]], 1]);
});

test('leaving hides someone, coming back quietly restores them, and old data goes', async () => {
  const w = await world();
  await w.setXp(xpFor(10)); await w.next();
  w.d.members.delete(ME);
  await w.minute(2 * DAY); await w.run();
  assert.match(text(await w.t.command('mod', 'leaderboard')), /Nobody has a level/);
  w.d.members.set(ME, []);
  await w.minute(); w.join(ME); await w.run();
  assert.deepEqual(w.d.members.get(ME), [R[10]]);
  assert.equal(w.d.dms.length, 1, 'only the first time');
  assert.match(text(await w.t.command('mod', 'leaderboard')), /Level 10/);
  w.d.members.delete(ME);
  await w.minute(2 * DAY); await w.run();
  await w.setXp(1, USERS.troll[0]);
  await w.minute(91 * DAY); await w.run();
  assert.equal(await w.xp(), 0);
});

test('the welcome has the exact text, their picture and the GIF', async () => {
  const w = await world();
  await w.minute(); w.join(ME); await w.run();
  const [m] = w.posts(WELCOME), e = m.embeds[0];
  assert.equal(e.description, `Welcome <@${ME}> to DevLounge. Please head over to <#${START}> to get started!`);
  assert.equal(e.image.url, 'https://example.com/w.gif');
  assert.equal(e.author.name, 'Someone');
  assert.match(e.author.icon_url, /^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/);
  assert.deepEqual(m.allowed_mentions, { parse: [] });
  await w.minute(); w.join(ME); await w.run();
  assert.equal(w.posts(WELCOME).length, 1, 'leaving and rejoining isn’t a way to spam');
});

test('boosts get one message in their own channel, and nothing else does', async () => {
  const BOOSTS = id(60), w = await world({ BOOST_CHANNEL_ID: BOOSTS, BOOST_IMAGE_URL: 'https://example.com/b.gif' }), friend = USERS.troll[0];
  await w.minute();
  w.write(DOOR, ME, { type: 8 }); w.write(DOOR, ME, { type: 10 }); w.write(DOOR, friend, { type: 8 });
  w.write(CHAT, friend, { type: 8 }); w.join(w.account(700));
  await w.run(); await w.next();
  const posts = w.posts(BOOSTS).map(m => m.embeds[0]);
  assert.deepEqual(posts.map(e => e.description), [
    `<@${ME}> just boosted DevLounge **2 times**! Thank you so much for the support 💙\n\nDevLounge is now a **Level 2** server!`,
    `<@${friend}> just boosted DevLounge! Thank you so much for the support 💙`]);
  assert.equal(posts[0].image.url, 'https://example.com/b.gif'); assert.equal(posts[0].author.name, 'Someone');
  assert.deepEqual(w.posts(BOOSTS)[0].allowed_mentions, { parse: [] });
  assert.equal(w.posts(WELCOME).length, 1);
  assert.equal(await w.xp(), 0);
});

test('join messages are deleted after reading, and boosts and chat stay', async () => {
  const w = await world({ DELETE_JOIN_MESSAGES: 'on' }), door = new RegExp(`^/channels/${DOOR}/messages`);
  await w.minute();
  w.write(DOOR, USERS.troll[0], { type: 8 }); w.write(DOOR, USERS.troll[0]);
  const one = w.write(DOOR, ME, { type: 7 });
  await w.run();
  assert.deepEqual(w.d.did('DELETE', door).map(c => c.path), [`/channels/${DOOR}/messages/${one}`]);
  assert.equal(w.posts(WELCOME).length, 1);
  await w.next();
  assert.equal(w.d.did('DELETE', door).length, 1, 'only once');
  await w.minute();
  const ids = [w.write(DOOR, w.account(700), { type: 7 }), w.write(DOOR, w.account(700), { type: 7, author: { id: id(50), bot: true } })];
  w.d.failures.set(`POST /channels/${DOOR}/messages/bulk-delete`, { status: 403, code: 50013 });
  await w.run(); await w.next();
  assert.equal(w.posts(LOG).filter(m => /Manage Messages/.test(m.content)).length, 1);
  assert.equal(w.posts(WELCOME).length, 2, 'people are welcomed anyway, and once');
  w.d.failures.clear(); await w.next();
  assert.deepEqual(new Set(w.d.did('POST', /bulk-delete/).at(-1).body.messages), new Set(ids));
  await w.minute(); w.crowd(130, 700); await w.run(); await w.next();
  assert.deepEqual(w.d.did('POST', /bulk-delete/).slice(-2).map(c => c.body.messages.length), [100, 30]);
});

test('join messages stay when that isn’t turned on', async () => {
  const w = await world();
  await w.minute(); w.join(ME); await w.run();
  assert.equal(w.d.did('DELETE', /messages/).length, 0);
});

test('a shoutout welcomes a few people a minute and holds nobody', async () => {
  const w = await world();
  await w.minute(); w.crowd(200, 700); await w.run();
  assert.equal(w.posts(WELCOME).length, 5);
  for (let i = 0; i < 8; i++) await w.next();
  assert.equal(w.posts(WELCOME).length, 25, 'and the channel isn’t flooded');
  assert.equal(w.held().length, 0);
  assert.equal(w.posts(ALERT).length, 1);
  assert.match(w.latest().embeds[0].description, /mostly older/);
  await w.press('mod', w.button('It’s a raid')); await w.next();
  assert.ok(w.held().length > 0);
});

test('staff hear about it when joins can’t be seen', async () => {
  const w = await world();
  w.d.joinFlags = 1; await w.minute(700); await w.run(); await w.next();
  assert.equal(w.posts(LOG).length, 1);
  assert.match(w.posts(LOG)[0].content, /System Messages Channel/);
});

test('a raid of new accounts turns raid mode on, and nobody is kicked by itself', async () => {
  const w = await world({ DELETE_JOIN_MESSAGES: 'on' });
  await w.minute(); w.crowd(9, 2); await w.run();
  assert.equal(w.posts(ALERT).length + w.held().length, 0);
  await w.minute(120); const raiders = w.crowd(100, 2); await w.run();
  assert.equal(w.posts(ALERT).length, 1, 'one alert, one ping');
  assert.deepEqual(w.posts(ALERT)[0].allowed_mentions, { roles: [PING] });
  assert.match(w.posts(ALERT)[0].embeds[0].description, /100 people joined within a minute, and 100 of them/);
  assert.ok(Date.parse(w.d.invitesPaused) / 1000 > w.t.now());
  assert.equal(w.posts(WELCOME).length, 9, 'only the nine from before are welcomed');
  const first = w.held().length;
  assert.ok(first >= 10 && first < 100, `${first} held in the first minute`);
  assert.match(w.latest().embeds[0].description, /more are next/);
  for (let i = 0; i < 8; i++) await w.next();
  assert.deepEqual(new Set(w.held()), new Set(raiders), 'all of them, within minutes');
  assert.ok(w.most() <= 48, `${w.most()} requests`);
  assert.equal(w.d.did('DELETE', /members/).length, 0);
  await w.minute(); const late = w.join(w.account(900)); await w.run();
  assert.ok(w.held().includes(late), 'anyone new while it is on');
});

test('someone who has chatted here before is never held for joining', async () => {
  const w = await world();
  await w.setXp(20);
  await w.minute(); w.join(ME); w.crowd(12, 1); await w.run(); await w.next();
  assert.ok(!w.held().includes(ME));
  assert.equal(w.held().length, 12);
});

test('undo lets everyone talk again, except people staff muted, and then it only asks', async () => {
  const w = await world();
  await w.minute(); const [muted, longer] = w.crowd(12, 1); await w.run(); await w.next();
  await w.t.query(`INSERT INTO moderation_records (id,guild_id,target_discord_id,target_username,moderator_discord_id,moderator_username,moderator_rank,action,reason,status,duration_seconds,issued_at,expires_at,created_at,updated_at) VALUES ('${'a'.repeat(32)}',?,?,'x','1','m',1,'mute','r','active',9999,?,?,?,?)`, [GUILD, muted, w.t.now(), w.t.now() + 9999, w.t.now(), w.t.now()]);
  w.d.timeouts.set(longer, new Date((w.t.now() + 9 * DAY) * 1000).toISOString());
  await w.press('mod', w.button('False alarm'));
  assert.equal(w.d.invitesPaused, null, 'invites open at once');
  await w.next();
  assert.deepEqual(new Set(w.held()), new Set([muted, longer]));
  assert.match(w.latest().embeds[0].title, /off/);
  await w.minute(); w.crowd(12, 1); await w.run();
  assert.equal(w.held().length, 2);
  assert.match(w.latest().embeds[0].description, /did nothing this time/);
});

test('kicking needs a senior, asks first, and only takes who was held', async () => {
  const w = await world();
  await w.minute(); w.crowd(60, 1); await w.run(); for (let i = 0; i < 4; i++) await w.next();
  assert.match(text((await w.press('mod', w.button('Kick them'))).reply), /doesn’t allow/);
  const { reply } = await w.press('senior', w.button('Kick them'));
  assert.match(reply.embeds[0].title, /Kick 60 people\?/);
  assert.equal(w.d.did('DELETE', /members/).length, 0);
  await w.press('senior', reply.components[0].components[0].custom_id);
  for (let i = 0; i < 5; i++) await w.next();
  assert.equal(w.d.did('DELETE', /members/).length, 60);
  assert.match(w.latest().embeds[0].description, new RegExp(`\\*\\*60\\*\\* kicked by <@${USERS.senior[0]}>`));
});

test('/raid on holds people who joined just before, and it ends by itself', async () => {
  const w = await world();
  await w.minute(); const some = w.crowd(3, 700); await w.run();
  await w.t.command('mod', 'raid', {}, { sub: 'on' });
  assert.ok(w.d.invitesPaused);
  await w.next();
  assert.deepEqual(new Set(w.held()), new Set(some));
  await w.minute(3700); await w.run();
  assert.match(w.latest().embeds[0].title, /off/);
  const edits = w.d.did('PATCH', /messages/).length; await w.next();
  assert.equal(w.d.did('PATCH', /messages/).length, edits);
});

test('a new member who spams is stopped, regulars and new staff aren’t', async () => {
  const w = await world();
  await w.minute(); const spammer = w.join(w.account(700)), helper = w.join(w.account(700)); w.d.members.set(helper, [ROLES.mod]); await w.run();
  await w.minute();
  for (let i = 0; i < 9; i++) for (const who of [spammer, helper, ME]) w.write(CHAT, who, { ago: 30 - i / 2 });
  await w.run();
  assert.deepEqual(w.held(), [spammer]);
  assert.match(w.latest().embeds[0].title, /Spam stopped/);
  assert.equal(w.d.did('POST', /bulk-delete/)[0].body.messages.length, 9);
});

test('three spammers at once are a raid', async () => {
  const w = await world();
  await w.minute(); const three = w.crowd(3, 700); await w.run();
  await w.minute();
  for (let i = 0; i < 9; i++) for (const who of three) w.write(CHAT, who, { ago: 30 - i / 2 });
  await w.run();
  assert.match(w.latest().embeds[0].title, /Raid mode is on/);
  assert.deepEqual(new Set(w.held()), new Set(three));
});

test('missing raid permissions are explained once', async () => {
  const w = await world();
  w.d.failures.set(`PUT /guilds/${GUILD}/incident-actions`, { status: 403, code: 50013 });
  await w.minute(); w.crowd(12, 1); await w.run(); await w.next();
  assert.match(w.latest().embeds[0].description, /couldn’t pause invites/);
  assert.equal(w.posts(LOG).filter(m => /Manage Server/.test(m.content)).length, 1);
});

test('nothing anyone wrote is stored', async () => {
  const w = await world();
  await w.minute(); w.write(CHAT, ME, { content: 'my secret words' }); await w.run();
  const all = JSON.stringify([await w.t.query('SELECT * FROM watch_state'), await w.t.query('SELECT * FROM member_levels')]);
  assert.ok(!all.includes('secret'));
});

test('/rank and the leaderboard answer everyone, ping nobody and have pages', async () => {
  const w = await world(), t = w.t;
  assert.match(text(await t.command('troll', 'rank')), /don’t have a level yet/);
  for (let i = 0; i < 23; i++) await w.setXp(90000 - i, String(700000000000000000n + BigInt(i)));
  await w.setXp(xpFor(3) + 100);
  const rank = await t.command('other', 'rank');
  assert.match(text(rank), /Level 3/); assert.match(text(rank), /#24/); assert.match(text(rank), /100 \/ 295 XP/);
  assert.ok(rank.embeds[0].thumbnail.url);
  assert.match(text(await t.command('mod', 'rank', { user: 'other' })), new RegExp(`<@${ME}> is`));
  const board = await t.command('other', 'leaderboard'), row = board.components[0].components;
  assert.equal(board.embeds[0].description.match(/<@/g).length, 11, 'ten, and themselves');
  for (const reply of [rank, board]) assert.deepEqual(reply.allowed_mentions, { parse: [] });
  assert.deepEqual(row.map(b => [b.label ?? b.emoji.name, b.disabled]), [['◀️', true], ['Page 1 of 3', true], ['▶️', false]]);
  const other = await w.press('troll', row[2].custom_id);
  assert.equal(other.ack.data.flags, 64); assert.equal(other.reply, undefined, 'only who opened it turns the pages');
  assert.match((await w.press('other', row[2].custom_id)).reply.embeds[0].description, /^\*\*11\.\*\*/);
  assert.match((await w.press('other', `lb:${ME}:99`)).reply.embeds[0].description, /^\*\*21\.\*\*/);
  const ack = async name => (await (await t.signed(t.interaction('other', { name, options: [] }))).json());
  assert.deepEqual([await ack('rank'), await ack('modlogs')], [{ type: 5 }, { type: 5, data: { flags: 64 } }]);
});

test('ready-made cards: every one the bot can ask for exists', async () => {
  const LEVEL_CARDS_URL = 'https://example.com/cards/', w = await world({ LEVEL_CARDS_URL }), t = w.t;
  const seen = [], see = e => { seen.push(e.image.url); return e.image.url; };
  await w.setXp(xpFor(12) + 5);
  const [rank] = (await t.command('other', 'rank')).embeds;
  assert.equal(see(rank), 'https://example.com/cards/level-12.gif');
  assert.equal(rank.title, undefined); assert.ok(rank.thumbnail.url); assert.match(rank.description, /#1/);
  const [banner, list] = (await t.command('other', 'leaderboard')).embeds;
  assert.equal(see(banner), 'https://example.com/cards/leaderboard.gif');
  assert.equal(see(list), 'https://example.com/cards/divider.gif');
  assert.match(list.description, /Level 12/);
  await w.next();
  assert.equal(see(w.d.dms.at(-1).embeds[0]), 'https://example.com/cards/level-12.gif', 'past the reward level: the normal card');
  for (const { level } of readWatchSettings({ LEVEL_ROLES: JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')).vars.LEVEL_ROLES }).settings.levelRoles) {
    assert.match(levelUpCard({ levelCards: 'x' }, level), /up-/); seen.push(levelUpCard({ levelCards: 'x' }, level));
  }
  for (const level of [0, 100]) seen.push(levelUpCard({ levelCards: 'x' }, level));
  for (const url of seen) assert.ok(existsSync(new URL(`../assets/wall/levels/${url.split('/').at(-1)}`, import.meta.url)), url);
  await w.setXp(xpFor(101));
  const [high] = (await t.command('other', 'rank')).embeds;
  assert.deepEqual([high.title, high.image], ['Level 101', undefined]);
});

test('turning the join message on is noticed by the next run', async () => {
  const w = await world();
  w.d.joinFlags = 1; await w.minute(700); await w.run();
  w.d.joinFlags = 0; await w.minute(); w.join(ME); await w.run();
  assert.equal(w.posts(WELCOME).length, 1);
});

test('a wrong setting only turns off its own part, and staff hear about it', async () => {
  const good = { LEVELS: 'on', LEVEL_ROLES: `10:${R[10]}, 5:${R[5]}`, WELCOME_CHANNEL_ID: ME, WELCOME_START_CHANNEL_ID: ME };
  assert.deepEqual(readWatchSettings(good).settings.levelRoles.map(r => r.level), [5, 10]);
  assert.deepEqual(readWatchSettings(good).problems, []);
  for (const [change, pattern] of [[{ LEVEL_ROLES: `five:${R[5]}` }, /LEVEL_ROLES/], [{ LEVEL_ROLES: `5:${R[5]},5:${R[10]}` }, /LEVEL_ROLES/], [{ WELCOME_START_CHANNEL_ID: '' }, /START/], [{ NO_XP_CHANNEL_IDS: 'general' }, /NO_XP/], [{ RAID_ALERT_CHANNEL_ID: '#x' }, /RAID_ALERT/]]) assert.match(readWatchSettings({ ...good, ...change }).problems.join(), pattern);
  const w = await world({ LEVEL_ROLES: 'five:5' });
  await w.minute(); w.write(CHAT, ME); w.join(ME); await w.run();
  gained(await w.xp(), 1);
  assert.equal(w.posts(WELCOME).length, 1);
  assert.equal(w.posts(LOG).length, 1);
});

const reactions = w => w.d.calls.filter(c => c.method === 'PUT' && c.path.includes('/reactions/')).map(c => c.path);
const starOn = m => `/channels/${OTHER}/messages/${m}/reactions/${encodeURIComponent('✨')}/@me`;

test('showcase: every new message gets one star, and nothing else does', async () => {
  const w = await world({ SHOWCASE_CHANNEL_ID: OTHER, LEVELS: '', RAID_ALERT_CHANNEL_ID: '' });
  w.write(OTHER, ME, { ago: 600 });
  await w.minute();
  const post = w.write(OTHER, ME), reply = w.write(OTHER, ME, { type: 19 });
  w.write(OTHER, ME, { author: { id: ME, bot: true } });
  w.write(CHAT, ME);
  await w.run(); await w.next();
  assert.deepEqual(reactions(w), [post, reply].map(starOn));
});

test('showcase: a busy minute, a deleted post and Discord failing', async () => {
  const w = await world({ SHOWCASE_CHANNEL_ID: OTHER });
  await w.minute();
  const posts = Array.from({ length: 25 }, (_, i) => w.write(OTHER, ME, { ago: 40 - i }));
  w.d.failures.set(`PUT /channels/${OTHER}/messages/${posts[3]}`, { status: 404, code: 10008 });
  await w.run(); await w.next(); await w.next();
  assert.deepEqual(reactions(w), posts.map(starOn));
  assert.ok(w.most() <= 48);
  w.d.failures.clear();
  await w.minute();
  const late = w.write(OTHER, ME);
  w.d.failures.set(`PUT /channels/${OTHER}/messages/${late}`, { status: 500 });
  await w.run();
  w.d.failures.clear();
  const tried = reactions(w).length;
  await w.next(); await w.next();
  assert.deepEqual(reactions(w).slice(tried), [starOn(late)]);
});

test('showcase: without permission, staff hear about it once and the rest keeps working', async () => {
  const w = await world({ SHOWCASE_CHANNEL_ID: OTHER });
  w.d.failures.set(`PUT /channels/${OTHER}/messages`, { status: 403, code: 50013 });
  for (let i = 0; i < 3; i++) { await w.minute(); w.write(OTHER, ME); await w.run(); }
  assert.equal(w.posts(LOG).filter(m => /can’t react/.test(m.content)).length, 1);
  gained(await w.xp(), 3);
});
