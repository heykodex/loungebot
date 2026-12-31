import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createLogConnection } from '../src/log-connection.mjs';
import { GUILD } from './harness.mjs';

const LOG = '700000000000000001', LFD = '710000000000000001', CHAT = '700000000000000002', ME = '900000000000000002', USER = '100000000000000005';
/** The live connection, with Discord and the website played by the test. `calls` is everything it did, in order. */
async function live({ env = {} } = {}) {
  let t = Date.UTC(2026, 11, 31, 12), seq = 0, n = 0, socket, o;
  const db = new DatabaseSync(':memory:'), calls = [], state = { site: () => ({ ok: true, state: 'live', id: 'MK-ABCD2345' }), fail: () => null };
  const store = { alarm: null, sql: { exec: (q, ...a) => { const s = db.prepare(q), r = /^\s*SELECT/i.test(q) ? s.all(...a) : (s.run(...a), []); return { toArray: () => r }; } },
    setAlarm: async at => { store.alarm = at; }, transactionSync: f => { db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const fetcher = async (url, init) => {
    const site = url.startsWith('https://devlounge.cc'), path = site ? 'site' : url.replace('https://discord.com/api/v10', ''), body = init.body ? JSON.parse(init.body) : null;
    const call = { what: `${init.method} ${path}`, body, headers: init.headers }; calls.push(call);
    if (site) return Response.json(await state.site(body));
    const bad = state.fail(call); if (bad) return Response.json({ code: bad }, { status: 403 });
    return init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ id: path === '/users/@me/channels' ? 'dm' : String(5000 + calls.length) });
  };
  const open = async () => { const on = {}; return socket = { addEventListener: (k, f) => { on[k] = f; }, send() {}, close() {}, emit: m => on.message({ data: JSON.stringify(m) }) }; };
  const Class = createLogConnection({ open, fetcher, now: () => t, sleep: async () => {} });
  const make = () => new Class({ storage: store }, { DISCORD_BOT_TOKEN: 'secret-token', DISCORD_GUILD_ID: GUILD, LOG_CHANNEL_ID: LOG, SITE_URL: 'https://devlounge.cc', STAFF_API_SECRET: 's', TYPED_LISTING_CHANNEL_IDS: LFD, ...env });
  o = make();
  const tick = () => new Promise(r => setImmediate(r));
  const rest = async () => { await tick(); await tick(); await o.typed.run(); await tick(); await tick(); }; // waits for the work itself, not for a guess of how long it takes
  const raw = async m => { socket.emit(m); await rest(); };
  const event = (type, d) => raw({ op: 0, t: type, s: ++seq, d: { guild_id: GUILD, ...d } });
  const pass = async ms => { const end = t + ms; while (store.alarm != null && store.alarm <= end) { t = Math.max(t, store.alarm); store.alarm = null; await o.alarm(); await rest(); await raw({ op: 11 }); } t = end; };
  await o.fetch(new Request('https://log/'));
  await raw({ op: 10, d: { heartbeat_interval: 41250 } });
  await event('READY', { session_id: 'abc', user: { id: ME } });
  await event('GUILD_CREATE', { id: GUILD, roles: [{ id: GUILD, permissions: '1024' }], members: [], channels: [{ id: LOG, type: 0, permission_overwrites: [{ id: GUILD, allow: '0', deny: '1024' }] }, { id: LFD, type: 0 }, { id: CHAT, type: 0 }] });
  await pass(5000); calls.length = 0;
  const say = (text, x = {}) => event('MESSAGE_CREATE', { id: String(990000000000000000n + BigInt(++n)), type: 0, channel_id: LFD, content: text, author: { id: USER, username: 'troll' }, attachments: [], ...x });
  const did = () => calls.map(c => c.what.replace(/99\d{16}/, 'MSG'));
  return { say, pass, calls, did, state, event, db, restart: async () => { o = make(); await o.fetch(new Request('https://log/')); await rest(); } };
}
const DEL = `DELETE /channels/${LFD}/messages/MSG`, DM = ['POST /users/@me/channels', 'POST /channels/dm/messages'];

test('a typed listing is deleted and sent to the website, signed, and the log stays quiet', async () => {
  const l = await live(); await l.say('need a scripter, 5k robux');
  assert.deepEqual(l.did(), [DEL, 'POST site']);
  assert.deepEqual(l.calls[1].body, { action: 'typed', userId: USER, channelId: LFD, messageId: '990000000000000001', text: 'need a scripter, 5k robux', files: [] });
  assert.match(l.calls[1].headers['x-staff-signature'], /^[0-9a-f]{64}$/);
  await l.event('MESSAGE_DELETE', { id: '990000000000000001', channel_id: LFD }); await l.pass(60_000);
  assert.equal(l.calls.length, 2);
  assert.equal(l.db.prepare('SELECT data FROM typed').get().data, null); // the text isn't kept
});

test('with a picture, the website reads it before the message goes', async () => {
  const l = await live(); await l.say('for hire', { attachments: [{ url: 'https://cdn.discordapp.com/a.png', size: 5, filename: 'a.png' }] });
  assert.deepEqual(l.did(), ['POST site', DEL]); assert.deepEqual(l.calls[0].body.files, [{ url: 'https://cdn.discordapp.com/a.png', size: 5 }]);
});

test('something to fix goes to the person privately, with their text', async () => {
  const l = await live(); l.state.site = () => ({ ok: true, state: 'fix', message: 'Add a real price.' });
  await l.say('need a scripter ```now```');
  assert.deepEqual(l.did(), [DEL, 'POST site', ...DM]);
  const [e] = l.calls[3].body.embeds; assert.match(e.description, /Add a real price/); assert.equal(e.fields[0].value, "```\nneed a scripter '''now'''\n```");
  await l.pass(10_000); assert.equal(l.calls.length, 4);
});

test('a refused listing is told to the person and written in the server log', async () => {
  const l = await live(); l.state.site = () => ({ ok: true, state: 'refused', message: 'Selling accounts isn’t allowed.' });
  await l.say('selling my account'); await l.pass(6000);
  assert.match(l.calls[3].body.embeds[0].description, /open a ticket/);
  const log = l.calls.at(-1); assert.equal(log.what, `POST /channels/${LOG}/messages`); assert.match(JSON.stringify(log.body), /Listing refused.*selling my account/);
});

test('with DMs closed, a note in the channel names only them and disappears', async () => {
  const l = await live(); l.state.site = () => ({ ok: true, state: 'refused', message: 'Sexual content isn’t allowed.' }); l.state.fail = c => (c.what === DM[1] ? 50007 : null);
  await l.say('something bad');
  const note = l.calls.find(c => c.what === `POST /channels/${LFD}/messages`);
  assert.deepEqual(note.body.allowed_mentions, { users: [USER] }); assert.doesNotMatch(note.body.content, /[Ss]exual/);
  l.calls.length = 0; await l.pass(35_000);
  assert.equal(l.did().filter(x => x.startsWith(`DELETE /channels/${LFD}/messages/5`)).length, 1);
});

test('a website that is down is tried again, also after a restart, and then the person is told', async () => {
  const l = await live(), up = l.state.site; l.state.site = () => { throw new Error('down'); };
  await l.say('need a scripter, 5k robux'); await l.restart(); l.state.site = up;
  await l.pass(60_000); assert.equal(l.did().filter(x => x === 'POST site').length, 2);
  l.calls.length = 0; l.state.site = () => { throw new Error('down'); };
  await l.say('need a modeler, 5k robux'); await l.pass(3600_000);
  assert.equal(l.did().filter(x => x === 'POST site').length, 5); assert.equal(l.did().filter(x => x === DM[1]).length, 1);
});

test('if it can’t delete messages, nothing is posted twice: the website isn’t asked', async () => {
  const l = await live(); l.state.fail = c => (c.what.startsWith('DELETE') ? 50013 : null);
  await l.say('need a scripter, 5k robux'); await l.pass(3600_000);
  assert.ok(!l.did().includes('POST site')); assert.match(JSON.stringify(l.calls), /can’t delete messages there/);
});

test('bots, other channels, join messages and too many in a day never reach the website', async () => {
  const l = await live();
  await l.say('a card', { author: { id: ME, username: 'DevLounge', bot: true } }); await l.say('hi', { channel_id: CHAT }); await l.say('', { type: 7 });
  assert.equal(l.calls.length, 0);
  for (let i = 0; i < 13; i++) await l.say(`listing ${i}, 5k robux`);
  assert.equal(l.did().filter(x => x === 'POST site').length, 10); assert.equal(l.did().filter(x => x === DEL).length, 13); assert.equal(l.did().filter(x => x === DM[1]).length, 1);
  await l.pass(86400_000 + 60_000); await l.restart(); await l.pass(1000); await l.say('tomorrow, 5k robux'); assert.equal(l.did().filter(x => x === 'POST site').length, 11);
});

test('without channels or a secret it is off, and those messages are logged like any other', async () => {
  for (const env of [{ TYPED_LISTING_CHANNEL_IDS: '' }, { STAFF_API_SECRET: '' }]) { const l = await live({ env }); await l.say('need a scripter'); assert.equal(l.calls.length, 0); }
});
