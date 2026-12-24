/** Levels: the maths, and /rank and /leaderboard. The helper (helper/) gives out XP and turns these replies into pictures. */
import { UserError } from './util.mjs';
import { COLORS, simple } from './embeds.mjs';

/** XP needed to go from this level to the next: about an hour of chatting to level 5, four hours to level 10. */
export const xpForNext = level => 5 * level ** 2 + 50 * level + 100;

export function progress(xp) {
  let level = 0, left = Number(xp);
  while (left >= xpForNext(level)) left -= xpForNext(level++);
  return { level, into: left, needed: xpForNext(level) };
}
export const levelOf = xp => progress(xp).level;

const n = value => Number(value).toLocaleString('en-US');

/** Someone's level and place, or null. */
export async function standing(db, id) {
  const row = await db.one('SELECT xp FROM member_levels WHERE discord_id=? AND left_at IS NULL', [id]);
  if (!row) return null;
  const above = await db.one('SELECT COUNT(*) AS n FROM member_levels WHERE left_at IS NULL AND (xp>?1 OR (xp=?1 AND discord_id<?2))', [row.xp, id]);
  return { id, ...progress(row.xp), place: Number(above.n) + 1 };
}

const PAGE = 10;
/** One page of the leaderboard, best first. A page that doesn't exist becomes the nearest one that does. */
export async function boardPage(db, wanted) {
  const total = Number((await db.one('SELECT COUNT(*) AS n FROM member_levels WHERE left_at IS NULL')).n);
  const pages = Math.max(1, Math.ceil(total / PAGE)), page = Math.min(Math.max(1, wanted), pages);
  const rows = await db.all('SELECT discord_id, xp FROM member_levels WHERE left_at IS NULL ORDER BY xp DESC, discord_id LIMIT ? OFFSET ?', [PAGE, (page - 1) * PAGE]);
  return { page, pages, people: rows.map((r, i) => ({ id: r.discord_id, level: levelOf(r.xp), place: (page - 1) * PAGE + i + 1 })) };
}

/**
 * How the helper finds replies to draw: the link on a text reply's title, or the middle button while a page loads.
 * It only looks at the bot's own messages.
 */
const mark = (config, kind, id, page = 1) => `${config.siteUrl}/#${kind}-${id}-${page}`;
export function readMark(message) {
  const loading = (message.components ?? []).flatMap(row => row.components ?? []).map(b => b.customId ?? b.custom_id).find(id => id?.startsWith('lbgo:'));
  const [, kind, id, page] = (loading ? /^(lbgo):(\d+):(\d+)$/.exec(loading) : /\/#(rank|leaderboard)-(\d+)-(\d+)$/.exec(message.embeds?.[0]?.url ?? '')) ?? [];
  return kind ? { kind: kind === 'rank' ? 'rank' : 'leaderboard', id, page: Number(page) } : null;
}

export async function rankCommand(ctx, interaction, userId) {
  const self = interaction.member.user.id, id = userId ?? self;
  if (interaction.data.resolved?.users?.[id]?.bot) throw new UserError('Bots don’t have levels.');
  const s = await standing(ctx.db, id);
  if (!s) return simple('Rank', id === self ? 'You don’t have a level yet. Start chatting!' : `<@${id}> doesn’t have a level yet.`);
  const full = Math.floor((s.into / s.needed) * 12);
  return simple(`Level ${s.level}`, `<@${id}> is **#${n(s.place)}** in DevLounge.\n\n${'▰'.repeat(full)}${'▱'.repeat(12 - full)}\n${n(s.into)} / ${n(s.needed)} XP to level ${s.level + 1}`, COLORS.info, { url: mark(ctx.config, 'rank', id) });
}

/** The buttons under the leaderboard. Only `owner`, who asked for it, can use them. */
export function pageButtons(owner, page, pages, loading = false) {
  if (pages < 2) return [];
  const turn = (emoji, to, disabled) => ({ type: 2, style: 2, emoji: { name: emoji }, custom_id: `lb:${owner}:${to}`, disabled });
  return [{ type: 1, components: [
    turn('◀️', page - 1, page <= 1),
    { type: 2, style: 2, label: loading ? `Loading page ${page}...` : `Page ${page} of ${pages}`, custom_id: loading ? `lbgo:${owner}:${page}` : 'lbpage', disabled: true },
    turn('▶️', page + 1, page >= pages),
  ] }];
}

/** The asker's own place, if it isn't on this page. */
export async function ownPlace(db, owner, people) {
  const s = people.some(p => p.id === owner) ? null : await standing(db, owner);
  return s && `**${n(s.place)}.** <@${owner}> · Level ${s.level}`;
}

/** The leaderboard as text: shown first, and whenever a picture can't be made. */
export async function boardText(db, owner, { page, pages, people }) {
  const lines = people.map(p => `${['🥇', '🥈', '🥉'][p.place - 1] ?? `**${n(p.place)}.**`} <@${p.id}> · Level ${p.level}`);
  const mine = await ownPlace(db, owner, people);
  if (mine) lines.push('', mine);
  return { ...simple('🏆 Leaderboard', lines.join('\n'), COLORS.info), components: pageButtons(owner, page, pages), attachments: [] };
}

async function markedBoard(ctx, owner, board) {
  const reply = await boardText(ctx.db, owner, board);
  reply.embeds[0].url = mark(ctx.config, 'leaderboard', owner, board.page);
  return reply;
}

export async function leaderboardCommand(ctx, interaction) {
  const board = await boardPage(ctx.db, 1);
  if (!board.people.length) return simple('Leaderboard', 'Nobody has a level yet. Start chatting!');
  return markedBoard(ctx, interaction.member.user.id, board);
}

/** Someone else's leaderboard: the press is answered privately and the message stays as it is. */
export const notTheirs = interaction => /^lb:(\d+):/.exec(interaction.data.custom_id)?.[1] !== interaction.member.user.id;

export async function turnPage(ctx, interaction, owner, wanted) {
  const board = await boardPage(ctx.db, wanted), { message } = interaction;
  // Keep the picture up while the helper draws the next one. If the last press is still waiting, the helper may be off: use text.
  if (message?.embeds?.[0]?.image && !readMark(message)) return { components: pageButtons(owner, board.page, Math.max(2, board.pages), true) };
  return markedBoard(ctx, owner, board);
}
