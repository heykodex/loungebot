import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createLogConnection } from '../src/log-connection.mjs';
import { pack, toEmbed, madeAt } from '../src/log-cards.mjs';
import { setup, USERS, GUILD, PNG } from './harness.mjs';

const LOG = '700000000000000001', CHAT = '700000000000000002', VC1 = '700000000000000003', VC2 = '700000000000000004', FORUM = '700000000000000005', STAFFCAT = '700000000000000006', SECRET = '700000000000000007', ME = '900000000000000002';
const BANNER = readFileSync(new URL('../assets/wall-2/member-goal.gif', import.meta.url));
const ADMIN_VIEW = String(1024 | 128);
const snow = ms => String(BigInt(ms - 1420070400000) << 22n);

/** The live connection with Discord's side played by the test. */
function live({ env = {}, intentsOff = false } = {}) {
  let t = Date.UTC(2026, 11, 25, 12);
  const db = new DatabaseSync(':memory:'), sockets = [], posts = [], banners = [], clock = { get now() { return t; } }, status = { code: 200 };
  const store = { alarm: null, sql: { exec: (q, ...a) => { const s = db.prepare(q); const r = /^\s*(SELECT)/i.test(q) ? s.all(...a) : (s.run(...a), []); return { toArray: () => r }; } },
    setAlarm: async at => { store.alarm = at; }, transactionSync: f => { db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const open = async url => { const on = {}, ws = { url, sent: [], closedWith: null, addEventListener: (n, f) => { on[n] = f; }, send: x => ws.sent.push(JSON.parse(x)), close: c => { ws.closedWith = c; }, emit: (n, e) => on[n]?.(e) }; sockets.push(ws); return ws; };
  const fetcher = async (url, init) => {
    if (url.endsWith('/member-goal.gif')) return new Response(BANNER);
    if (init.method === 'DELETE') { posts.push({ url, method: 'DELETE' }); return new Response(null, { status: 204 }); }
    if (init.body instanceof FormData) {
      if (status.goal) return Response.json({ code: status.goal }, { status: status.goal === 50013 ? 403 : 404 });
      banners.push({ url, method: init.method, body: JSON.parse(init.body.get('payload_json')), file: new Uint8Array(await init.body.get('files[0]').arrayBuffer()) });
      return Response.json({ id: String(900 + banners.length) });
    }
    if (status.code !== 200) return Response.json({ message: 'no' }, { status: status.code }); posts.push({ url, body: JSON.parse(init.body) }); return Response.json({ id: '1' }); };
  const Class = createLogConnection({ open, fetcher, now: () => t, sleep: async () => {} });
  const make = () => new Class({ storage: store }, { DISCORD_BOT_TOKEN: 'secret-token', DISCORD_GUILD_ID: GUILD, LOG_CHANNEL_ID: LOG, ...env });
  let o = make(), seq = 0;
  const flush = () => new Promise(r => setImmediate(r));
  const ws = () => sockets.at(-1);
  const raw = async m => { ws().emit('message', { data: JSON.stringify(m) }); await flush(); };
  const event = (type, d, s = ++seq) => raw({ op: 0, t: type, s, d: { guild_id: GUILD, ...d } });
  /** Lets time pass, running every alarm on the way. */
  const pass = async ms => { const end = t + ms; while (store.alarm != null && store.alarm <= end) { t = Math.max(t, store.alarm); store.alarm = null; await o.alarm(); if (ws()?.sent.at(-1)?.op === 1) await raw({ op: 11 }); } t = end; };
  const cards = () => posts.flatMap(p => p.body.embeds);
  const member = (id, name, roles = [], extra = {}) => ({ user: { id, username: name, avatar: null, ...extra.user }, nick: extra.nick ?? null, roles, joined_at: '2026-01-01T00:00:00Z' });
  const guild = (g = {}) => ({ id: GUILD, roles: [{ id: GUILD, permissions: '1024' }, { id: '5', permissions: ADMIN_VIEW }], members: [member(ME, 'DevLounge', ['5'])], voice_states: [], threads: [],
    channels: [{ id: LOG, type: 0, permission_overwrites: [{ id: GUILD, allow: '0', deny: '1024' }] }, { id: CHAT, type: 0 }, { id: VC1, type: 2 }, { id: VC2, type: 2 }, { id: FORUM, type: 15 }, { id: STAFFCAT, type: 4 }, { id: SECRET, type: 0, parent_id: STAFFCAT }], ...g });
  const people = [member(USERS.troll[0], 'troll', ['1']), member(USERS.mod[0], 'mira', ['1', '2'])];
  const ready = async (g, list = people) => {
    await raw({ op: 10, d: { heartbeat_interval: 41250 } });
    await event('READY', { session_id: 'abc', resume_gateway_url: 'wss://gateway-us-east1-b.discord.gg', user: { id: ME } });
    await event('GUILD_CREATE', guild(g));
    await event('GUILD_MEMBERS_CHUNK', { members: list, chunk_index: 0, chunk_count: 1 });
  };
  const begin = async (g, list) => { await o.fetch(new Request('https://log/')); await ready(g, list); await pass(5000); posts.length = 0; };
  return { event, raw, pass, cards, posts, banners, goal: body => o.fetch(new Request('https://log/', { method: 'POST', body: JSON.stringify({ goal: body }) })).then(r => r.json()), sockets, ws, member, guild, ready, begin, people, status, store, clock, db, flush, get o() { return o; }, wake: () => o.fetch(new Request('https://log/')).then(r => r.json()),
    feed: (entries, cursors) => o.fetch(new Request('https://log/', { method: 'POST', body: JSON.stringify({ entries, cursors }) })), evict: () => { o = make(); }, resetSeq: () => { seq = 0; } };
}
const say = (id, text, who = 'troll', extra = {}) => ({ id, channel_id: CHAT, content: text, author: { id: USERS[who][0], username: USERS[who][1], avatar: null }, attachments: [], ...extra });

test('signs in, says the log is on once, and never posts the token or a ping', async () => {
  const l = live();
  await l.wake();
  await l.ready();
  await l.pass(5000);
  const hello = l.ws().sent.find(m => m.op === 2);
  assert.equal(hello.d.intents, 1 | 2 | 4 | 128 | 512 | 32768);
  assert.ok(l.ws().sent.some(m => m.op === 8), 'asked who is in the server');
  assert.deepEqual(l.cards().map(c => c.title), ['The server log is on']);
  assert.doesNotMatch(JSON.stringify(l.posts), /secret-token/);
  for (const p of l.posts) assert.deepEqual(p.body.allowed_mentions, { parse: [] });
});

test('joins, leaves, kicks and bans', async () => {
  const l = live(); await l.begin();
  await l.event('GUILD_MEMBER_ADD', l.member(snow(l.clock.now - 86400_000), 'fresh'));
  await l.event('GUILD_MEMBER_REMOVE', { user: { id: USERS.troll[0], username: 'troll', avatar: null } });
  await l.pass(4000);
  await l.event('GUILD_MEMBER_REMOVE', { user: { id: USERS.mod[0], username: 'mira', avatar: null } });
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: '1', action_type: 20, user_id: USERS.boss[0], target_id: USERS.mod[0], reason: 'spam' });
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: '2', action_type: 22, user_id: USERS.boss[0], target_id: USERS.other[0], reason: 'scam' });
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: '3', action_type: 22, user_id: ME, target_id: USERS.other[0] });
  await l.pass(4000);
  const [join, left, kick, ban, ...rest] = l.cards();
  assert.match(join.description, /New account/); assert.equal(join.title, 'Member joined');
  assert.equal(left.title, 'Member left'); assert.equal(left.fields[0].value, '<@&1>');
  assert.equal(kick.title, 'Member kicked'); assert.match(kick.description, new RegExp(`By:\\*\\* <@${USERS.boss[0]}>[\\s\\S]*spam`)); assert.equal(kick.fields[0].value, '<@&1> <@&2>');
  assert.equal(ban.title, 'Member banned');
  assert.equal(rest.length, 0, 'The DevLounge bot’s own ban is logged with its modlog instead');
});

test('role changes say who did it, in either order, and nicknames too', async () => {
  const l = live(); await l.begin();
  const troll = USERS.troll[0], entry = { id: '1', action_type: 25, user_id: USERS.boss[0], target_id: troll, changes: [{ key: '$add', new_value: [{ id: '9', name: 'VIP' }] }] };
  await l.event('GUILD_MEMBER_UPDATE', l.member(troll, 'troll', ['1', '9']));
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', entry);
  await l.pass(7000);
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { ...entry, changes: [{ key: '$remove', new_value: [{ id: '9', name: 'VIP' }] }] });
  await l.event('GUILD_MEMBER_UPDATE', l.member(troll, 'troll', ['1']));
  await l.pass(7000);
  await l.event('GUILD_MEMBER_UPDATE', l.member(troll, 'troll', ['1'], { nick: 'king' }));
  await l.event('GUILD_MEMBER_UPDATE', l.member(troll, 'troll', ['1'], { nick: 'king' }));
  await l.pass(7000);
  const c = l.cards();
  assert.deepEqual(c.map(x => x.title), ['Role given', 'Role removed', 'Nickname changed']);
  for (const x of c.slice(0, 2)) { assert.match(x.description, /<@&9>/); assert.match(x.description, new RegExp(USERS.boss[0])); assert.equal(x.author.name, 'troll'); }
  assert.equal(c[2].fields[1].value, 'king');
});

test('voice: joined, moved, left, and muting yourself is not a change', async () => {
  const l = live(); await l.begin();
  const v = channel_id => l.event('VOICE_STATE_UPDATE', { user_id: USERS.troll[0], channel_id, member: l.people[0] });
  await v(VC1); await v(VC1); await v(VC2); await v(null); await l.pass(4000);
  assert.deepEqual(l.cards().map(c => c.title), ['Joined voice channel', 'Moved voice channel', 'Left voice channel']);
  assert.match(l.cards()[1].description, new RegExp(`${VC1}.*${VC2}`));
});

test('edited and deleted messages, with the moderator who deleted them', async () => {
  const l = live(); await l.begin();
  const id = n => snow(l.clock.now + n);
  const [a, b, c, bot] = [id(1), id(2), id(3), id(4)];
  await l.event('MESSAGE_CREATE', say(a, 'hello @everyone')); await l.event('MESSAGE_CREATE', say(b, 'bad words', 'troll', { attachments: [{ filename: 'pic.png' }] })); await l.event('MESSAGE_CREATE', say(c, 'x'.repeat(1900)));
  await l.event('MESSAGE_CREATE', say(bot, 'beep', 'other', { author: { id: '1', username: 'bot', bot: true } }));
  await l.event('MESSAGE_UPDATE', { ...say(a, 'hello @everyone'), edited_timestamp: null }); // a link preview
  await l.event('MESSAGE_UPDATE', { ...say(a, 'goodbye'), edited_timestamp: '2026-12-25T12:00:00Z' });
  await l.event('MESSAGE_DELETE', { id: b, channel_id: CHAT });
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: '1', action_type: 72, user_id: USERS.mod[0], target_id: USERS.troll[0], options: { channel_id: CHAT, count: '1' } });
  await l.event('MESSAGE_DELETE', { id: c, channel_id: CHAT }); await l.event('MESSAGE_DELETE', { id: bot, channel_id: CHAT });
  await l.pass(7000);
  const x = l.cards();
  assert.deepEqual(x.map(e => e.title), ['Message edited', 'Message deleted', 'Message deleted']);
  assert.equal(x[0].fields[0].value, 'hello @everyone'); assert.equal(x[0].fields[1].value, 'goodbye');
  assert.match(x[1].description, new RegExp(USERS.mod[0])); assert.equal(x[1].fields[1].value, 'pic.png');
  assert.doesNotMatch(x[2].description, /By:/); assert.ok(x[2].fields[0].value.length <= 1000); assert.equal(x[2].fields.length, 2);
  // The audit entry first
  const d = id(5); await l.event('MESSAGE_CREATE', say(d, 'again')); await l.pass(7000);
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: '2', action_type: 72, user_id: USERS.mod[0], target_id: USERS.troll[0], options: { channel_id: CHAT } });
  await l.event('MESSAGE_DELETE', { id: d, channel_id: CHAT }); await l.pass(7000);
  assert.equal(l.cards().length, 4); assert.equal(l.cards()[3].title, 'Message deleted'); assert.match(l.cards()[3].description, new RegExp(USERS.mod[0]));
});

test('bulk deletes list what was removed; messages are forgotten after three days', async () => {
  const l = live(); await l.begin();
  const ids = [1, 2, 3].map(n => snow(l.clock.now + n));
  await l.event('MESSAGE_CREATE', say(ids[0], 'one')); await l.event('MESSAGE_CREATE', say(ids[1], 'two'));
  await l.event('MESSAGE_DELETE_BULK', { ids, channel_id: CHAT });
  await l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: '1', action_type: 73, user_id: USERS.mod[0], target_id: CHAT, options: { count: '3' } });
  await l.event('MESSAGE_DELETE_BULK', { ids: ['5', '6'], channel_id: CHAT }); // unknown: the DevLounge bot tidying up
  await l.pass(7000);
  assert.equal(l.cards().length, 1); assert.equal(l.cards()[0].title, '3 messages deleted at once'); assert.match(l.cards()[0].description, /one[\s\S]*two[\s\S]*By/);
  const old = snow(l.clock.now); await l.event('MESSAGE_CREATE', say(old, 'old'));
  await l.pass(3 * 86400_000 + 2 * 3600_000);
  assert.equal(l.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 0);
});

test('channels, permissions, roles, invites and unknown changes from the audit log', async () => {
  const l = live(); await l.begin();
  const audit = (action_type, x) => l.event('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: '1', action_type, user_id: USERS.boss[0], target_id: CHAT, ...x });
  await audit(10, { changes: [{ key: 'name', new_value: 'new-chat' }, { key: 'type', new_value: 0 }] });
  await audit(11, { changes: [{ key: 'topic', old_value: 'a', new_value: 'b' }] });
  await audit(12, { changes: [{ key: 'name', old_value: 'old-chat' }] });
  await audit(14, { options: { id: '9', type: '0', role_name: 'VIP' }, changes: [{ key: 'deny', old_value: '0', new_value: '2048' }] });
  await audit(31, { target_id: '9', changes: [{ key: 'permissions', old_value: '0', new_value: '8' }] });
  await audit(11, { changes: [{ key: 'position', old_value: 1, new_value: 2 }] }); // dragging channels around isn't news
  await audit(40, { target_id: null, changes: [{ key: 'code', new_value: 'abcdef' }, { key: 'max_uses', new_value: 5 }] });
  await audit(24, { target_id: USERS.troll[0], changes: [{ key: 'communication_disabled_until', new_value: new Date(l.clock.now + 3600_000).toISOString() }] });
  await audit(999, {});
  await l.event('THREAD_CREATE', { id: '77', parent_id: FORUM, owner_id: USERS.troll[0], name: 'my game', type: 11, newly_created: true });
  await l.pass(7000);
  const c = l.cards();
  assert.deepEqual(c.map(x => x.title), ['Channel created', 'Channel changed', 'Channel deleted', 'Channel permissions changed', 'Role changed', 'Invite created', 'Member timed out', 'Server settings changed', 'New forum post']);
  assert.match(c[2].description, /old\\-chat/); assert.deepEqual(c[3].fields[0], { name: 'Now denied', value: 'Send Messages' }); assert.equal(c[4].fields[0].value, 'Administrator'); assert.match(c[5].description, /abcdef/);
});

test('other servers, the log itself, ignored channels and private threads stay out', async () => {
  const l = live({ env: { LOG_IGNORE_CHANNEL_IDS: STAFFCAT } }); await l.begin();
  await l.event('THREAD_CREATE', { id: '88', parent_id: CHAT, owner_id: USERS.troll[0], name: 'secret', type: 12, newly_created: true });
  let n = 10;
  for (const [channel_id, guild_id] of [[LOG, GUILD], [SECRET, GUILD], ['88', GUILD], [CHAT, '123']]) { const id = snow(l.clock.now + n++); await l.event('MESSAGE_CREATE', say(id, 'psst', 'troll', { channel_id, guild_id })); await l.event('MESSAGE_DELETE', { id, channel_id, guild_id }); }
  await l.event('GUILD_MEMBER_ADD', { ...l.member('1', 'x'), guild_id: '123' });
  await l.pass(7000);
  assert.deepEqual(l.cards(), []);
});

test('stays silent while everyone can read the log channel, then catches up', async () => {
  const l = live(), open = l.guild();
  open.channels[0] = { id: LOG, type: 0, permission_overwrites: [] };
  await l.begin(open);
  assert.deepEqual(l.cards(), []);
  l.posts.length = 0;
  await l.event('VOICE_STATE_UPDATE', { user_id: USERS.troll[0], channel_id: VC1, member: l.people[0] });
  await l.pass(60_000);
  assert.deepEqual(l.cards(), []);
  await l.event('CHANNEL_UPDATE', { id: LOG, type: 0, permission_overwrites: [{ id: GUILD, allow: '0', deny: '1024' }] });
  await l.pass(5000);
  assert.deepEqual(l.cards().map(c => c.title), ['The server log is on', 'Joined voice channel']);
});

test('reconnects where it stopped, never logs a replay twice, and survives being restarted', async () => {
  const l = live(); await l.begin();
  await l.event('VOICE_STATE_UPDATE', { user_id: USERS.troll[0], channel_id: VC1, member: l.people[0] }, 50);
  l.evict(); // Cloudflare restarted it: the cards waiting to be posted are safe
  await l.wake();
  assert.equal(l.sockets.length, 2); assert.equal(l.ws().url, 'https://gateway-us-east1-b.discord.gg');
  await l.raw({ op: 10, d: { heartbeat_interval: 41250 } });
  assert.deepEqual(l.ws().sent.at(-1), { op: 6, d: { token: 'secret-token', session_id: 'abc', seq: 50 } });
  await l.event('VOICE_STATE_UPDATE', { user_id: USERS.troll[0], channel_id: VC2, member: l.people[0] }, 50);
  await l.event('VOICE_STATE_UPDATE', { user_id: USERS.troll[0], channel_id: null, member: l.people[0] }, 51);
  await l.event('RESUMED', {}, 52);
  await l.pass(5000);
  assert.deepEqual(l.cards().map(c => c.title), ['Joined voice channel', 'Left voice channel']);
});

test('a new session logs who came and went in between, and wrong sign-ins slow down', async () => {
  const l = live(); await l.begin();
  await l.raw({ op: 9, d: false });
  await l.pass(5000);
  assert.equal(l.sockets.length, 2);
  l.resetSeq();
  await l.ready(undefined, [l.people[0], l.member('100000000000000099', 'newbie')]);
  await l.pass(5000);
  assert.deepEqual(l.cards().map(c => c.title), ['Member joined', 'Member left']);
  l.ws().emit('close', { code: 4004 }); await l.flush();
  const n = l.sockets.length; await l.pass(50 * 60_000); assert.equal(l.sockets.length, n);
  await l.pass(15 * 60_000); assert.equal(l.sockets.length, n + 1);
});

test('asks for less when a permission is off in the Developer Portal, and says so', async () => {
  const l = live(); await l.wake();
  await l.raw({ op: 10, d: { heartbeat_interval: 41250 } });
  l.ws().emit('close', { code: 4014 }); await l.flush(); await l.pass(5000);
  await l.ready(); await l.pass(5000);
  assert.equal(l.ws().sent.find(m => m.op === 2).d.intents & 32768, 0);
  assert.ok(l.cards().some(c => /Message Content Intent/.test(c.description)));
});

test('a connection that stops answering is replaced; one that answers is kept', async () => {
  const l = live(); await l.begin();
  await l.pass(10 * 60_000); assert.equal(l.sockets.length, 1);
  l.o.acked = false; l.o.beatAt = l.clock.now; await l.o.alarm();
  assert.equal(l.ws().closedWith, 4900); await l.pass(5000); assert.equal(l.sockets.length, 2);
});

test('nothing is lost while Discord won’t take posts; a card it refuses doesn’t block the rest', async () => {
  const l = live(); await l.begin();
  const v = channel_id => l.event('VOICE_STATE_UPDATE', { user_id: USERS.troll[0], channel_id, member: l.people[0] });
  l.status.code = 403; await v(VC1); await l.pass(20_000); assert.equal(l.cards().length, 0);
  l.status.code = 200; await l.pass(6 * 60_000); assert.equal(l.cards().length, 1);
  l.status.code = 400; await v(null); await l.pass(5000); l.status.code = 200; await v(VC2); await l.pass(5000);
  assert.deepEqual(l.cards().map(c => c.title), ['Joined voice channel', 'Joined voice channel']);
});

test('messages stay within Discord’s limits', () => {
  const big = { title: 't'.repeat(400), tone: 'bad', user: { id: USERS.troll[0], name: 'n'.repeat(300) }, text: 'x'.repeat(9000), fields: [['a', 'y'.repeat(3000)]], at: 1 };
  const out = pack(Array.from({ length: 25 }, (_, id) => ({ id, entry: id % 3 ? { title: 'small', at: 1 } : big })));
  assert.equal(out.flatMap(o => o.ids).length, 25);
  for (const { cards } of out) {
    assert.ok(cards.length <= 10);
    assert.ok(cards.reduce((n, c) => n + c.title.length + (c.description?.length ?? 0) + (c.author?.name.length ?? 0) + (c.footer?.text.length ?? 0) + (c.fields ?? []).reduce((m, f) => m + f.name.length + f.value.length, 0), 0) <= 6000);
    for (const c of cards) assert.ok(c.title.length <= 256 && (c.fields ?? []).every(f => f.value.length <= 1024));
  }
  assert.equal(toEmbed({ title: 'a', by: '1', reason: '@everyone', at: 1 }).description.includes('@everyone'), false);
  assert.ok(madeAt(USERS.troll[0]) > 1420070400);
});

test('website events and the DevLounge bot’s own actions, without reports about staff or private words', async () => {
  const t = await setup(), got = [];
  await t.client.executeMultiple(`CREATE TABLE marketplace_posts (id TEXT PRIMARY KEY, title TEXT, type TEXT, user_discord_id TEXT, user_username TEXT);
    CREATE TABLE skill_applications (id TEXT PRIMARY KEY, skill TEXT, tier INTEGER, user_discord_id TEXT, user_username TEXT);
    CREATE TABLE marketplace_audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT, actor_type TEXT, actor_id TEXT, actor_name TEXT, action TEXT, detail TEXT, at INTEGER);`);
  let cursors = null;
  t.env.LOG_CHANNEL_ID = LOG;
  t.env.LOG = { idFromName: n => n, get: () => ({ fetch: async (_u, init) => { if (init) { const b = JSON.parse(init.body); got.push(...b.entries); cursors = b.cursors; } return Response.json({ cursors }); } }) };
  const ticket = (id, category) => t.query('INSERT INTO support_tickets (id,category,user_discord_id,user_username,subject,answers_json,answers_hash,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,1)', [id, category, USERS.troll[0], 'troll', 'my private subject', '[]', id]);
  const did = (id, actor, action) => t.query('INSERT INTO support_audit_logs (ticket_id,actor_id,actor_name,action,at) VALUES (?,?,?,?,?)', [id, USERS[actor][0], actor, action, t.now()]);
  await ticket('TK-1', 'help'); await did('TK-1', 'troll', 'ticket.created');
  await t.cron(); // the first run only remembers where things are
  assert.equal(got.length, 0); assert.ok(cursors.tickets > 0);
  await ticket('TK-2', 'staff'); await did('TK-2', 'troll', 'ticket.created');
  await did('TK-1', 'mod', 'ticket.taken'); await did('TK-1', 'mod', 'access.denied'); await did('TK-1', 'mod', 'ticket.closed');
  await t.query("INSERT INTO marketplace_posts VALUES ('MK-1','Need a scripter','LFD',?,'troll')", [USERS.troll[0]]);
  await t.query("INSERT INTO marketplace_audit_logs (ref,actor_type,actor_id,actor_name,action,at) VALUES ('MK-1','staff',?,'mira','post.approved',1),('MK-1','user',?,'other','post.reported',2)", [USERS.mod[0], USERS.other[0]]);
  await t.command('mod', 'warn', { user: 'troll', reason: 'being rude' }, { files: [PNG] });
  await t.query("INSERT INTO admin_logs (kind,discord_id,other_discord_id,detail,created_at) VALUES ('ip-saved',?1,NULL,'x',1),('alt-detected',?1,?2,'Same network',2)", [USERS.troll[0], USERS.other[0]]);
  await t.cron(); await t.cron();
  const titles = got.map(e => e.title);
  assert.deepEqual([...titles].sort(), ['Account held at verification', 'Listing approved', 'Listing reported', 'Member warned', 'Ticket closed', 'Ticket taken']);
  assert.doesNotMatch(JSON.stringify(got), /private subject|TK-2|Same network/);
  assert.ok(!got.find(e => /verification/.test(e.title)).text.includes(USERS.other[0]), 'who it matched stays private');
  assert.equal(got.find(e => e.title === 'Listing reported').by, undefined, 'who reported it stays private');
  assert.match(got.find(e => e.title === 'Listing approved').text, /marketplace\/p\/MK-1/);
  const warn = got.find(e => e.title === 'Member warned'); assert.equal(warn.reason, 'being rude'); assert.match(warn.text, /modlogs/);
});

const GOAL = '700000000000000011', MAIN = '700000000000000012', goalEnv = { PANEL_IMAGES_URL: 'https://example.com/a', GOAL_CHAT_CHANNEL_ID: MAIN };
const title = b => b.body.embeds[0].title, alt = b => b.body.attachments[0].description;
const joins = async (l, n, from = 0) => { for (let i = 0; i < n; i++) await l.event('GUILD_MEMBER_ADD', l.member(String(800000000000000000n + BigInt(from + i)), `p${from + i}`)); };

test('the member goal is posted, follows joins and leaves, and puts busy moments together', async () => {
  const l = live({ env: goalEnv });
  assert.match((await l.goal({ goal: 10, here: GOAL })).error, /still counting/);
  await l.begin(); // two people
  assert.match((await l.goal({ goal: 2, here: GOAL })).error, /already have \*\*2\*\*/);
  assert.deepEqual(await l.goal({ goal: 10, here: GOAL }), { count: 2, goal: 10, channel: GOAL, posted: true });
  assert.ok(l.banners[0].method === 'POST' && l.banners[0].url.endsWith(`/channels/${GOAL}/messages`));
  assert.deepEqual([title(l.banners[0]), alt(l.banners[0])], ['Road to 10 members', '2 members. The goal is 10.']);
  await l.pass(60_000);
  assert.equal(l.banners.length, 1, 'nothing changed, so nothing is sent');
  await joins(l, 1); await l.pass(3000);
  assert.equal(alt(l.banners[1]), '3 members. The goal is 10.');
  assert.ok(l.banners[1].method === 'PATCH' && l.banners[1].url.endsWith(`/channels/${GOAL}/messages/901`));
  await joins(l, 4, 1); await l.pass(5000);
  assert.equal(l.banners.length, 2, 'not more than once every ten seconds');
  await l.pass(8000);
  assert.deepEqual([l.banners.length, alt(l.banners[2])], [3, '7 members. The goal is 10.']);
  await l.event('GUILD_MEMBER_REMOVE', { user: { id: '800000000000000000', username: 'p0', avatar: null } });
  await l.pass(15_000);
  assert.equal(alt(l.banners[3]), '6 members. The goal is 10.');
  l.evict(); await l.wake(); await l.pass(1000); // a deploy
  assert.equal(l.banners.length, 4);
});

test('the member goal can be changed and moved, and a reached goal is celebrated once', async () => {
  const l = live({ env: goalEnv }); await l.begin(); await l.goal({ goal: 4, here: GOAL });
  assert.deepEqual(await l.goal({ goal: 5, here: CHAT }), { count: 2, goal: 5, channel: GOAL }, 'changing it elsewhere doesn’t move it');
  assert.deepEqual([l.banners[1].method, title(l.banners[1])], ['PATCH', 'Road to 5 members']);
  assert.deepEqual(await l.goal({ goal: 5, here: GOAL, to: CHAT }), { count: 2, goal: 5, channel: CHAT, posted: true });
  assert.ok(l.posts.at(-1).method === 'DELETE' && l.posts.at(-1).url.endsWith(`/${GOAL}/messages/901`), 'the old one is taken away');
  await joins(l, 3); await l.pass(15_000);
  assert.equal(title(l.banners.at(-1)), 'Road to 100 members');
  const party = () => l.posts.filter(p => p.url.includes(MAIN));
  assert.match(party()[0].body.content, /reached 5 members[\s\S]*Next stop: \*\*100\*\*/);
  await l.event('GUILD_MEMBER_REMOVE', { user: { id: '800000000000000000', username: 'p0', avatar: null } });
  await l.pass(15_000); await joins(l, 1); await l.pass(15_000);
  assert.equal(party().length, 1);
  assert.equal(title(l.banners.at(-1)), 'Road to 100 members');
});

test('a member goal from before the new banner is drawn again once', async () => {
  const l = live({ env: goalEnv }); await l.begin(); await l.goal({ goal: 10, here: GOAL }); await l.pass(15_000);
  const n = l.banners.length, { shown, ...rest } = l.o.get('goal');
  l.o.set('goal', { ...rest, shown: { count: shown.count, goal: shown.goal } });
  await l.pass(60_000); assert.equal(l.banners.length, n + 1);
  await l.pass(60_000); assert.equal(l.banners.length, n + 1);
});

test('a deleted member goal is forgotten, and posted again when someone asks', async () => {
  const l = live({ env: goalEnv }); await l.begin(); await l.goal({ goal: 10, here: GOAL });
  l.status.goal = 50013; await joins(l, 1); await l.pass(15_000); l.status.goal = null; // no permission for a while
  await l.pass(310_000);
  assert.equal(alt(l.banners.at(-1)), '3 members. The goal is 10.');
  l.status.goal = 10008; await joins(l, 1, 5); await l.pass(15_000); l.status.goal = null;
  const before = l.banners.length;
  await joins(l, 1, 6); await l.pass(120_000);
  assert.equal(l.banners.length, before);
  assert.equal((await l.goal({ goal: 20, here: GOAL })).posted, true);
  l.status.goal = 50013;
  assert.match((await l.goal({ goal: 20, here: GOAL, to: CHAT })).error, /can’t post there/);
});

test('the banner is a whole GIF with the right numbers, and only the left side changes', async () => {
  const { readBanner, drawGoal } = await import('../src/goal-card.mjs'), { goalAfter, MOST } = await import('../src/goal.mjs');
  const blank = readBanner(new Uint8Array(BANNER)), draw = (c, g) => readBanner(drawGoal(blank, c, g));
  for (const [c, g] of [[0, 100], [1124, 1250], [1249, 1250], [99_998, MOST]]) {
    const b = draw(c, g);
    assert.equal(b.pixels.length, 960 * 320);
    assert.deepEqual(b.tail, blank.tail);
    assert.ok(b.pixels.every((p, i) => p === blank.pixels[i] || (i % 960 >= 60 && i % 960 < 690)), `${c}`);
  }
  assert.notDeepEqual(draw(1124, 1250).pixels, draw(1125, 1250).pixels);
  assert.deepEqual([7, 100, 1124, 1250, 5000, 12_480].map(goalAfter), [100, 200, 1250, 1500, 5500, 13_000]);
});
