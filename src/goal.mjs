/**
 * The member goal: one message with a banner that shows how many people are here and how far the goal is.
 *
 * It lives in the log's connection (log-connection.mjs), which already hears every join and leave. A change shows within
 * seconds, and busy moments are put together, so a hundred joins don't become a hundred edits.
 */
import { createDiscord, DiscordError } from './discord.mjs';
import { readBanner, drawGoal } from './goal-card.mjs';
import { LOOK } from './util.mjs';

export const MOST = 99_999; // what fits on the banner
const SOON = 1500, BETWEEN = 10_000, NAME = 'member-goal.gif', BLUE = 0x0a9bff;
const GONE = new Set([10003, 10008]); // the channel or the message was deleted
const n = value => Number(value).toLocaleString('en-US');

/** The next round number after this many members. */
export function goalAfter(count) {
  const step = count < 1000 ? 100 : count < 5000 ? 250 : count < 10_000 ? 500 : 1000;
  return Math.min(MOST, (Math.floor(count / step) + 1) * step);
}
const message = (count, goal) => ({
  embeds: [{
    title: `Road to ${n(goal)} members`, color: BLUE, image: { url: `attachment://${NAME}` },
    description: `Only **${n(goal - count)}** to go! Invite a friend and help us get there.`,
    footer: { text: 'Updates by itself when someone joins or leaves' },
  }],
  attachments: [{ id: 0, filename: NAME, description: `${n(count)} members. The goal is ${n(goal)}.` }], // also takes the old picture away
  allowed_mentions: { parse: [] },
});

export function createGoal(log, { env, fetcher, now, sleep }) {
  const discord = createDiscord({ token: env.DISCORD_BOT_TOKEN, fetcher, sleep });
  const images = /^https:\/\/\S+$/.test(env.PANEL_IMAGES_URL ?? '') ? env.PANEL_IMAGES_URL.replace(/\/$/, '') : null;
  const chat = /^\d{17,20}$/.test(env.GOAL_CHAT_CHANNEL_ID ?? '') ? env.GOAL_CHAT_CHANNEL_ID : null;
  let total = null, banner = null, working = null;

  const read = () => log.get('goal');
  /** Changes only these parts, because someone may have set a new goal in the meantime. */
  const save = part => { const g = read(); if (g) log.set('goal', { ...g, ...part }); };
  /** Everyone in the server, bots too, like Discord counts. Null until the whole list has arrived. */
  const count = () => (log.get('members') && log.seesMembers() ? total ??= Number(log.rows('SELECT COUNT(*) n FROM members')[0].n) : null);

  async function picture(people, goal) {
    if (!banner) {
      const res = images && await fetcher(`${images}/${NAME}`);
      if (!res?.ok) throw new Error(`banner not loaded: ${res ? res.status : 'PANEL_IMAGES_URL is missing'}`);
      banner = readBanner(new Uint8Array(await res.arrayBuffer()));
    }
    return { name: NAME, data: new Blob([drawGoal(banner, people, goal)], { type: 'image/gif' }) };
  }
  const old = (g, people) => g.shown?.count !== people || g.shown.goal !== g.goal || g.shown.look !== LOOK;
  const waiting = g => g && (g.cheer || (count() != null && old(g, count())));

  async function update() {
    const people = count();
    let g = read();
    if (people != null && people >= g.goal) { save({ goal: goalAfter(people), cheer: g.goal }); g = read(); } // saved first, so it's celebrated once
    if (people != null && old(g, people)) {
      await discord.editMessage(g.channel, g.message, message(people, g.goal), await picture(people, g.goal));
      save({ shown: { count: people, goal: g.goal, look: LOOK }, at: now() + BETWEEN });
    }
    if (g.cheer) {
      save({ cheer: null });
      if (chat) await discord.send(chat, { content: `🎉 **We reached ${n(g.cheer)} members!** Thank you all for being here. Next stop: **${n(g.goal)}**.`, allowed_mentions: { parse: [] } }).catch(e => console.error('goal: celebration', e.message));
    }
  }
  /** One at a time. A deleted message is forgotten; anything else is tried again later. */
  function start() {
    working = update().catch(e => {
      console.error('goal', e.stack ?? e.message);
      if (GONE.has(e.code)) log.set('goal', null); else save({ at: now() + (e.status === 403 ? 300_000 : 60_000) });
    }).finally(() => { working = null; return log.plan(); });
    return working;
  }

  return {
    /** Someone came or went. */
    changed() {
      total = null;
      const g = read();
      if (g && (g.at ?? 0) < now() + SOON) save({ at: now() + SOON }); // others may follow right away
    },
    next() { const g = read(); return !working && waiting(g) ? g.at ?? 0 : Infinity; },
    run() { return this.next() > now() ? working : start(); },

    /** /goal: posts the message, or changes the goal on the one that's there. `to` moves it to another channel. */
    async set({ goal, here, to }) {
      const people = count();
      if (people == null) return { error: 'I’m still counting everyone. Try again in a minute. If it keeps saying this, turn on **Server Members Intent** for the bot in the Discord Developer Portal.' };
      if (goal <= people) return { error: `You already have **${n(people)}** members. Pick a higher goal.` };
      await working;
      let old = read();
      if (old && (!to || to === old.channel)) {
        save({ goal, at: 0 });
        await start();
        const after = read();
        if (after?.shown?.goal === goal) return { count: people, goal, channel: old.channel };
        if (after) return { count: people, goal, channel: old.channel, late: true };
        old = null; // it was deleted: post a new one
      }
      const channel = to ?? here;
      try {
        const sent = await discord.send(channel, message(people, goal), await picture(people, goal));
        log.set('goal', { channel, message: sent.id, goal, shown: { count: people, goal, look: LOOK }, at: now() + BETWEEN });
      } catch (e) {
        console.error('goal', e.message);
        return { error: e instanceof DiscordError ? 'I can’t post there. Check that I can **View Channel**, **Send Messages**, **Embed Links** and **Attach Files** in that channel.' : 'I couldn’t load the banner. Try again in a minute.' };
      }
      if (old) await discord.deleteMessages(old.channel, [old.message]).catch(e => console.error('goal: old message', e.message));
      await log.plan();
      return { count: people, goal, channel, posted: true };
    },
  };
}
