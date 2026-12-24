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
import { drawWelcome, fetchAvatar } from '../image.mjs';

const plain = readFileSync(new URL('../assets/welcome.gif', import.meta.url));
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
      if (/\/messages$/.test(path)) return send(200, { id: String(777000000000000000n + BigInt(calls.length)), channel_id: path.split('/')[2], author: { id: BOT, username: 'LoungeBot' }, content: '', embeds: [], attachments: [], mentions: [], type: 0, timestamp: new Date().toISOString() });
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
  const avatars = [];
  const { client } = connect({
    db: wrap(sql), plain, rest: { api: discord.api, retries: 0 },
    render: async url => { avatars.push(url); return Buffer.from('GIF89a-with-avatar'); },
    settings: { guildId: GUILD, levelRoles: [{ level: 5, role: L5 }], noXpChannels: new Set([QUIET]), levelChannel: null, welcomeChannel: DOOR, startChannel: START, logChannel: null },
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

  await sql.execute({ sql: 'INSERT INTO member_levels VALUES (?,1149,0,NULL)', args: [ANN] }); // one XP short of level 5
  discord.say(ANN, QUIET); discord.say(ANN, THREAD);
  discord.say(ANN, CHAT, { message: { type: 7 } });
  discord.say('100000000000000009', CHAT, { author: { bot: true } });
  discord.say(ANN, CHAT);
  await until(() => discord.to('POST', new RegExp(`/channels/${CHAT}/messages`)).length, 'the level-up');
  assert.equal(discord.to('PUT', new RegExp(`/members/${ANN}/roles/${L5}`)).length, 1);
  assert.match(discord.to('POST', new RegExp(`/channels/${CHAT}/messages`))[0].body.toString(), /reached \*\*level 5\*\*/);
  const { xp } = await row(ANN);
  assert.ok(xp >= 1164 && xp <= 1174, 'only the one ordinary message counted');
  assert.equal(await row('100000000000000009'), undefined);

  discord.emit('GUILD_MEMBER_REMOVE', { guild_id: GUILD, user: { id: ANN, username: 'ann' } });
  await until(async () => (await row(ANN)).left_at, 'leaving');
  assert.equal(discord.to('POST', new RegExp(`/channels/${DOOR}/messages`)).length, 1, 'bots aren’t welcomed');
});

test('the avatar is drawn into every frame', async () => {
  const red = await sharp({ create: { width: 128, height: 128, channels: 3, background: '#ff2020' } }).png().toBuffer();
  const started = Date.now(), gif = await drawWelcome(plain, red);
  assert.ok(Date.now() - started < 30_000);
  assert.ok(gif.length < 8_000_000, 'small enough to upload');
  const [before, after] = await Promise.all([plain, gif].map(b => sharp(b, { animated: true }).metadata()));
  for (const key of ['pages', 'width', 'pageHeight', 'loop']) assert.equal(after[key], before[key], key);
  assert.deepEqual(after.delay, before.delay);
  const { data, info } = await sharp(gif, { animated: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let f = 0; f < after.pages; f++) {
    const at = ((f * 400 + 200) * info.width + 1012) * info.channels;
    assert.ok(data[at] > 200 && data[at + 1] < 80, `frame ${f}`);
  }
});

test('avatars only come from Discord', async () => {
  await assert.rejects(fetchAvatar('https://evil.example/a.png'), /not a Discord avatar/);
  await assert.rejects(fetchAvatar('https://cdn.discordapp.com/a.png', async () => new Response('', { status: 404 })), /avatar 404/);
  await assert.rejects(fetchAvatar('https://cdn.discordapp.com/a.png', async () => new Response(new Uint8Array(4_000_001))), /too large/);
});
