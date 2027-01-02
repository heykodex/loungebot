/** Minimal Discord REST client with rate-limit handling. */
const API = 'https://discord.com/api/v10';

export class DiscordError extends Error {
  constructor(status, code, message) { super(`Discord ${status}/${code ?? '-'}: ${message}`); this.status = status; this.code = code; }
}

export function createDiscord({ token, fetcher, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  async function call(method, path, { body, file, reason, auth = true } = {}) {
    const headers = { 'user-agent': 'DiscordBot (https://devlounge.cc, 1.0)' };
    if (auth) headers.authorization = `Bot ${token}`;
    if (body !== undefined && !file) headers['content-type'] = 'application/json';
    let content = body === undefined ? undefined : JSON.stringify(body);
    if (file) { const form = new FormData(); form.set('payload_json', content); form.set('files[0]', file.data, file.name); content = form; }
    if (reason) headers['x-audit-log-reason'] = encodeURIComponent(reason).slice(0, 500);
    for (let attempt = 0; ; attempt++) {
      const res = await fetcher(API + path, { method, headers, body: content });
      if (res.status === 204) return null;
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      const wait = Number(data.retry_after ?? res.headers.get('retry-after') ?? 1);
      const retriable = res.status === 429 || (res.status >= 500 && method !== 'POST');
      if (retriable && attempt < 2 && wait <= 8) { await sleep(wait * 1000 + 100); continue; }
      throw new DiscordError(res.status, data.code, data.message ?? res.statusText);
    }
  }
  const orNull = codes => error => { if (codes.includes(error.code)) return null; throw error; };
  return {
    getMember: (guild, user) => call('GET', `/guilds/${guild}/members/${user}`).catch(orNull([10007, 10013])),
    getUser: user => call('GET', `/users/${user}`).catch(orNull([10013])),
    getInvite: code => call('GET', `/invites/${encodeURIComponent(code)}`).catch(orNull([10006])),
    getGuild: guild => call('GET', `/guilds/${guild}`),
    timeout: (guild, user, until, reason) => call('PATCH', `/guilds/${guild}/members/${user}`, { body: { communication_disabled_until: until == null ? null : new Date(until * 1000).toISOString() }, reason }),
    ban: (guild, user, reason) => call('PUT', `/guilds/${guild}/bans/${user}`, { body: {}, reason }),
    unban: (guild, user, reason) => call('DELETE', `/guilds/${guild}/bans/${user}`, { reason }).catch(orNull([10026])),
    async dm(user, payload) {
      const channel = await call('POST', '/users/@me/channels', { body: { recipient_id: user } });
      return call('POST', `/channels/${channel.id}/messages`, { body: payload });
    },
    /** `file`: { name, data }, to upload with the message. */
    send: (channel, payload, file) => call('POST', `/channels/${channel}/messages`, { body: payload, file }),
    /** Until a time in seconds, or null to open them again. Discord allows up to a day. */
    pauseInvites: (guild, until) => call('PUT', `/guilds/${guild}/incident-actions`, { body: { invites_disabled_until: until == null ? null : new Date(until * 1000).toISOString() } }),
    editMessage: (channel, message, payload, file) => call('PATCH', `/channels/${channel}/messages/${message}`, { body: payload, file }),
    react: (channel, message, emoji) => call('PUT', `/channels/${channel}/messages/${message}/reactions/${encodeURIComponent(emoji)}/@me`),
    getChannels: guild => call('GET', `/guilds/${guild}/channels`),
    getActiveThreads: guild => call('GET', `/guilds/${guild}/threads/active`),
    getMessages: (channel, after, limit) => call('GET', `/channels/${channel}/messages?after=${after}&limit=${limit}`),
    getLatest: (channel, limit) => call('GET', `/channels/${channel}/messages?limit=${limit}`),
    /** Discord's bulk delete needs at least two messages. */
    deleteMessages: (channel, ids) => (ids.length === 1 ? call('DELETE', `/channels/${channel}/messages/${ids[0]}`) : call('POST', `/channels/${channel}/messages/bulk-delete`, { body: { messages: ids } })),
    addRole: (guild, user, role, reason) => call('PUT', `/guilds/${guild}/members/${user}/roles/${role}`, { reason }),
    removeRole: (guild, user, role, reason) => call('DELETE', `/guilds/${guild}/members/${user}/roles/${role}`, { reason }),
    kick: (guild, user, reason) => call('DELETE', `/guilds/${guild}/members/${user}`, { reason }),
    editReply: (appId, interactionToken, payload) => call('PATCH', `/webhooks/${appId}/${interactionToken}/messages/@original`, { body: payload, auth: false }),
  };
}

/** Turns a Discord failure into something a moderator can act on. */
export function explainDiscord(error) {
  if (error.code === 50013) return 'Discord refused: the DevLounge bot lacks permission, or its role sits below that member’s highest role.';
  if (error.code === 10007 || error.code === 10013) return 'That user isn’t in the server.';
  if (error.status === 429) return 'Discord is rate limiting the bot. Try again in a moment.';
  return 'Discord couldn’t complete the action. Try again shortly.';
}
