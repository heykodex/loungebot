/**
 * The DevLounge bot's live connection to Discord, for the server log. A Durable Object: one small program Cloudflare keeps running.
 *
 * It holds the connection open, writes down what it needs to describe a change (names, roles, who is in voice, and the last
 * three days of messages) and posts cards in the log channel. It also picks up listings typed in the market channels
 * (typed-listings.mjs) and keeps the member goal up to date (goal.mjs). It never punishes anyone, so if it stops, only those stop. When the connection drops, Discord replays what was missed: where it got to is saved with every event.
 *
 * Posting happens in alarms, a few seconds after something happened. That leaves time for the audit log to say who did it,
 * and it gives every batch a fresh set of requests, which the free plan limits.
 */
import { createDiscord } from './discord.mjs';
import { createTypedListings } from './typed-listings.mjs';
import { createGoal } from './goal.mjs';
import { person, joined, left, memberChanges, memberRow, messageDeleted, messageEdited, messagesPurged, voice, threadMade, fromAudit, merge, pack } from './log-cards.mjs';

const GATEWAY = 'https://gateway.discord.gg';
const INTENTS = { base: 1 | 4 | 128 | 512, members: 2, content: 32768 }; // servers, moderation, voice, messages
const WAIT = 3000, KEEP = 3 * 86400, QUEUE = 1000, TOGETHER = 6, ASK_AGAIN = 6 * 3600_000;
const FATAL = new Set([4004, 4010, 4011, 4012, 4013]);
const PRIVATE_THREAD = 12, FORUMS = new Set([15, 16]);
const idAt = ms => String((BigInt(Math.max(0, Math.floor(ms - 1420070400000))) << 22n)).padStart(20, '0');
const pad = id => String(id).padStart(20, '0'); // so IDs sort by age

/** Cloudflare's way to open a WebSocket. Tests bring their own. */
async function openSocket(url) {
  const res = await fetch(`${url}/?v=10&encoding=json`, { headers: { upgrade: 'websocket' } });
  if (!res.webSocket) throw new Error(`gateway answered ${res.status}`);
  res.webSocket.accept();
  return res.webSocket;
}

export function createLogConnection({ open = openSocket, fetcher = (...a) => fetch(...a), now = () => Date.now(), sleep } = {}) {
  return class LogConnection {
    constructor(state, env) {
      this.state = state; this.env = env; this.sql = state.storage.sql;
      this.discord = createDiscord({ token: env.DISCORD_BOT_TOKEN, fetcher, sleep });
      this.guild = env.DISCORD_GUILD_ID; this.channel = env.LOG_CHANNEL_ID;
      this.ignored = new Set([this.channel, ...String(env.LOG_IGNORE_CHANNEL_IDS ?? '').split(',').map(s => s.trim())].filter(Boolean));
      this.ws = null; this.opening = null; this.flushing = false; this.alarmAt = null;
      for (const table of [
        'kv (k TEXT PRIMARY KEY, v TEXT)', 'messages (id TEXT PRIMARY KEY, data TEXT NOT NULL)', 'members (id TEXT PRIMARY KEY, gen INTEGER NOT NULL, data TEXT NOT NULL)',
        'voice (id TEXT PRIMARY KEY, channel TEXT NOT NULL)', 'places (id TEXT PRIMARY KEY, parent TEXT, type INTEGER)',
      ]) this.sql.exec(`CREATE TABLE IF NOT EXISTS ${table} WITHOUT ROWID`);
      this.sql.exec('CREATE TABLE IF NOT EXISTS queue (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, at INTEGER NOT NULL, data TEXT NOT NULL)');
      this.typed = createTypedListings(this, { env, fetcher, now });
      this.goal = createGoal(this, { env, fetcher, now, sleep });
    }

    // --- Storage -------------------------------------------------------------------------------------------------
    rows(q, ...args) { return this.sql.exec(q, ...args).toArray(); }
    get(k) { const r = this.rows('SELECT v FROM kv WHERE k=?', k)[0]; return r ? JSON.parse(r.v) : null; }
    set(k, v) { if (v == null) this.sql.exec('DELETE FROM kv WHERE k=?', k); else this.sql.exec('INSERT INTO kv VALUES (?,?) ON CONFLICT (k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v)); }
    member(id) { const r = this.rows('SELECT data FROM members WHERE id=?', id)[0]; return r ? JSON.parse(r.data) : null; }
    saveMember(m, gen = this.get('gen') ?? 0) { this.sql.exec('INSERT INTO members VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET gen=excluded.gen, data=excluded.data', m.user.id, gen, JSON.stringify(memberRow(m))); }
    message(id) { const r = this.rows('SELECT data FROM messages WHERE id=?', pad(id))[0]; return r ? JSON.parse(r.data) : null; }
    user(id) { const m = id && this.member(id); return m ? { id, name: m.name, tag: m.tag, avatar: m.avatar } : null; }
    /** Not the log itself, nothing set to be ignored (a category counts for its channels), and never a private thread. */
    watched(channel) {
      let at = channel;
      for (let i = 0; i < 3 && at; i++) {
        if (this.ignored.has(at)) return false;
        const p = this.rows('SELECT parent, type FROM places WHERE id=?', at)[0];
        if (Number(p?.type) === PRIVATE_THREAD) return false;
        at = p?.parent;
      }
      return true;
    }
    place(c) { this.sql.exec('INSERT INTO places VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET parent=excluded.parent, type=excluded.type WHERE parent IS NOT excluded.parent OR type IS NOT excluded.type', c.id, c.parent_id ?? null, c.type ?? 0); }

    add(entry, key = null) {
      const old = key && this.rows('SELECT id, data FROM queue WHERE key=? AND at>? ORDER BY id DESC LIMIT 1', key, now() - WAIT * 2)[0];
      if (old) this.sql.exec('UPDATE queue SET data=? WHERE id=?', JSON.stringify(merge(JSON.parse(old.data), entry)), old.id);
      else this.sql.exec('INSERT INTO queue (key, at, data) VALUES (?,?,?)', key, now(), JSON.stringify(entry));
    }

    // --- Timing --------------------------------------------------------------------------------------------------
    /** One alarm for everything: the next heartbeat, the next batch of cards, or the next try to connect. */
    async plan() {
      const t = now(), first = this.rows(`SELECT MIN(at) at FROM queue${this.get('public') ? " WHERE key='public'" : ''}`)[0]?.at;
      const post = first == null ? Infinity : Math.max(Number(first) + WAIT, this.get('holdUntil') ?? 0);
      const next = Math.max(t + 50, Math.min(post, this.beatAt ?? Infinity, this.ws || this.opening ? Infinity : this.get('retryAt') ?? t, this.typed.next(), this.goal.next(), t + 45_000));
      if (this.alarmAt && this.alarmAt > t && this.alarmAt <= next) return;
      this.alarmAt = next;
      await this.state.storage.setAlarm(next);
    }
    async alarm() {
      this.alarmAt = null;
      try { await this.keepOpen(); this.beat(); this.tidy(); this.typed.run(); this.goal.run(); await this.post(); } catch (e) { console.error('log', e.stack ?? e.message); }
      await this.plan();
    }
    /** The every-minute job calls this: it wakes the connection up, and hands over what happened on the website. */
    async fetch(request) {
      const body = request.method === 'POST' ? await request.json() : {};
      if (body.goal) return Response.json(await this.goal.set(body.goal));
      if (body.entries) this.state.storage.transactionSync(() => { for (const e of body.entries) this.add(e); this.set('cursors', body.cursors); });
      await this.keepOpen().catch(e => console.error('log', e.message));
      await this.plan();
      return Response.json({ cursors: this.get('cursors'), connected: !!this.ws, waiting: Number(this.rows('SELECT COUNT(*) n FROM queue')[0].n) });
    }

    // --- The connection ------------------------------------------------------------------------------------------
    async keepOpen() {
      if (this.ws || this.opening || now() < (this.get('retryAt') ?? 0)) return;
      const session = this.get('session');
      this.opening = open(session?.url ?? GATEWAY);
      try {
        const ws = this.ws = await this.opening;
        this.acked = true; this.beatAt = null; this.openedAt = now();
        ws.addEventListener('message', m => { if (this.ws === ws) this.receive(m.data).catch(e => { console.error('log', e.stack ?? e.message); this.drop('error'); }); });
        ws.addEventListener('close', e => { if (this.ws === ws) this.closed(e.code).catch(x => console.error('log', x.message)); });
        ws.addEventListener('error', () => { if (this.ws === ws) this.closed(0).catch(x => console.error('log', x.message)); });
      } catch (e) { this.ws = null; this.later(); throw e; } finally { this.opening = null; }
    }
    /** Waits longer after every failure, up to 5 minutes, so a problem never turns into a flood of sign-ins. */
    later(ms) {
      const tries = (this.get('tries') ?? 0) + 1;
      this.set('tries', tries);
      this.set('retryAt', now() + (ms ?? Math.min(300_000, 1000 * 2 ** Math.min(tries, 9))));
    }
    /** Closes our side but keeps the session, so the next connection picks up where this one stopped. */
    drop(why, { fresh = false } = {}) {
      const ws = this.ws;
      this.ws = null; this.beatAt = null;
      if (fresh) this.set('session', null);
      this.later();
      try { ws?.close(4900, String(why)); } catch { /* it was already closed */ }
      return this.plan();
    }
    async closed(code) {
      this.ws = null; this.beatAt = null;
      if (code === 4014) { this.set('less', (this.get('less') ?? 0) + 1); this.set('lessAt', now()); this.set('session', null); } // a permission is off in the Developer Portal: ask for less
      if (code === 4007 || code === 4009) this.set('session', null);
      if (FATAL.has(code)) { console.error('log: Discord refused the connection', code); this.later(3600_000); } else this.later();
      await this.plan();
    }
    say(op, d) { this.ws?.send(JSON.stringify({ op, d })); }
    beat(force) {
      if (!this.ws || !this.interval) { if (this.ws && now() - this.openedAt > 60_000) this.drop('no hello'); return; }
      if (!force && now() < (this.beatAt ?? 0)) return;
      if (!force && !this.acked) { this.drop('no answer'); return; }
      this.acked = false;
      this.beatAt = now() + this.interval;
      this.say(1, this.get('session')?.seq ?? null);
    }
    intents() { const less = this.get('less') ?? 0; return INTENTS.base | (less < 2 ? INTENTS.members : 0) | (less < 1 ? INTENTS.content : 0); }

    seesMembers() { return !!(this.intents() & INTENTS.members); }

    async receive(raw) {
      const { op, d, s, t } = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
      if (op === 11) { this.acked = true; return; }
      if (op === 1) return this.beat(true);
      if (op === 7) return this.drop('asked to reconnect');
      if (op === 9) return this.drop('session ended', { fresh: !d });
      if (op === 10) {
        this.interval = Math.floor(d.heartbeat_interval * 0.8);
        this.beatAt = now() + Math.floor(this.interval / 2);
        const session = this.get('session'), token = this.env.DISCORD_BOT_TOKEN;
        if (session) this.say(6, { token, session_id: session.id, seq: session.seq });
        else this.say(2, { token, intents: this.intents(), large_threshold: 50, properties: { os: 'linux', browser: 'loungebot', device: 'loungebot' } });
        return this.plan();
      }
      if (op !== 0) return;
      // What happened and "we got this far" are saved together, so a replay never logs something twice.
      this.state.storage.transactionSync(() => {
        const session = this.get('session');
        if (t !== 'READY' && session && s <= session.seq) return;
        // An event it can't handle is skipped. Failing here would make Discord send it again forever.
        try { this.handle(t, d); } catch (e) { console.error('log', t, e.stack ?? e.message); }
        const after = this.get('session');
        if (after) this.set('session', { ...after, seq: s });
      });
      if (this.askMembers) { this.askMembers = false; this.say(8, { guild_id: this.guild, query: '', limit: 0 }); }
      this.typed.run();
      await this.plan();
    }

    // --- What happened -------------------------------------------------------------------------------------------
    handle(t, d) {
      const at = Math.floor(now() / 1000);
      if (t === 'READY') {
        const host = /^wss:\/\/[a-z0-9.-]+\.discord\.gg\/?$/.test(d.resume_gateway_url ?? '') ? d.resume_gateway_url.replace('wss:', 'https:').replace(/\/$/, '') : GATEWAY;
        this.set('session', { id: d.session_id, url: host, seq: 0 }); this.set('me', d.user.id); this.set('tries', null); this.set('retryAt', null);
        return;
      }
      if (t === 'RESUMED') { this.set('tries', null); this.set('retryAt', null); return; }
      if (t === 'GUILD_CREATE') return d.id === this.guild ? this.start(d, at) : undefined;
      if (d?.guild_id !== this.guild) return; // the DevLounge bot is in other servers too
      const me = this.get('me');
      switch (t) {
        case 'GUILD_MEMBERS_CHUNK': return this.chunk(d, at);
        case 'GUILD_MEMBER_ADD': this.saveMember(d); this.goal.changed(); return this.add(joined(d, at));
        case 'GUILD_MEMBER_REMOVE': {
          const before = this.member(d.user.id);
          this.sql.exec('DELETE FROM members WHERE id=?', d.user.id);
          this.goal.changed();
          return this.add(left(d.user, before, at), `left:${d.user.id}`);
        }
        case 'GUILD_MEMBER_UPDATE': {
          const before = this.member(d.user.id);
          if (before && JSON.stringify(before) === JSON.stringify(memberRow(d))) return;
          this.saveMember(d);
          if (before) for (const [key, entry] of memberChanges(before, d, at)) this.add(entry, key);
          return;
        }
        case 'VOICE_STATE_UPDATE': {
          const before = this.rows('SELECT channel FROM voice WHERE id=?', d.user_id)[0]?.channel ?? null, after = d.channel_id ?? null;
          if (before === after) return;
          if (after) this.sql.exec('INSERT INTO voice VALUES (?,?) ON CONFLICT (id) DO UPDATE SET channel=excluded.channel', d.user_id, after); else this.sql.exec('DELETE FROM voice WHERE id=?', d.user_id);
          return this.add(voice(person(d.member?.user) ?? this.user(d.user_id) ?? { id: d.user_id, name: d.user_id }, before, after, at));
        }
        case 'MESSAGE_CREATE':
          if (!d.author?.bot && !d.webhook_id && [0, 19].includes(d.type ?? 0) && this.typed.has(d.channel_id)) return this.typed.take(d);
          if (d.author?.bot || d.webhook_id || !(d.content || d.attachments?.length) || !this.watched(d.channel_id)) return;
          return void this.sql.exec('INSERT OR REPLACE INTO messages VALUES (?,?)', pad(d.id), JSON.stringify({ id: d.id, channel: d.channel_id, user: person(d.author), text: d.content ?? '', files: (d.attachments ?? []).map(a => String(a.filename).slice(0, 100)) }));
        case 'MESSAGE_UPDATE': {
          const old = this.message(d.id);
          if (!old || typeof d.content !== 'string' || d.content === old.text || !d.edited_timestamp) return; // link previews arrive as edits too
          this.sql.exec('UPDATE messages SET data=? WHERE id=?', JSON.stringify({ ...old, text: d.content }), pad(d.id));
          return this.add(messageEdited(old, d.content, this.guild, at));
        }
        case 'MESSAGE_DELETE': {
          const old = this.message(d.id);
          if (!old) return;
          this.sql.exec('DELETE FROM messages WHERE id=?', pad(d.id));
          const key = `purged:${old.user.id}:${old.channel}`, entry = messageDeleted(old, at);
          // A moderator's delete is one audit entry; join it to the message, whichever comes first.
          const audit = this.rows("SELECT id, data FROM queue WHERE key=? AND at>? ORDER BY id LIMIT 1", key, now() - WAIT * 2)[0], by = audit && JSON.parse(audit.data).title === 'Deleted someone’s message' && JSON.parse(audit.data);
          if (by) return void this.sql.exec('UPDATE queue SET key=NULL, data=? WHERE id=?', JSON.stringify({ ...entry, by: by.by, reason: by.reason }), audit.id);
          return void this.sql.exec('INSERT INTO queue (key, at, data) VALUES (?,?,?)', key, now(), JSON.stringify(entry));
        }
        case 'MESSAGE_DELETE_BULK': {
          if (!this.watched(d.channel_id)) return;
          const known = d.ids.map(id => this.message(id)).filter(Boolean).sort((a, b) => (pad(a.id) < pad(b.id) ? -1 : 1));
          for (const m of known) this.sql.exec('DELETE FROM messages WHERE id=?', pad(m.id));
          if (!known.length) return; // only join messages and bot posts, which the DevLounge bot tidies up by itself
          return this.add(messagesPurged(d.channel_id, d.ids.length, known, at), `bulk:${d.channel_id}`);
        }
        case 'CHANNEL_CREATE': case 'CHANNEL_UPDATE': case 'THREAD_UPDATE':
          if (d.id === this.channel) this.checkPrivate(d, at);
          return this.place(d);
        case 'GUILD_ROLE_UPDATE':
          if (d.role.id === this.guild) this.set('everyone', String(d.role.permissions));
          return;
        case 'CHANNEL_DELETE': case 'THREAD_DELETE': return void this.sql.exec('DELETE FROM places WHERE id=?', d.id);
        case 'THREAD_CREATE': {
          this.place(d);
          if (!d.newly_created || !this.watched(d.id)) return;
          const parent = this.rows('SELECT type FROM places WHERE id=?', d.parent_id)[0], entry = threadMade({ ...d, forum: FORUMS.has(Number(parent?.type)) }, at);
          return this.add({ ...entry, user: this.user(d.owner_id) ?? undefined });
        }
        case 'GUILD_AUDIT_LOG_ENTRY_CREATE': return this.audit(d, at, me);
      }
    }

    audit(d, at, me) {
      const found = fromAudit(d, id => this.user(id), at, me);
      if (!found) return;
      const [key, entry] = found, channel = d.options?.channel_id;
      if (channel && !this.watched(channel)) return;
      if (d.action_type === 72) {
        const seen = this.rows('SELECT id, data FROM queue WHERE key=? AND at>? ORDER BY id DESC LIMIT 1', key, now() - WAIT * 2)[0];
        if (seen) return void this.sql.exec('UPDATE queue SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(seen.data), by: entry.by, reason: entry.reason }), seen.id);
      }
      if (d.action_type === 73 && !this.rows('SELECT 1 FROM queue WHERE key=?', key).length) return;
      this.add(entry, key);
    }

    /** The server as it is right now: sent once per sign-in. */
    start(g, at) {
      for (const c of [...(g.channels ?? []), ...(g.threads ?? [])]) this.place(c);
      this.set('everyone', String((g.roles ?? []).find(r => r.id === g.id)?.permissions ?? 0));
      const log = (g.channels ?? []).find(c => c.id === this.channel);
      if (log) this.checkPrivate(log, at);
      this.sql.exec('DELETE FROM voice');
      for (const v of g.voice_states ?? []) if (v.channel_id) this.sql.exec('INSERT OR REPLACE INTO voice VALUES (?,?)', v.user_id, v.channel_id);
      if (this.intents() & INTENTS.members) { this.set('gen', (this.get('gen') ?? 0) + 1); this.askMembers = true; }
      const me = this.get('me'), mine = (g.members ?? []).find(m => m.user?.id === me);
      if (mine) {
        const can = (g.roles ?? []).filter(r => r.id === g.id || mine.roles.includes(r.id)).reduce((n, r) => n | BigInt(r.permissions), 0n);
        const blind = !(can & (8n | 128n)); // Administrator or View Audit Log
        if (blind && !this.get('blind')) this.add({ title: 'The DevLounge bot can’t see who does things', tone: 'warn', text: 'Give the DevLounge bot’s role the **View Audit Log** permission. Without it, bans, kicks, channel and role changes aren’t logged.', at });
        this.set('blind', blind || null);
      }
      if (!this.get('hello')) { this.set('hello', at); this.add({ title: 'The server log is on', tone: 'good', text: 'Everything that happens from now on shows up here.', at }); }
      const less = this.get('less') ?? 0;
      if (!less) this.set('toldLess', null);
      if (less && this.get('toldLess') !== less) { this.set('toldLess', less); this.add({ title: 'Some things can’t be logged', tone: 'warn', text: `Turn on **${less > 1 ? 'Server Members Intent** and **' : ''}Message Content Intent** for the DevLounge bot in the Discord Developer Portal. Without it, ${less > 1 ? 'joins, leaves and ' : ''}deleted and edited messages are missing.`, at }); }
    }
    /** The log repeats deleted messages, so it stays silent while everyone can read the channel. */
    checkPrivate(c, at) {
      const rule = (c.permission_overwrites ?? []).find(o => o.id === this.guild), VIEW = 1024n;
      const base = BigInt(this.get('everyone') ?? 0) , open = rule && BigInt(rule.deny) & VIEW ? false : !!((rule && BigInt(rule.allow) & VIEW) || base & (VIEW | 8n));
      const was = this.get('public');
      this.set('public', open || null);
      if (open && !was) this.sql.exec('INSERT INTO queue (key, at, data) VALUES (?,?,?)', 'public', now(), JSON.stringify({ title: 'Make this channel private first', tone: 'warn', text: 'Everyone in the server can read this channel, and the log shows deleted messages. Turn off **View Channel** for @everyone. The log starts by itself after that.', at }));
    }
    /** Everyone in the server. Whoever came or went while nobody was watching is logged now. */
    chunk(d, at) {
      const gen = this.get('gen') ?? 0, known = this.get('members');
      for (const m of d.members ?? []) {
        const before = this.member(m.user.id);
        if (known && !before) this.add(joined(m, m.joined_at ? Math.floor(Date.parse(m.joined_at) / 1000) : at));
        else if (known) for (const [key, entry] of memberChanges(before, m, at)) this.add(entry, key);
        this.saveMember(m, gen);
      }
      if (d.chunk_index !== d.chunk_count - 1) return;
      if (known) for (const r of this.rows('SELECT id, data FROM members WHERE gen<? LIMIT 200', gen)) { const b = JSON.parse(r.data); this.add(left({ id: r.id, username: b.tag, global_name: b.name, avatar: b.avatar }, b, at)); }
      this.sql.exec('DELETE FROM members WHERE gen<?', gen);
      this.set('members', true);
      this.goal.changed();
    }

    // --- Posting -------------------------------------------------------------------------------------------------
    async post() {
      if (this.flushing || now() < (this.get('holdUntil') ?? 0)) return;
      this.flushing = true;
      try {
        const rows = this.rows("SELECT id, data FROM queue WHERE at<=? AND (? OR key='public') ORDER BY id LIMIT 60", now() - WAIT + 100, this.get('public') ? 0 : 1)
          .map(r => ({ id: r.id, entry: JSON.parse(r.data) }));
        const empty = rows.filter(r => !r.entry.title);
        for (const r of empty) this.sql.exec('DELETE FROM queue WHERE id=?', r.id);
        for (const { cards, ids } of pack(rows.filter(r => r.entry.title)).slice(0, TOGETHER)) {
          try { await this.discord.send(this.channel, { embeds: cards, allowed_mentions: { parse: [] } }); } catch (e) {
            console.error('log post failed', e.message);
            // A card Discord won't take must not block the ones behind it. Anything else is tried again later.
            if (e.status !== 400) { this.set('holdUntil', now() + (e.status === 403 || e.status === 404 ? 300_000 : 20_000)); return; }
          }
          for (const id of ids) this.sql.exec('DELETE FROM queue WHERE id=?', id);
        }
      } finally { this.flushing = false; }
    }
    /** Once an hour: forgets old messages, and drops the oldest cards if the channel has been unreachable for long. */
    tidy() {
      if (now() < (this.get('tidyAt') ?? 0)) return;
      this.set('tidyAt', now() + 3600_000);
      this.sql.exec('DELETE FROM messages WHERE id<?', idAt(now() - KEEP * 1000));
      // Someone may have turned the missing permission on by now.
      if (this.get('less') && now() - (this.get('lessAt') ?? 0) > ASK_AGAIN) { this.set('less', null); this.drop('asking again', { fresh: true }); }
      this.sql.exec('DELETE FROM queue WHERE id<=(SELECT MAX(id) FROM queue)-?', QUEUE);
    }
  };
}
