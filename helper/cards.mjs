/** Replaces the bot's /rank and /leaderboard text with a picture. If anything fails, people get the text. */
import { createHash } from 'node:crypto';
import { boardPage, boardText, ownPlace, pageButtons, readMark, standing } from '../src/levels.mjs';

const BLUE = 0x0a9bff, KEEP = 12;
export const picture = (file, alt, text) => ({
  embeds: [{ color: BLUE, ...(text && { description: text }), image: { url: 'attachment://card.gif' } }],
  files: [{ attachment: file, name: 'card.gif', description: alt.slice(0, 1000) }],
  allowedMentions: { parse: [] },
});

/** `person(id)` gives { name, avatar }: a name that can be drawn, and the picture itself. */
export function createCards({ db, actions, art, person }) {
  const latest = new Map(); // message -> what it is waiting for. Discord reports a reply more than once, and people press quickly
  const drawn = new Map();  // recent leaderboard pages, so going back is instant

  async function drawBoard(board, people) {
    const key = createHash('sha256').update(JSON.stringify([board.page, board.pages, people.map(p => [p.name, p.level, p.place])]));
    for (const p of people) key.update(p.avatar);
    const id = key.digest('hex');
    const file = drawn.get(id) ?? await art.drawLeaderboard({ ...board, people });
    drawn.delete(id); drawn.set(id, file);
    if (drawn.size > KEEP) drawn.delete(drawn.keys().next().value);
    return file;
  }

  async function rank({ id }) {
    const s = await standing(db, id);
    if (!s) return null;
    const who = await person(id);
    return picture(await art.drawRank({ ...who, ...s }), `${who.name}: level ${s.level}, number ${s.place}, ${s.into} of ${s.needed} XP`);
  }

  async function leaderboard({ id: owner, page }) {
    const board = await boardPage(db, page);
    if (!board.people.length) return null;
    try {
      const people = await Promise.all(board.people.map(async p => ({ ...p, ...await person(p.id) })));
      const file = await drawBoard(board, people);
      return { ...picture(file, people.map(p => `${p.place}. ${p.name}, level ${p.level}`).join('\n'), await ownPlace(db, owner, people)), components: pageButtons(owner, board.page, board.pages) };
    } catch (e) {
      console.error('leaderboard picture', e.message);
      const { allowed_mentions: _, ...text } = await boardText(db, owner, board);
      return { ...text, allowedMentions: { parse: [] } };
    }
  }

  return {
    async onReply({ messageId, channelId, message }) {
      const found = readMark(message);
      if (!found) return;
      const key = `${found.kind}:${found.page}`;
      if (latest.get(messageId) === key) return;
      latest.set(messageId, key);
      try {
        const reply = await (found.kind === 'rank' ? rank(found) : leaderboard(found));
        if (reply && latest.get(messageId) === key) await actions.edit(channelId, messageId, reply);
      } finally {
        if (latest.get(messageId) === key) latest.delete(messageId);
      }
    },
  };
}
