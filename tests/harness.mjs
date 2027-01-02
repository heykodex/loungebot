// A real libSQL database and the real bot, with Discord simulated at the HTTP boundary.
import { createClient } from '@libsql/client';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';

const root = new URL('..', import.meta.url).pathname;
export const GUILD = '900000000000000001', APP = '900000000000000002', SITE = 'https://devlounge.cc', BOT = 'https://loungebot.example';
export const USERS = {
  owner: ['100000000000000001', 'owner'], boss: ['100000000000000002', 'boss'], mod: ['100000000000000003', 'mira'],
  senior: ['100000000000000004', 'sam'], troll: ['100000000000000005', 'troll'], other: ['100000000000000006', 'other'],
};
export const ROLES = { mod: '800000000000000001', senior: '800000000000000002' };
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'lounge-'));
  const url = `file:${join(dir, 'db.sqlite')}`;
  const client = createClient({ url });
  // The bot's own database requests, to check the free limit.
  const used = { database: 0, sleep: async () => {} };
  const botClient = { execute: (...a) => { used.database++; return client.execute(...a); }, batch: (...a) => { used.database++; return client.batch(...a); } };
  for (const file of readdirSync(join(root, 'migrations')).sort()) await client.executeMultiple(readFileSync(join(root, 'migrations', file), 'utf8'));

  const keys = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('hex');

  const discord = {
    calls: [], webCalls: [], web: () => Response.json({ ok: false, error: 'no stub' }), dms: [], replies: [], channel: [], closedDms: new Set(), failures: new Map(),
    members: new Map(Object.entries({ owner: [], boss: [], mod: [ROLES.mod], senior: [ROLES.senior], troll: [], other: [] }).map(([k, roles]) => [USERS[k][0], roles])),
    servers: new Map(), invites: new Map(), places: [], written: new Map(), invitesPaused: null, joinFlags: 0, roleNames: [], timeouts: new Map(), bans: new Set(), files: new Map(), uploads: [], banners: true,
    did: (method, pattern) => discord.calls.filter(c => c.method === method && pattern.test(c.path)),
  };
  const reply = (body, status = 200) => status === 204 ? new Response(null, { status }) : Response.json(body, { status });

  async function fetcher(input, init = {}) {
    const target = new URL(input), method = init.method ?? 'GET';
    if (target.hostname === 'devlounge.cc') { // the website's signed Marketplace API
      const call = { path: target.pathname, raw: String(init.body), body: JSON.parse(init.body), headers: init.headers };
      discord.webCalls.push(call);
      return discord.web(call);
    }
    if (target.hostname === 'example.com') return discord.banners ? new Response(`GIF89a ${target.pathname}`, { headers: { 'content-type': 'image/gif' } }) : new Response('down', { status: 503 });
    if (target.hostname === 'cdn.discordapp.com') {
      const file = discord.files.get(target.pathname);
      return file ? new Response(file) : new Response('gone', { status: 404 });
    }
    const path = target.pathname.replace('/api/v10', '');
    const form = init.body instanceof FormData ? init.body : null, body = form ? JSON.parse(form.get('payload_json')) : typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (form) discord.uploads.push({ name: form.get('files[0]').name, text: await form.get('files[0]').text(), type: init.headers['content-type'] });
    discord.calls.push({ method, path, body, query: target.searchParams });
    for (const [key, failure] of discord.failures) if (`${method} ${path}`.startsWith(key)) return reply({ code: failure.code, message: 'nope', retry_after: failure.retry }, failure.status);
    let m;
    if ((m = path.match(/^\/users\/(\d+)$/))) {
      const found = Object.values(USERS).find(([id]) => id === m[1]);
      return found ? reply({ id: found[0], username: found[1], global_name: null, avatar: null }) : reply({ code: 10013 }, 404);
    }
    if ((m = path.match(/^\/invites\/([\w-]+)$/))) return discord.invites.has(m[1]) ? reply(discord.invites.get(m[1])) : reply({ code: 10006 }, 404);
    if ((m = path.match(/^\/guilds\/(\d+)\/members\/(\d+)$/)) && m[1] !== GUILD) { // another server: a set of members, or the bot isn't in it
      const there = discord.servers.get(m[1]);
      return !there ? reply({ code: 50001 }, 403) : there.has(m[2]) ? reply({ user: { id: m[2] }, roles: [] }) : reply({ code: 10007 }, 404);
    }
    if ((m = path.match(/^\/guilds\/\d+\/members\/(\d+)$/))) {
      if (!discord.members.has(m[1])) return reply({ code: 10007 }, 404);
      if (method === 'PATCH') discord.timeouts.set(m[1], body.communication_disabled_until);
      if (method === 'DELETE') { discord.members.delete(m[1]); return reply(null, 204); }
      return reply({ user: { id: m[1], username: Object.values(USERS).find(([id]) => id === m[1])?.[1] ?? 'someone', avatar: null }, roles: discord.members.get(m[1]), communication_disabled_until: discord.timeouts.get(m[1]) ?? null });
    }
    if (/^\/guilds\/\d+\/incident-actions$/.test(path)) { discord.invitesPaused = body.invites_disabled_until; return reply({}); }
    if (/^\/guilds\/\d+$/.test(path)) return reply({ owner_id: USERS.owner[0], system_channel_id: discord.joinChannel ?? null, system_channel_flags: discord.joinFlags, roles: discord.roleNames });
    if (/^\/guilds\/\d+\/channels$/.test(path)) return reply(discord.places.filter(c => ![10, 11, 12].includes(c.type)));
    if (/^\/guilds\/\d+\/threads\/active$/.test(path)) return reply({ threads: discord.places.filter(c => [10, 11, 12].includes(c.type)), members: [] });
    if ((m = path.match(/^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/))) {
      const had = discord.members.get(m[1]);
      if (!had) return reply({ code: 10007 }, 404);
      discord.members.set(m[1], [...had.filter(r => r !== m[2]), ...(method === 'PUT' ? [m[2]] : [])]);
      return reply(null, 204);
    }
    if ((m = path.match(/^\/guilds\/\d+\/bans\/(\d+)$/))) {
      if (method === 'PUT') { discord.bans.add(m[1]); discord.members.delete(m[1]); } else discord.bans.delete(m[1]);
      return reply(null, 204);
    }
    if (path === '/users/@me/channels') return reply({ id: `dm-${body.recipient_id}` });
    if ((m = path.match(/^\/channels\/dm-(\d+)\/messages$/))) {
      if (discord.closedDms.has(m[1])) return reply({ code: 50007 }, 403);
      discord.dms.push({ to: m[1], ...body });
      return reply({ id: '1' });
    }
    if ((m = path.match(/^\/channels\/(\d+)\/messages$/)) && method === 'GET') { // like Discord: the oldest ones after `after`, newest first
      const after = BigInt(target.searchParams.get('after') ?? 0), limit = Number(target.searchParams.get('limit'));
      return reply((discord.written.get(m[1]) ?? []).filter(x => BigInt(x.id) > after).slice(...(target.searchParams.has('after') ? [0, limit] : [-limit])).reverse());
    }
    if (method === 'DELETE' || path.endsWith('/bulk-delete')) return reply(null, 204);
    if (path.startsWith('/channels/')) {
      discord.channel.push(body);
      return reply({ id: path.match(/messages\/(\d+)$/)?.[1] ?? String(600000000000000000n + BigInt(discord.channel.length)) });
    }
    if (path.startsWith('/webhooks/')) { discord.replies.push(body); return reply({}); }
    throw new Error(`Unhandled Discord call: ${method} ${path}`);
  }

  let clock = Math.floor(Date.now() / 1000);
  const env = {
    DISCORD_APP_ID: APP, DISCORD_PUBLIC_KEY: publicKey, DISCORD_BOT_TOKEN: 'bot-secret', DISCORD_GUILD_ID: GUILD,
    TURSO_DATABASE_URL: url, SITE_URL: SITE, MANAGEMENT_USER_IDS: USERS.boss[0],
  };
  const app = createApp({ createClient: () => botClient, fetcher, now: () => clock, sleep: ms => used.sleep(ms) });
  const pending = [];
  const execution = { waitUntil: p => pending.push(p) };
  const settle = async () => { while (pending.length) await pending.shift(); };

  await client.batch([
    { sql: "INSERT INTO staff_permissions VALUES ('role',?,'moderator','test',0)", args: [ROLES.mod] },
    { sql: "INSERT INTO staff_permissions VALUES ('role',?,'senior','test',0)", args: [ROLES.senior] },
  ], 'write');

  const user = key => ({ id: USERS[key][0], username: USERS[key][1], avatar: null });
  let counter = 1;
  async function signed(payload, { timestamp = String(clock), tamper = false } = {}) {
    const body = JSON.stringify(payload);
    const signature = Buffer.from(await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(timestamp + body))).toString('hex');
    const res = await app.fetch(new Request(`${BOT}/interactions`, { method: 'POST', body: tamper ? `${body} ` : body, headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp } }), env, execution);
    await settle();
    return res;
  }
  const interaction = (as, data, type = 2) => ({
    id: String(counter++), type, token: 'tok', guild_id: GUILD,
    member: { user: user(as), roles: discord.members.get(USERS[as][0]) ?? [] }, data,
  });

  /** Runs a slash command as someone and returns the reply Discord would show them. */
  async function command(as, name, values = {}, { sub, files = [] } = {}) {
    const resolved = { users: {}, attachments: {} };
    const options = Object.entries(values).map(([key, value]) => {
      if (key === 'user' && USERS[value]) { resolved.users[USERS[value][0]] = user(value); return { name: key, value: USERS[value][0] }; }
      return { name: key, value };
    });
    files.forEach((file, i) => {
      const id = `att${counter}-${i}`, path = `/attachments/1/${id}/shot.png`;
      discord.files.set(path, file);
      resolved.attachments[id] = { id, filename: 'proof shot.png', size: file.length, url: `https://cdn.discordapp.com${path}` };
      options.push({ name: `evidence-img${i + 1}`, value: id });
    });
    const res = await signed(interaction(as, { name, resolved, options: sub ? [{ name: sub, type: 1, options }] : options }));
    if (res.status !== 200) throw new Error(`interaction ${res.status}`);
    return discord.replies.at(-1);
  }

  const request = async (path, init = {}) => { const res = await app.fetch(new Request(BOT + path, init), env, execution); await settle(); return res; };

  return {
    app, env, discord, used, client, command, request, signed, interaction, execution, settle,
    advance: seconds => { clock += seconds; }, now: () => clock,
    query: async (sql, args = []) => (await client.execute({ sql, args })).rows,
    cron: async () => { await app.scheduled({}, env, execution); await settle(); },
  };
}

export const text = reply => JSON.stringify(reply);
export const modlogId = reply => text(reply).match(/modlogs\/([a-f0-9]{32})/)?.[1];

/** The signed request the staff dashboard sends. */
export async function staffCall(t, body, { secret = 'dash-secret', timestamp = String(t.now()), tamper = false, raw } = {}) {
  const { signBody } = await import('../src/internal.mjs');
  const text = raw ?? JSON.stringify(body);
  const signature = await signBody(secret, timestamp, text);
  const res = await t.app.fetch(new Request(`${BOT}/internal/staff-action`, {
    method: 'POST', body: tamper ? `${text} ` : text, headers: { 'x-staff-signature': signature, 'x-staff-timestamp': timestamp },
  }), { ...t.env, STAFF_API_SECRET: 'dash-secret' }, t.execution);
  await t.settle();
  return { status: res.status, body: await res.json() };
}
