/**
 * Runs every minute: gives XP, welcomes people and notices raids.
 * It doesn't use the server log's live connection (log-connection.mjs), so either works without the other. It reads what
 * is new since the last run, and only looks at who wrote, where and when. It never asks for message content or stores any.
 *
 * Everything counts requests: the free plan stops a run after 50. Whatever doesn't fit waits for the next minute.
 */
import { refreshPanels } from './refresh.mjs';
import { giveLevelRoles, checkWhoLeft, congratulate, giveXp } from './level-watch.mjs';
import { createRaidWatch } from './raid-watch.mjs';

const EPOCH = 1420070400000n;
export const idAt = ms => String((BigInt(Math.floor(ms)) - EPOCH) << 22n);
export const timeOf = id => Number((BigInt(id) >> 22n) + EPOCH); // milliseconds
const newer = (a, b) => BigInt(a) > BigInt(b);

const PAGE = 100, TOGETHER = 5;
const ENOUGH = 500;                  // messages a run: reading more could use up the free plan's processor time
const CATCH_UP = 3600_000;           // after a longer break, older messages don't count any more
const RUN_FOR = 40, BUSY_FOR = 240;  // seconds: when to stop starting work, and when a run that died is forgotten
const NEW_HERE = 7 * 86400, SERVER_CHECK = 600, WARN_AGAIN = 86400;
const BOOSTS = new Map([[8, 0], [9, 1], [10, 2], [11, 3]]); // someone boosted, and the server level that reached
const nameOf = user => user.global_name || user.username;
const JOINED = 7, CHAT = new Set([0, 19]);   // message types: someone joined; a message or a reply
const READABLE = new Set([0, 2, 5, 10, 11, 12, 13]); // channel types with messages of their own: a forum only has threads
const WELCOMES = 5, WELCOME_QUEUE = 25, WELCOME_AGAIN = 600, UPS = 100;
const STAR = '✨', STARS = 10, STAR_QUEUE = 100;

/** Does `work` for each item, a few at a time, for as long as there is room. Returns the items that are left. */
export async function each(items, cost, room, work) {
  let next = 0;
  while (next < items.length) {
    const n = Math.min(TOGETHER, items.length - next, Math.floor(room() / cost));
    if (n < 1) break;
    await Promise.all(items.slice(next, next + n).map(work));
    next += n;
  }
  return items.slice(next);
}

export async function watch(ctx, { settings, problems }) {
  if (!settings.on) return;
  const { db, discord, config } = ctx, now = ctx.now(), started = ctx.clock();
  const row = await db.one('UPDATE watch_state SET busy_until=? WHERE id=1 AND busy_until<=? RETURNING data', [now + BUSY_FOR, now]);
  if (!row) return; // the last run is still going
  const before = JSON.parse(row.data);
  const state = { behind: {}, recent: {}, welcomes: [], welcomed: {}, warned: {}, raids: {}, read: [], ups: [], stars: [], panels: {}, ...before };
  let saved = false;
  // Two requests are always kept: one to save at the end, and one for a warning.
  const room = () => (ctx.clock() - started > RUN_FOR ? 0 : settings.requestLimit - 2 - ctx.requests());
  /** Tells staff about a problem, once a day. */
  const warn = async (key, text) => {
    if (now - (state.warned[key] ?? -Infinity) < WARN_AGAIN) return;
    state.warned[key] = now;
    await ctx.staffLog(`⚠️ ${text}`);
  };
  const raids = settings.alertChannel && createRaidWatch({ ctx, settings, state: state.raids, room, warn });

  try {
    if (problems.length) await warn('settings', `Some of the DevLounge bot’s settings need fixing:\n- ${problems.join('\n- ')}`);
    await lookAtServer();
    const news = await readNews();
    if (news) {
      const held = raids ? await raids.look(news).catch(e => (console.error('raid', e.stack ?? e.message), new Set())) : new Set();
      state.welcomes = state.welcomes.filter(p => !held.has(p.id));
      queueWelcomes(news.joins.filter(j => !held.has(j.id)));
      state.stars = [...state.stars, ...news.showcase].slice(-STAR_QUEUE);
      const greet = state.welcomes.splice(0, Math.min(WELCOMES, Math.max(0, Math.floor(room() / 2))));
      // Saved together with where it stopped reading, so nothing counts twice and nobody is welcomed twice.
      const xp = settings.levels ? await giveXp(db, { ...news, noXp: settings.noXpChannels, levelRoles: settings.levelRoles }) : { save: [], ups: [] };
      const higher = new Set(xp.ups.map(u => u.id)); // only the newest level of someone still waiting
      state.ups = [...state.ups.filter(u => !higher.has(u.id)), ...xp.ups].slice(-UPS);
      await db.batch([...xp.save, ['UPDATE watch_state SET data=? WHERE id=1', [JSON.stringify(state)]]]);
      saved = true;
      await Promise.all(greet.map(welcome));
      await each(news.boosts, 1, room, thank);
    }
    saved = true;
    if (settings.deleteJoins) await deleteJoins();
    if (raids) await raids.act();
    await star();
    if (settings.levels) {
      await giveLevelRoles({ ctx, settings, names: state.server?.roles ?? {}, room, each, warn });
      state.ups = await each(state.ups, 2, room, u => congratulate(ctx, u, u.level));
      await checkWhoLeft({ ctx, room });
    }
    await refreshPanels({ ctx, state: state.panels, room }).catch(e => console.error('panels', e.stack ?? e.message));
  } finally {
    // If it broke before anything was saved, the next run starts from the same place again.
    const data = saved ? state : { ...before, server: state.server, warned: state.warned };
    await db.exec('UPDATE watch_state SET data=?, busy_until=0 WHERE id=1', [JSON.stringify(data)]);
  }

  /** Which channel Discord posts "someone joined" in, and what the level roles are called. Changes rarely. */
  async function lookAtServer() {
    // Without a channel to look in, it checks every minute, so turning the setting on works right away.
    const needsJoins = settings.welcomeChannel || settings.alertChannel;
    if (state.server && now - state.server.at < (needsJoins && !state.server.joins ? 45 : SERVER_CHECK)) return;
    const g = await discord.getGuild(config.guildId), wanted = new Set(settings.levelRoles.map(r => r.role));
    const quiet = !!((g.system_channel_flags ?? 0) & 1);
    state.server = { at: now, joins: quiet ? null : g.system_channel_id ?? null, roles: Object.fromEntries((g.roles ?? []).filter(r => wanted.has(r.id)).map(r => [r.id, r.name])) };
    if (!state.server.joins && needsJoins) await warn('joins', 'The DevLounge bot can’t see who joins, so it can’t welcome people or notice raids. In Server Settings → Engagement, choose a **System Messages Channel** (a staff-only one is fine) and turn on the message for when someone joins.');
  }

  /** Everything new since the last run, or null the first time. */
  async function readNews() {
    const until = idAt(now * 1000 - 2000); // a moment ago, so messages that are still arriving aren't skipped
    if (!state.since) { state.since = until; return null; }
    const floor = idAt(now * 1000 - CATCH_UP), since = newer(floor, state.since) ? floor : state.since;
    const [channels, active] = await Promise.all([discord.getChannels(config.guildId), discord.getActiveThreads(config.guildId)]);
    const places = [...channels, ...active.threads], parents = new Map(places.map(c => [c.id, c.parent_id]));
    const from = id => { const at = state.behind[id]; return at && newer(at, since) ? at : at ? floor : since; };
    const joinsIn = state.server?.joins;
    if (joinsIn && !parents.has(joinsIn)) await warn('see', `The DevLounge bot can’t see <#${joinsIn}>, where Discord says who joined. Give it **View Channel** and **Read Message History** there.`);
    const wanted = id => id === joinsIn || id === settings.showcaseChannel || settings.levels || settings.alertChannel;
    const behind = {}, messages = [], joins = [], showcase = [], boosts = new Map();
    const busy = places.filter(c => READABLE.has(c.type) && wanted(c.id) && c.last_message_id && newer(c.last_message_id, from(c.id)))
      // Joins first, then whatever has waited longest.
      .sort((a, b) => (b.id === joinsIn) - (a.id === joinsIn) || (newer(from(a.id), from(b.id)) ? 1 : newer(from(b.id), from(a.id)) ? -1 : 0));
    let seen = 0;
    const spare = settings.requestLimit > 100 ? 40 : 16; // for everything that comes after reading

    async function read(c) {
      let at = from(c.id);
      for (;;) {
        let page;
        try { page = await discord.getMessages(c.id, at, PAGE); } catch (e) {
          if (e.status === 429 || e.status >= 500 || !e.status) behind[c.id] = at; // Discord had a problem: try again next time
          return;
        }
        seen += page.length;
        for (const m of page.toReversed()) { // oldest first
          if (newer(m.id, until)) continue;
          if (m.type === JOINED && c.id === joinsIn && settings.deleteJoins) state.read.push([c.id, m.id]);
          if (m.author?.bot || m.webhook_id || !m.author) continue;
          if (c.id === settings.showcaseChannel && CHAT.has(m.type)) showcase.push(m.id);
          if (m.type === JOINED && c.id === joinsIn) joins.push({ id: m.author.id, at: timeOf(m.id) / 1000, avatar: m.author.avatar, name: nameOf(m.author) });
          else if (BOOSTS.has(m.type) && c.id === joinsIn && settings.boostChannel) {
            const b = boosts.get(m.author.id) ?? { id: m.author.id, avatar: m.author.avatar, name: nameOf(m.author), times: 0, level: 0 };
            boosts.set(b.id, { ...b, times: b.times + 1, level: Math.max(b.level, BOOSTS.get(m.type)) }); // several at once: one message
          } else if (CHAT.has(m.type)) messages.push({ id: m.id, user: m.author.id, avatar: m.author.avatar, at: timeOf(m.id) / 1000, channel: c.id, places: [c.id, parents.get(c.id), parents.get(parents.get(c.id))] });
        }
        const last = page.reduce((max, m) => (newer(m.id, max) ? m.id : max), at);
        if (page.length < PAGE || !newer(until, last)) return;
        at = last;
        if (room() <= spare || seen >= ENOUGH) { behind[c.id] = at; return; }
      }
    }
    for (const c of await each(busy, 1, () => (seen < ENOUGH ? room() - spare : 0), read)) behind[c.id] = from(c.id);
    state.since = until;
    state.behind = behind;
    joins.sort((a, b) => a.at - b.at);
    messages.sort((a, b) => a.at - b.at);
    // Remembered for a week, to know who is new when someone spams.
    for (const j of joins) state.recent[j.id] = Math.floor(j.at);
    state.recent = Object.fromEntries(Object.entries(state.recent).filter(([, at]) => now - at < NEW_HERE).sort((a, b) => b[1] - a[1]).slice(0, 1000));
    return { joins, messages, showcase, boosts: [...boosts.values()], recent: state.recent };
  }

  /** Reacts to new posts in the showcase, one at a time because Discord limits reactions. The rest waits for the next run. */
  async function star() {
    if (!settings.showcaseChannel) { state.stars = []; return; }
    for (let i = 0; i < STARS && state.stars.length && room() >= 1; i++) {
      try { await discord.react(settings.showcaseChannel, state.stars[0], STAR); } catch (e) {
        if (e.status === 429 || e.status >= 500 || !e.status) return; // Discord had a problem: try again next time
        if (e.code === 50013 || e.code === 50001) {
          state.stars = [];
          await warn('showcase', `The DevLounge bot can’t react in <#${settings.showcaseChannel}>. It needs **View Channel**, **Read Message History** and **Add Reactions** there.`);
          return;
        }
      }
      state.stars.shift(); // done, or it can't be: the post was deleted, or its author blocked the bot
    }
  }

  /** Removes Discord's own "someone joined" messages once they are read. What can't be removed now is tried again. */
  async function deleteJoins() {
    const old = idAt((now - 13 * 86400) * 1000); // Discord doesn't delete older ones in bulk
    state.read = state.read.filter(([, id]) => newer(id, old)).slice(-500);
    if (!state.read.length || room() < 1) return;
    const channel = state.read[0][0], ids = [...new Set(state.read.filter(([c]) => c === channel).map(([, id]) => id))].slice(0, 100);
    try { await discord.deleteMessages(channel, ids); } catch (e) {
      if (e.status !== 404) {
        console.error('join messages', e.message);
        if (e.status === 403) await warn('delete joins', `The DevLounge bot can’t delete the join messages in <#${channel}>. It needs **Manage Messages** there.`);
        return;
      }
    }
    const done = new Set(ids);
    state.read = state.read.filter(([, id]) => !done.has(id));
  }

  function queueWelcomes(joins) {
    if (!settings.welcomeChannel) { state.welcomes = []; return; }
    state.welcomed = Object.fromEntries(Object.entries(state.welcomed).filter(([, at]) => now - at < WELCOME_AGAIN));
    for (const j of joins) {
      if (state.welcomed[j.id] || state.welcomes.length >= WELCOME_QUEUE) continue; // rejoining isn't a way to spam, and a flood isn't welcomed
      state.welcomed[j.id] = now;
      state.welcomes.push({ id: j.id, avatar: j.avatar, name: j.name });
    }
  }
  function welcome(p) {
    return post('welcome', 'nobody is welcomed', settings.welcomeChannel, p, settings.welcomeImage,
      `Welcome <@${p.id}> to DevLounge. Please head over to <#${settings.startChannel}> to get started!`);
  }

  function thank(p) {
    return post('boost', 'nobody is thanked for boosting', settings.boostChannel, p, settings.boostImage,
      `<@${p.id}> just boosted DevLounge${p.times > 1 ? ` **${p.times} times**` : ''}! Thank you so much for the support 💙${p.level ? `\n\nDevLounge is now a **Level ${p.level}** server!` : ''}`);
  }

  /** A message about someone, with their name and picture on top. Nobody is pinged. */
  async function post(key, otherwise, channel, p, image, description) {
    try {
      await discord.send(channel, {
        embeds: [{ ...(p.name && { author: { name: p.name.slice(0, 256), icon_url: avatarUrl(p) } }), description, color: 0x0a9bff, ...(image && { image: { url: image } }) }],
        allowed_mentions: { parse: [] },
      });
    } catch (e) {
      console.error(key, e.message);
      if (e.status === 403 || e.status === 404) await warn(key, `The DevLounge bot can’t post in <#${channel}>, so ${otherwise}. It needs **View Channel**, **Send Messages** and **Embed Links** there.`);
    }
  }
}

/** Someone's picture, or Discord's own coloured one. */
export const avatarUrl = ({ id, avatar }) => (avatar
  ? `https://cdn.discordapp.com/avatars/${id}/${avatar}.${avatar.startsWith('a_') ? 'gif' : 'png'}?size=256`
  : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`);
