import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS, text } from './harness.mjs';
import { wrap } from '../src/db.mjs';
import { levelOf, progress, xpForNext } from '../src/levels.mjs';
import { createLevels } from '../helper/levels.mjs';
import { createCards } from '../helper/cards.mjs';
import { fit, line, plainName, widthOf } from '../helper/text.mjs';
import { createWelcome } from '../helper/welcome.mjs';
import { readSettings } from '../helper/settings.mjs';

const R = { 5: '810000000000000005', 10: '810000000000000010', 20: '810000000000000020' };
const CHAT = '555000000000000001', QUIET = '555000000000000002', ME = USERS.other[0];
const xpTo = level => { let sum = 0; for (let i = 0; i < level; i++) sum += xpForNext(i); return sum; };

async function world(more = {}) {
  const t = await setup();
  const log = { sent: [], added: [], removed: [], warnings: [] };
  let clock = 1_000_000, fail = null, closed = false, drawFails = false;
  const levelsByRole = Object.fromEntries(Object.entries(R).map(([level, role]) => [role, level]));
  const art = { drawLevelUp: async p => { if (drawFails) throw new Error('no'); return `card:${p.name}:${p.avatar}:${p.level}`; } };
  const person = async id => ({ name: `n${id.at(-1)}`, avatar: `a${id.at(-1)}` });
  const roles = new Set(), db = wrap(t.client);
  const actions = {
    dm: async (user, payload) => { if (closed) throw Object.assign(new Error('Cannot send'), { code: 50007 }); log.sent.push({ user, ...payload }); },
    roleName: role => `Level ${levelsByRole[role]}`,
    addRole: async (_user, role) => { if (fail) throw fail; log.added.push(role); roles.add(role); },
    removeRole: async (_user, role) => { if (fail) throw fail; log.removed.push(role); roles.delete(role); },
  };
  const settings = { levelRoles: Object.entries(R).map(([level, role]) => ({ level: Number(level), role })), noXpChannels: new Set([QUIET]), ...more };
  const make = () => createLevels({ db, actions, settings, art, person, now: () => clock, random: () => 0.5, warn: async w => { log.warnings.push(w); } });
  let levels = make();
  const chat = (extra = {}) => levels.onMessage({ userId: ME, channelIds: [CHAT], roleIds: [...roles], ...extra });
  const xp = async () => Number((await t.query('SELECT xp FROM member_levels WHERE discord_id=?', [ME]))[0]?.xp ?? 0);
  const setXp = value => t.client.execute({ sql: 'INSERT INTO member_levels (discord_id,xp,last_xp_at) VALUES (?1,?2,0) ON CONFLICT DO UPDATE SET xp=?2', args: [ME, value] });
  return { t, log, roles, chat, xp, setXp, wait: s => { clock += s; }, fail: e => { fail = e; }, close: () => { closed = true; }, breakArt: () => { drawFails = true; }, restart: () => { levels = make(); }, get levels() { return levels; } };
}

test('level maths', () => {
  assert.equal(levelOf(0), 0);
  for (const level of [1, 5, 10, 60]) { assert.equal(levelOf(xpTo(level)), level); assert.equal(levelOf(xpTo(level) - 1), level - 1); }
  assert.deepEqual(progress(xpTo(5) + 7), { level: 5, into: 7, needed: xpForNext(5) });
  assert.ok(xpTo(5) / 20 / 60 < 1.2 && xpTo(10) / 20 / 60 < 4.5 && xpTo(60) / 20 / 60 > 300, 'hours of chatting');
});

test('one message a minute counts, even across a restart', async () => {
  const w = await world();
  for (let i = 0; i < 20; i++) await w.chat();
  assert.equal(await w.xp(), 20);
  w.restart();
  await w.chat();
  assert.equal(await w.xp(), 20);
  w.wait(60);
  await Promise.all([w.chat(), w.chat(), w.chat()]);
  assert.equal(await w.xp(), 40);
});

test('no XP in quiet channels, or in their threads', async () => {
  const w = await world();
  await w.chat({ channelIds: [QUIET] });
  await w.chat({ channelIds: ['1', QUIET, '2'] });
  assert.equal(await w.xp(), 0);
  await w.chat();
  assert.equal(await w.xp(), 20, 'and those messages don’t use up the minute');
});

test('reaching a reward swaps the role and sends one DM with their own card', async () => {
  const w = await world();
  await w.setXp(xpTo(4) - 5);
  await w.chat();
  assert.equal(w.log.sent.length, 0, 'ordinary levels are quiet');
  await w.setXp(xpTo(5) - 5); w.wait(60);
  await w.chat();
  assert.deepEqual(w.log.added, [R[5]]);
  await w.setXp(xpTo(10) - 5); w.wait(60);
  await w.chat();
  assert.deepEqual([...w.roles], [R[10]], 'one level role at a time');
  assert.equal(w.log.sent.length, 2);
  assert.equal(w.log.sent[1].embeds[0].description, '🎉 You reached **level 10** in DevLounge and got the **Level 10** role!');
  assert.equal(w.log.sent[1].files[0].attachment, 'card:n6:a6:10');
  assert.deepEqual(w.log.sent[1].allowedMentions, { parse: [] });
  assert.equal(w.log.sent[1].user, ME);
  w.wait(60); await w.chat();
  assert.equal(w.log.sent.length, 2);
});

test('closed DMs still get the role, and a broken picture still gets the text', async () => {
  const shut = await world();
  shut.close(); await shut.setXp(xpTo(5) - 5);
  await shut.chat();
  assert.deepEqual([...shut.roles], [R[5]]);
  const plain = await world();
  plain.breakArt(); await plain.setXp(xpTo(5) - 5);
  await plain.chat();
  assert.match(plain.log.sent[0].embeds[0].description, /level 5/);
  assert.equal(plain.log.sent[0].files, undefined);
});

test('/rank and /leaderboard replies become pictures, once', async () => {
  const w = await world(), edits = [], seen = [];
  const cards = createCards({
    db: wrap(w.t.client), person: async id => ({ name: `n${id}`, avatar: 'a' }),
    actions: { edit: async (channel, message, payload) => { edits.push({ channel, message, ...payload }); } },
    art: { drawRank: async p => { seen.push(p); return 'rank'; }, drawLeaderboard: async p => { seen.push(p); return 'board'; } },
  });
  for (let i = 0; i < 11; i++) await w.t.client.execute({ sql: 'INSERT INTO member_levels VALUES (?,?,0,NULL)', args: [String(700 + i), 9000 - i] });
  await w.setXp(xpTo(3) + 100);
  const url = (await w.t.command('other', 'rank')).embeds[0].url;
  await cards.onReply({ messageId: 'm1', channelId: 'c', url });
  await cards.onReply({ messageId: 'm1', channelId: 'c', url });
  assert.equal(edits.length, 1);
  assert.deepEqual([edits[0].message, edits[0].files[0].attachment, seen[0].level, seen[0].place, seen[0].into], ['m1', 'rank', 3, 12, 100]);
  assert.equal(edits[0].embeds[0].url, undefined, 'the finished picture is never drawn again');
  await cards.onReply({ messageId: 'm2', channelId: 'c', url: (await w.t.command('other', 'leaderboard')).embeds[0].url });
  assert.equal(seen[1].length, 10);
  assert.equal(edits[1].embeds[0].description, `**12.** <@${ME}> · Level 3`);
  for (const no of [undefined, 'https://devlounge.cc/', 'https://devlounge.cc/#rank-x']) await cards.onReply({ messageId: 'm3', channelId: 'c', url: no });
  assert.equal(edits.length, 2);
});

test('names that the font can’t draw become the username', () => {
  for (const [display, shown] of [['Mira', 'Mira'], ['sam 🔥', 'sam'], ['𝓡𝓲𝓸', 'Rio'], ['Zoë 2', 'Zoë 2'], ['Привет', 'user_1'], ['🔥🔥', 'user_1'], ['( ˘︶˘ ) V Ɛ', 'user_1'], ['<b>&', '<b>&']]) assert.equal(plainName(display, 'user_1'), shown);
  assert.ok(widthOf(fit('w'.repeat(99), 30, 200), 30) <= 200);
  assert.ok(!line('<b>&"', { x: 0, y: 0, size: 10, fill: '#fff' }).includes('<b>'), 'names are drawn as shapes, never put into the SVG as text');
});

test('a higher level role given by hand is left alone', async () => {
  const w = await world();
  w.roles.add(R[20]);
  await w.setXp(xpTo(10));
  await w.chat();
  assert.deepEqual([...w.roles], [R[20]]);
});

test('missing permissions: one warning, no lost XP, fixed later', async () => {
  const w = await world();
  await w.setXp(xpTo(5) - 5);
  w.fail(Object.assign(new Error('Missing Permissions'), { code: 50013 }));
  await w.chat(); w.wait(60); await w.chat();
  assert.equal(w.log.warnings.length, 1);
  assert.match(w.log.warnings[0], /Manage Roles/);
  assert.equal(w.log.sent.length, 0, 'nobody is told they got a role they didn’t get');
  assert.equal(await w.xp(), xpTo(5) + 35);
  w.fail(null); w.wait(600); await w.chat();
  assert.deepEqual([...w.roles], [R[5]]);
});

test('leaving hides someone, coming back restores them, and old data goes', async () => {
  const w = await world();
  await w.setXp(xpTo(10));
  await w.levels.onLeave(ME);
  assert.match(text(await w.t.command('mod', 'leaderboard')), /Nobody has a level/);
  await w.levels.onJoin(ME);
  assert.deepEqual(w.log.added, [R[10]]);
  assert.match(text(await w.t.command('mod', 'leaderboard')), /Level 10/);
  await w.levels.onJoin('123456789012345678');
  await w.levels.onLeave(ME);
  w.wait(89 * 86400); await w.levels.tidy(); assert.ok(await w.xp());
  w.wait(2 * 86400); await w.levels.tidy(); assert.equal(await w.xp(), 0);
});

test('/rank and /leaderboard answer everyone, and ping nobody', async () => {
  const w = await world();
  assert.match(text(await w.t.command('troll', 'rank')), /don’t have a level yet/);
  const people = Array.from({ length: 12 }, (_, i) => String(700000000000000000n + BigInt(i)));
  for (const [i, id] of people.entries()) await w.t.client.execute({ sql: 'INSERT INTO member_levels VALUES (?,?,0,NULL)', args: [id, 10000 - i] });
  await w.setXp(xpTo(3) + 100);
  const rank = await w.t.command('other', 'rank');
  assert.match(text(rank), /Level 3/); assert.match(text(rank), /#13/); assert.match(text(rank), /100 \/ 295 XP/);
  assert.match(text(await w.t.command('mod', 'rank', { user: 'other' })), new RegExp(`<@${ME}> is`));
  const board = await w.t.command('other', 'leaderboard');
  assert.equal(board.embeds[0].description.match(/<@/g).length, 11);
  assert.match(board.embeds[0].description, new RegExp(`\\*\\*13\\.\\*\\* <@${ME}>`));
  for (const reply of [rank, board]) assert.deepEqual(reply.allowed_mentions, { parse: [] });
  const ack = async name => (await (await w.t.signed(w.t.interaction('other', { name, options: [] }))).json());
  assert.deepEqual(await ack('rank'), { type: 5 });
  assert.deepEqual(await ack('modlogs'), { type: 5, data: { flags: 64 } });
});

function door(render = async url => `face:${url}`) {
  const sent = [], warnings = [];
  let clock = 0, hold = null;
  const w = createWelcome({
    actions: { send: async (channel, payload) => { await hold; sent.push({ channel, ...payload }); } }, now: () => clock, render, plain: 'plain', warn: async x => { warnings.push(x); },
    settings: { welcomeChannel: '1', startChannel: '1583573907297017977' },
  });
  return { sent, warnings, join: id => w.onJoin({ userId: id, avatarUrl: `u${id}` }), wait: s => { clock += s; }, hold: p => { hold = p; } };
}

test('the welcome has the person’s own avatar and the exact text', async () => {
  const d = door();
  await d.join('42');
  const [m] = d.sent;
  assert.equal(m.embeds[0].description, 'Welcome <@42> to DevLounge. Please head over to <#1583573907297017977> to get started!');
  assert.deepEqual(m.files, [{ attachment: 'face:u42', name: 'welcome.gif' }]);
  assert.deepEqual(m.allowedMentions, { parse: [] });
  await d.join('42');
  assert.equal(d.sent.length, 1, 'leaving and rejoining isn’t a way to spam');
  d.wait(601); await d.join('42');
  assert.equal(d.sent.length, 2);
});

test('a broken avatar still gets a welcome', async () => {
  const d = door(async () => { throw new Error('no'); });
  await d.join('1');
  assert.equal(d.sent[0].files[0].attachment, 'plain');
});

test('a raid doesn’t flood the channel', async () => {
  const d = door();
  let go; d.hold(new Promise(r => { go = r; }));
  const all = Array.from({ length: 200 }, (_, i) => d.join(String(i)));
  go(); await Promise.all(all);
  assert.equal(d.sent.length, 26);
  assert.equal(d.warnings.length, 1);
  assert.ok(d.sent.filter(m => m.files[0].attachment !== 'plain').length <= 6);
});

test('wrong settings are explained before anything starts', () => {
  const good = { DISCORD_BOT_TOKEN: 'x', TURSO_DATABASE_URL: 'x', DISCORD_GUILD_ID: ME, LEVEL_ROLES: `10:${R[10]}, 5:${R[5]}`, WELCOME_CHANNEL_ID: ME, WELCOME_START_CHANNEL_ID: ME };
  assert.deepEqual(readSettings(good).levelRoles.map(r => r.level), [5, 10]);
  const bad = (change, pattern) => assert.throws(() => readSettings({ ...good, ...change }), pattern);
  bad({ DISCORD_BOT_TOKEN: '' }, /DISCORD_BOT_TOKEN is missing/);
  bad({ LEVEL_ROLES: `five:${R[5]}` }, /bad entry/);
  bad({ LEVEL_ROLES: `5:${R[5]},5:${R[10]}` }, /twice/);
  bad({ WELCOME_START_CHANNEL_ID: '' }, /WELCOME_START_CHANNEL_ID is missing/);
  bad({ NO_XP_CHANNEL_IDS: 'general' }, /NO_XP_CHANNEL_IDS/);
});
