import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS, text } from './harness.mjs';
import { wrap } from '../src/db.mjs';
import { createRaids } from '../helper/raids.mjs';

const ALERT = '555000000000000009', ROLE = '810000000000000099', DAY = 86400;

async function world(settings = {}) {
  const t = await setup(), db = wrap(t.client);
  const log = { sent: [], edits: [], timeouts: new Map(), kicked: [], removed: [], paused: [], warnings: [] };
  let refuse = {}, serial = 0;
  const act = (name, run) => async (...a) => { if (refuse[name]) throw Object.assign(new Error('refused'), { code: refuse[name] }); return run(...a); };
  const actions = {
    send: async (channel, m) => { log.sent.push({ channel, ...m }); return { id: `m${log.sent.length}` }; },
    edit: async (_c, id, m) => { log.edits.push({ id, ...m }); },
    timeout: act('timeout', (user, until) => { if (until) log.timeouts.set(user, until); else log.timeouts.delete(user); }),
    timedOutUntil: async user => log.timeouts.get(user) ?? null,
    kick: act('kick', user => { log.kicked.push(user); }),
    remove: act('remove', (channel, ids) => { log.removed.push(...ids); }),
    pauseInvites: act('pauseInvites', until => { log.paused.push(until); }),
  };
  const make = () => createRaids({ db, actions, settings: { alertChannel: ALERT, alertRole: ROLE, ...settings }, now: t.now, warn: async w => { log.warnings.push(w); } });
  let raids = make();
  /** An account of this many days old. */
  const account = days => String((BigInt(Math.floor((t.now() - days * DAY) * 1000 - 1420070400000)) << 22n) + BigInt(++serial));
  const join = async (n, days) => { const ids = Array.from({ length: n }, () => account(days)); const held = []; for (const id of ids) if (await raids.onJoin({ userId: id })) held.push(id); return { ids, held }; };
  const press = async (as, id) => { const i = t.interaction(as, { custom_id: id, component_type: 2 }, 3); const ack = await (await t.signed(i)).json(); return { ...t.discord.replies.at(-1), ack }; };
  const raid = (as, sub) => t.command(as, 'raid', {}, { sub });
  const latest = () => log.edits.at(-1) ?? log.sent.at(-1);
  const button = label => latest().components[0].components.find(b => b.label.startsWith(label)).custom_id;
  const say = (userId, i, more = {}) => raids.onMessage({ userId, channelId: 'c1', messageId: `${userId}-${i}`, joinedAt: t.now() - 100, staff: false, ...more });
  return { t, db, log, account, join, press, raid, latest, button, say, refuse: r => { refuse = r; }, restart: () => { raids = make(); }, tick: () => raids.tick() };
}

test('a raid of new accounts turns raid mode on, and nobody is kicked by itself', async () => {
  const w = await world();
  const { ids } = await w.join(9, 2);
  assert.equal(w.log.sent.length + w.log.timeouts.size, 0);
  const more = await w.join(3, 2);
  assert.equal(w.log.timeouts.size, 12, 'the first ones too');
  assert.ok([...w.log.timeouts.values()].every(u => u <= w.t.now() + 3600));
  assert.equal(more.held.length, 3);
  assert.equal(w.log.sent.length, 1, 'one alert, one ping');
  assert.deepEqual(w.log.sent[0].allowedMentions, { roles: [ROLE] });
  assert.match(w.log.sent[0].embeds[0].description, /10 people joined within a minute, and 10 of them/);
  assert.deepEqual(w.log.paused, [w.t.now() + 3600]);
  await w.tick();
  assert.match(w.latest().embeds[0].description, /\*\*12\*\* new people/);
  const quiet = w.log.edits.length; await w.tick(); assert.equal(w.log.edits.length, quiet);
  assert.equal(w.log.kicked.length, 0);
  assert.ok(ids.length);
});

test('a busy day or a shoutout holds nobody', async () => {
  const busy = await world();
  for (let i = 0; i < 40; i++) { await busy.join(1, 1); busy.t.advance(8); }
  assert.equal(busy.log.sent.length + busy.log.timeouts.size, 0, '7 a minute is fine, even with new accounts');
  const shout = await world();
  await shout.join(4, 3); await shout.join(40, 700);
  assert.equal(shout.log.timeouts.size, 0);
  assert.equal(shout.log.sent.length, 1);
  assert.match(shout.log.sent[0].embeds[0].title, /Lots of people/);
  assert.deepEqual(shout.log.sent[0].allowedMentions, { parse: [] });
  const on = await shout.press('mod', shout.button('It’s a raid'));
  assert.deepEqual(on.ack, { type: 5, data: { flags: 64 } });
  await shout.tick();
  assert.equal(shout.log.timeouts.size, 44, 'staff can still say it is one');
});

test('undo lets everyone talk again, except people staff muted', async () => {
  const w = await world();
  const { ids } = await w.join(12, 1);
  await w.tick();
  w.log.timeouts.set(ids[0], w.t.now() + 7 * DAY); // a longer timeout by hand
  assert.match(text(await w.press('other', w.button('False alarm'))), /DevLounge staff only/);
  assert.match(text(await w.press('mod', w.button('False alarm'))), /Raid mode is off/);
  assert.equal(w.t.discord.invitesPaused, null);
  const late = await w.join(1, 400);
  assert.equal(late.held.length, 0, 'nobody is held after the undo, even before the helper has caught up');
  await w.tick();
  assert.deepEqual([...w.log.timeouts.keys()], [ids[0]]);
  assert.match(w.latest().embeds[0].description, /\*\*12\*\* can talk again/);
  assert.deepEqual(w.latest().components, []);
  assert.equal(w.log.paused.at(-1), null);
  assert.match(text(await w.raid('mod', 'off')), /isn’t on/);
  await w.join(15, 1);
  assert.equal(w.log.timeouts.size, 1, 'the same crowd doesn’t set it off again');
  assert.match(w.log.sent.at(-1).embeds[0].description, /You just undid raid mode/);
  w.t.advance(1801); await w.join(12, 1);
  assert.equal(w.log.timeouts.size, 13, 'but it isn’t off for good');
});

test('kicking needs a Senior Moderator and a second press, and covers who was held then', async () => {
  const w = await world();
  const { ids } = await w.join(12, 1);
  await w.tick();
  const kick = w.button('Kick them');
  assert.match(text(await w.press('mod', kick)), /needs Senior Moderator/);
  const ask = await w.press('senior', kick);
  assert.match(text(ask), /Kick 12 people\?/);
  await w.tick();
  assert.equal(w.log.kicked.length, 0, 'not before it is confirmed');
  w.t.advance(5);
  const [later] = (await w.join(1, 1)).ids;
  const go = ask.components[0].components[0].custom_id;
  assert.match(text(await w.press('mod', go)), /needs Senior Moderator/);
  assert.match(text(await w.press('senior', go)), /12 people/);
  await w.tick();
  assert.deepEqual(w.log.kicked.sort(), ids.sort());
  assert.ok(w.log.timeouts.has(later));
  assert.match(w.latest().embeds[0].description, /\*\*12\*\* kicked by/);
  const count = w.log.kicked.length; await w.tick(); assert.equal(w.log.kicked.length, count);
  await w.press('mod', w.button('Turn off')); await w.tick();
  assert.match(text(await w.press('senior', go)), /undone/);
});

test('/raid on works by hand, for staff only, and ends by itself', async () => {
  const w = await world();
  const before = await w.join(3, 500);
  assert.match(text(await w.raid('other', 'on')), /staff only/);
  assert.match(text(await w.raid('mod', 'on')), /Raid mode is on/);
  assert.ok(w.t.discord.invitesPaused, 'paused right away, even if the helper is off');
  assert.match(text(await w.raid('senior', 'on')), /already on/);
  await w.tick();
  assert.deepEqual([...w.log.timeouts.keys()], before.ids);
  w.restart(); await w.tick();
  assert.equal((await w.join(1, 500)).held.length, 1, 'still on after a restart');
  w.t.advance(3601); await w.tick();
  assert.match(w.latest().embeds[0].title, /off/);
  assert.equal((await w.join(1, 500)).held.length, 0);
});

test('people who chatted here before are never held for joining', async () => {
  const w = await world();
  const back = w.account(3);
  await w.db.exec('INSERT INTO member_levels VALUES (?,500,0,1)', [back]);
  await w.raid('mod', 'on'); await w.tick();
  w.log.timeouts.clear();
  assert.equal((await w.join(1, 3)).held.length, 1);
  const raids = createRaids({ db: w.db, actions: {}, settings: { alertChannel: ALERT }, now: w.t.now, warn: async () => {} });
  assert.equal(await raids.onJoin({ userId: back }), false);
});

test('a new member who spams is stopped; regulars, staff and fast talkers aren’t', async () => {
  const w = await world();
  const spam = w.account(200), old = w.account(200), mod = w.account(200), chatty = w.account(200), spread = w.account(200);
  for (let i = 0; i < 8; i++) { await w.say(spam, i); await w.say(old, i, { joinedAt: w.t.now() - 8 * DAY }); await w.say(mod, i, { staff: true }); }
  assert.deepEqual([...w.log.timeouts.keys()], [spam]);
  assert.equal(w.log.removed.length, 8);
  assert.match(w.log.sent[0].embeds[0].title, /Spam stopped/);
  for (let i = 0; i < 40; i++) { await w.say(chatty, i); w.t.advance(1); }
  assert.ok(!w.log.timeouts.has(chatty), 'a message every second is still a conversation');
  for (let i = 0; i < 5; i++) { await w.say(spread, i, { channelId: `c${i}` }); w.t.advance(2); }
  assert.ok(w.log.timeouts.has(spread));
});

test('accounts that joined quietly and spam together are a raid', async () => {
  const w = await world();
  const ids = [1, 2, 3].map(() => w.account(400));
  for (const id of ids) for (let i = 0; i < 8; i++) await w.say(id, i);
  assert.match(w.log.sent.at(-1).embeds[0].title, /Raid mode is on/);
  await w.tick();
  assert.match(w.latest().embeds[0].description, /3 new members started spamming/);
  assert.equal(w.log.timeouts.size, 3);
});

test('missing permissions are named once, and the rest still works', async () => {
  const w = await world();
  w.refuse({ pauseInvites: 50013, timeout: 50013 });
  await w.join(20, 1);
  assert.equal(w.log.warnings.length, 1);
  assert.match(w.latest().embeds[0].description, /couldn’t pause invites/);
  w.t.discord.failures.set('PUT /guilds', { status: 403, code: 50013 });
  await w.raid('mod', 'off');
  assert.match(text(await w.raid('mod', 'on')), /couldn’t pause invites/);
});

test('without an alert channel, raid protection stays off', async () => {
  const w = await world({ alertChannel: null });
  await w.join(50, 1); await w.tick();
  assert.equal(w.log.sent.length + w.log.timeouts.size, 0);
});
