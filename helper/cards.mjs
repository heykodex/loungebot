/** Replaces the bot's /rank and /leaderboard text with a picture. If anything fails, the text simply stays. */
import { ownPlace, readMark, standing, topTen } from '../src/levels.mjs';

const BLUE = 0x0a9bff;
export const picture = (file, alt, text) => ({
  embeds: [{ color: BLUE, ...(text && { description: text }), image: { url: 'attachment://card.gif' } }],
  files: [{ attachment: file, name: 'card.gif', description: alt.slice(0, 1000) }],
  allowedMentions: { parse: [] },
});

/** `person(id)` gives { name, avatar }: a name that can be drawn, and the picture itself. */
export function createCards({ db, actions, art, person }) {
  const done = new Set(); // Discord reports the same reply more than once
  return {
    async onReply({ messageId, channelId, url }) {
      const found = readMark(url);
      if (!found || done.has(messageId)) return;
      done.add(messageId);
      if (done.size > 500) done.delete(done.values().next().value);
      if (found.kind === 'rank') {
        const s = await standing(db, found.id);
        if (!s) return;
        const who = await person(s.id);
        const file = await art.drawRank({ ...who, ...s });
        return actions.edit(channelId, messageId, picture(file, `${who.name}: level ${s.level}, number ${s.place}, ${s.into} of ${s.needed} XP`));
      }
      const top = await topTen(db);
      if (!top.length) return;
      const people = await Promise.all(top.map(async p => ({ ...p, ...await person(p.id) })));
      const mine = top.some(p => p.id === found.id) ? null : await standing(db, found.id);
      const file = await art.drawLeaderboard(people);
      return actions.edit(channelId, messageId, picture(file, people.map((p, i) => `${i + 1}. ${p.name}, level ${p.level}`).join('\n'), mine && ownPlace(mine)));
    },
  };
}
