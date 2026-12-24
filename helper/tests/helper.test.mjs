// The real helper, connected to a small pretend Discord on this computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import sharp from 'sharp';
import { WebSocketServer } from 'ws';
import { wrap } from '../../src/db.mjs';
import { connect } from '../connect.mjs';
import * as art from '../image.mjs';

const GUILD = '900000000000000001', BOT = '900000000000000002', CHAT = '555000000000000001', DOOR = '555000000000000002', THREAD = '555000000000000003', QUIET = '555000000000000004', START = '555000000000000005';
const ANN = '100000000000000001', BOB = '100000000000000002', L5 = '810000000000000005', AVATAR = 'a_0123456789abcdef0123456789abcdef';
const until = async (check, what) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error(`Timed out: ${what}`); };

async function pretendDiscord() {
  const calls = [];
  let socket, seq = 0, identify;
  const server = createServer((req, res) => {
    const parts = []; req.on('data', d => parts.push(d)).on('end', () => {
      const path = req.url.replace(/^\/api\/v10/, '').split('?')[0], body = Buffer.concat(parts);
      calls.push({ method: req.method, path, body });
      const send = (status, data) => { res.writeHead(status, data ? { 'content-type': 'application/json' } : {}); res.end(data && JSON.stringify(data)); };
      if (path === '/gateway/bot') return send(200, { url: `ws://127.0.0.1:${server.address().port}`, shards: 1, session_start_limit: { total: 1000, remaining: 1000, reset_after: 0, max_concurrency: 1 } });
      if (/\/roles\/\d+$/.test(path)) return send(204);
      if (/\/incident-actions$/.test(path)) return send(200, {});
      if (/\/messages\/bulk-delete$/.test(path)) return send(204);
      if (/^\/guilds\/\d+\/members\/\d+$/.test(path)) return req.method === 'DELETE' ? send(204) : send(200, { user: { id: path.split('/').at(-1), username: 'x' }, roles: [], joined_at: new Date().toISOString(), communication_disabled_until: JSON.parse(body.toString() || '{}').communication_disabled_until ?? null });
      if (path === '/users/@me/channels') return send(200, { id: '999', type: 1, recipients: [{ id: ANN, username: 'ann' }] });
      if (/\/messages(\/\d+)?$/.test(path)) return send(200, { id: String(777000000000000000n + BigInt(calls.length)), channel_id: path.split('/')[2], author: { id: BOT, username: 'LoungeBot' }, content: '', embeds: [], attachments: [], mentions: [], type: 0, timestamp: new Date().toISOString() });
      send(404, { code: 0, message: 'unknown' });
    });
  });
  const wss = new WebSocketServer({ server });
  const emit = (t, d) => socket.send(JSON.stringify({ op: 0, s: ++seq, t, d }));
  wss.on('connection', ws => {
    socket = ws;
    ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 } }));
    ws.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.op === 1) ws.send(JSON.stringify({ op: 11 }));
      if (m.op !== 2) return;
      identify = m.d;
      emit('READY', { v: 10, user: { id: BOT, username: 'LoungeBot', bot: true }, guilds: [{ id: GUILD, unavailable: true }], session_id: 's', resume_gateway_url: `ws://127.0.0.1:${server.address().port}`, application: { id: BOT, flags: 0 } });
      const text = (id, extra = {}) => ({ id, type: 0, name: id, position: 0, permission_overwrites: [], ...extra });
      emit('GUILD_CREATE', {
        id: GUILD, unavailable: false, name: 'DevLounge', owner_id: ANN, member_count: 2, large: false, features: [], emojis: [], stickers: [], presences: [], voice_states: [], stage_instances: [], guild_scheduled_events: [], soundboard_sounds: [],
        roles: [{ id: GUILD, name: '@everyone', permissions: '0', position: 0 }, { id: L5, name: 'Level 5', permissions: '0', position: 1 }],
        channels: [text(CHAT), text(DOOR), text(QUIET), text(START)],
        threads: [{ id: THREAD, type: 11, name: 't', parent_id: QUIET, guild_id: GUILD, thread_metadata: { archived: false, auto_archive_duration: 60, archive_timestamp: new Date().toISOString(), locked: false } }],
        members: [{ user: { id: BOT, username: 'LoungeBot', bot: true }, roles: [], joined_at: new Date().toISOString() }],
      });
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let id = 0;
  const say = (user, channel, extra = {}) => emit('MESSAGE_CREATE', { id: String(666000000000000000n + BigInt(++id)), channel_id: channel, guild_id: GUILD, type: 0, content: '', author: { id: user, username: `u${user}`, bot: false, ...extra.author }, member: { roles: [], joined_at: new Date().toISOString() }, timestamp: new Date().toISOString(), embeds: [], attachments: [], mentions: [], mention_roles: [], ...extra.message });
  return {
    api: `http://127.0.0.1:${server.address().port}/api`, calls, emit, say, identify: () => identify,
    to: (method, pattern) => calls.filter(c => c.method === method && pattern.test(c.path)),
    close: () => { wss.close(); socket?.terminate(); server.closeAllConnections(); server.close(); },
  };
}

test('joins, messages and leaving, over a real connection', async t => {
  const discord = await pretendDiscord();
  const sql = createClient({ url: `file:${join(mkdtempSync(join(tmpdir(), 'helper-')), 'db')}` });
  const dir = new URL('../../migrations/', import.meta.url);
  for (const f of readdirSync(dir).sort()) await sql.executeMultiple(readFileSync(new URL(f, dir), 'utf8'));
  const row = async id => (await sql.execute({ sql: 'SELECT * FROM member_levels WHERE discord_id=?', args: [id] })).rows[0];
  const avatars = [], drawn = [];
  const pretend = name => async p => { drawn.push([name, p]); return Buffer.from(`GIF89a-${name}`); };
  const { client, tick } = connect({
    db: wrap(sql), rest: { api: discord.api, retries: 0 },
    avatar: async url => { avatars.push(url); return Buffer.from('avatar'); },
    art: { WELCOME: Buffer.from('plain'), drawWelcome: pretend('with-avatar'), drawLevelUp: pretend('levelup'), drawRank: pretend('rank'), drawLeaderboard: pretend('board') },
    settings: { guildId: GUILD, levelRoles: [{ level: 5, role: L5 }], noXpChannels: new Set([QUIET]), welcomeChannel: DOOR, startChannel: START, logChannel: null, alertChannel: START, alertRole: L5 },
  });
  t.after(async () => { await client.destroy(); discord.close(); });
  await client.login('pretend.token.only');
  await until(() => client.guilds.cache.get(GUILD)?.available, 'the server');
  assert.equal(discord.identify().intents, 1 | 2 | 512, 'servers, members and messages; not message content');

  discord.emit('GUILD_MEMBER_ADD', { guild_id: GUILD, user: { id: BOB, username: 'bob', avatar: AVATAR }, roles: [], joined_at: new Date().toISOString() });
  discord.emit('GUILD_MEMBER_ADD', { guild_id: GUILD, user: { id: '100000000000000009', username: 'some-bot', bot: true }, roles: [], joined_at: new Date().toISOString() });
  await until(() => discord.to('POST', new RegExp(`/channels/${DOOR}/messages`)).length, 'the welcome');
  const welcome = discord.to('POST', new RegExp(`/channels/${DOOR}/messages`))[0].body.toString('latin1');
  assert.ok(welcome.includes(`Welcome <@${BOB}> to DevLounge. Please head over to <#${START}> to get started!`));
  assert.ok(welcome.includes('GIF89a-with-avatar') && welcome.includes('filename="welcome.gif"') && welcome.includes('attachment://welcome.gif'));
  assert.deepEqual(avatars, [`https://cdn.discordapp.com/avatars/${BOB}/${AVATAR}.png?size=256`], 'their avatar, as a still picture');

  assert.equal(discord.to('POST', new RegExp(`/channels/${DOOR}/messages`)).length, 1, 'bots aren’t welcomed');

  await sql.execute({ sql: 'INSERT INTO member_levels VALUES (?,1149,0,NULL)', args: [ANN] }); // one XP short of level 5
  discord.say(ANN, QUIET); discord.say(ANN, THREAD);
  discord.say(ANN, CHAT, { message: { type: 7 } });
  discord.say('100000000000000009', CHAT, { author: { bot: true } });
  discord.say(ANN, CHAT);
  await until(() => discord.to('POST', /\/channels\/999\/messages/).length, 'the level-up DM');
  assert.equal(discord.to('PUT', new RegExp(`/members/${ANN}/roles/${L5}`)).length, 1);
  const dm = discord.to('POST', /\/channels\/999\/messages/)[0].body.toString('latin1');
  assert.ok(dm.includes('You reached **level 5** in DevLounge and got the **Level 5** role!') && dm.includes('GIF89a-levelup'));
  assert.equal(discord.to('POST', new RegExp(`/channels/${CHAT}/messages`)).length, 0, 'nothing in the channel');

  // What the Worker's /rank reply looks like from here: an empty message, then its text.
  const answer = { id: '888000000000000001', channel_id: CHAT, guild_id: GUILD, type: 20, author: { id: BOT, username: 'LoungeBot', bot: true }, content: '', embeds: [], attachments: [], mentions: [], mention_roles: [], timestamp: new Date().toISOString() };
  const embeds = [{ type: 'rich', title: 'Level 5', url: `https://devlounge.cc/#rank-${ANN}-1` }];
  discord.emit('MESSAGE_CREATE', { ...answer, flags: 128 });
  discord.emit('MESSAGE_UPDATE', { ...answer, embeds });
  discord.emit('MESSAGE_UPDATE', { ...answer, embeds });
  discord.say(BOB, CHAT, { message: { id: '888000000000000002', embeds } }); // a copy by someone else is ignored
  const patch = new RegExp(`/channels/${CHAT}/messages/`);
  await until(() => discord.to('PATCH', patch).length, 'the rank picture');
  await until(async () => await row(BOB), 'the last message');
  assert.equal(discord.to('PATCH', patch).length, 1);
  assert.ok(discord.to('PATCH', patch)[0].path.endsWith(answer.id) && discord.to('PATCH', patch)[0].body.toString('latin1').includes('GIF89a-rank'));
  // Turning a page: only the buttons say so. The rest of the message is a picture already.
  const button = (custom_id, label) => ({ type: 2, style: 2, label, custom_id, disabled: true });
  discord.emit('MESSAGE_UPDATE', { ...answer, id: '888000000000000003', embeds: [{ type: 'rich', image: { url: 'https://cdn.discordapp.com/x.gif' } }], components: [{ type: 1, components: [button(`lbgo:${ANN}:1`, 'Loading page 1...')] }] });
  await until(() => discord.to('PATCH', patch).length === 2, 'the leaderboard picture');
  assert.ok(discord.to('PATCH', patch)[1].body.toString('latin1').includes('GIF89a-board'));
  drawn.pop();
  assert.deepEqual([drawn.at(-1)[1].level, drawn.at(-1)[1].name], [5, 'ann']);
  const { xp } = await row(ANN);
  assert.ok(xp >= 1164 && xp <= 1174, 'only the one ordinary message counted');
  assert.equal(await row('100000000000000009'), undefined);

  // A raid: twelve accounts made today.
  const fresh = i => String((BigInt(Date.now() - 1420070400000) << 22n) + BigInt(i));
  const welcomes = discord.to('POST', new RegExp(`/channels/${DOOR}/messages`)).length;
  for (let i = 0; i < 12; i++) discord.emit('GUILD_MEMBER_ADD', { guild_id: GUILD, user: { id: fresh(i), username: `raider${i}` }, roles: [], joined_at: new Date().toISOString() });
  await until(async () => { await tick(); return discord.to('PATCH', /\/members\/\d+$/).length === 13; }, 'everyone being held: twelve, and Bob who joined in the same minute');
  await until(() => discord.to('POST', new RegExp(`/channels/${START}/messages`)).length, 'the alert');
  assert.match(discord.to('PUT', /incident-actions/)[0].body.toString(), /"invites_disabled_until":"20/);
  const alert = JSON.parse(discord.to('POST', new RegExp(`/channels/${START}/messages`))[0].body);
  assert.match(alert.embeds[0].title, /Raid mode is on/); assert.deepEqual(alert.allowed_mentions.roles, [L5]);
  assert.equal(discord.to('POST', new RegExp(`/channels/${START}/messages`)).length, 1);
  await sql.execute("UPDATE raids SET kick_by='1', kick_before=9999999999");
  await tick();
  assert.equal(discord.to('DELETE', /\/members\/\d+$/).length, 13);
  assert.ok(discord.to('POST', new RegExp(`/channels/${DOOR}/messages`)).length < welcomes + 12, 'raiders aren’t welcomed once it’s noticed');

  discord.emit('GUILD_MEMBER_REMOVE', { guild_id: GUILD, user: { id: ANN, username: 'ann' } });
  await until(async () => (await row(ANN)).left_at, 'leaving');
});

const square = background => sharp({ create: { width: 128, height: 128, channels: 3, background } }).png().toBuffer();
/** Every frame has this colour at (x, y), and the GIF still plays like its background. */
async function everyFrame(gif, frames, x, y, isRight) {
  const image = sharp(gif, { animated: true }), meta = await image.metadata();
  assert.equal(meta.pages, frames); assert.equal(meta.loop, 0); assert.ok(meta.delay.every(d => d === 60));
  assert.ok(gif.length < 8_000_000, 'small enough to upload');
  const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let f = 0; f < frames; f++) {
    const at = ((f * meta.pageHeight + y) * info.width + x) * info.channels;
    assert.ok(isRight(data[at], data[at + 1], data[at + 2]), `frame ${f}: ${data.subarray(at, at + 3)}`);
  }
}
const red = (r, g, b) => r > 190 && g < 90 && b < 90, green = (r, g, b) => g > 140 && r < 110 && b < 110;

test('cards have the person’s avatar in every frame', { concurrency: true }, async t => {
  const avatar = await square('#ff2020');
  await t.test('welcome', async () => everyFrame(await art.drawWelcome(avatar), 48, 1012, 200, red));
  await t.test('level up', async () => everyFrame(await art.drawLevelUp({ avatar, name: 'Mira', level: 20 }), 48, 1012, 200, red));
  await t.test('rank', async () => everyFrame(await art.drawRank({ avatar, name: 'x'.repeat(80), level: 60, into: 0, needed: 21100, place: 1234 }), 48, 1012, 200, red));
});

test('the leaderboard has everyone’s avatar next to their name', async () => {
  const [r, g] = await Promise.all([square('#ff2020'), square('#20c040')]);
  const gif = await art.drawLeaderboard({ page: 113, pages: 120, people: Array.from({ length: 10 }, (_, i) => ({ avatar: i % 2 ? g : r, name: `n${i}`, level: 9, place: 1121 + i })) });
  await Promise.all([everyFrame(gif, 48, 116, 127, red), everyFrame(gif, 48, 116, 127 + 9 * 56, green)]);
});

test('too many pictures at once are refused instead of piling up', async () => {
  const bad = Buffer.from('not a picture');
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => art.drawWelcome(bad)));
  assert.equal(results.filter(r => /too many/.test(r.reason.message)).length, 4);
  await assert.rejects(art.drawWelcome(bad), e => !/too many/.test(e.message)); // and it works again afterwards
});

test('avatars only come from Discord', async () => {
  await assert.rejects(art.fetchAvatar('https://evil.example/a.png'), /not a Discord avatar/);
  await assert.rejects(art.fetchAvatar('https://cdn.discordapp.com/a.png', async () => new Response('', { status: 404 })), /avatar 404/);
  await assert.rejects(art.fetchAvatar('https://cdn.discordapp.com/a.png', async () => new Response(new Uint8Array(4_000_001))), /too large/);
});
