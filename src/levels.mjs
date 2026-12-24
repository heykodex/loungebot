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
export const topTen = async db =>
  (await db.all('SELECT discord_id, xp FROM member_levels WHERE left_at IS NULL ORDER BY xp DESC, discord_id LIMIT 10')).map(r => ({ id: r.discord_id, level: levelOf(r.xp) }));

/** The helper finds replies to draw by the link on their title. Only the bot's own messages count. */
export const mark = (config, kind, id) => `${config.siteUrl}/#${kind}-${id}`;
export function readMark(url) {
  const [, kind, id] = /\/#(rank|leaderboard)-(\d+)$/.exec(url ?? '') ?? [];
  return kind ? { kind, id } : null;
}

export async function rankCommand(ctx, interaction, userId) {
  const self = interaction.member.user.id, id = userId ?? self;
  if (interaction.data.resolved?.users?.[id]?.bot) throw new UserError('Bots don’t have levels.');
  const s = await standing(ctx.db, id);
  if (!s) return simple('Rank', id === self ? 'You don’t have a level yet. Start chatting!' : `<@${id}> doesn’t have a level yet.`);
  const full = Math.floor((s.into / s.needed) * 12);
  return simple(`Level ${s.level}`, `<@${id}> is **#${n(s.place)}** in DevLounge.\n\n${'▰'.repeat(full)}${'▱'.repeat(12 - full)}\n${n(s.into)} / ${n(s.needed)} XP to level ${s.level + 1}`, COLORS.info, { url: mark(ctx.config, 'rank', id) });
}

/** A line about the person who asked, for when they aren't in the top ten. */
export const ownPlace = s => `**${n(s.place)}.** <@${s.id}> · Level ${s.level}`;

export async function leaderboardCommand(ctx, interaction) {
  const top = await topTen(ctx.db), self = interaction.member.user.id;
  if (!top.length) return simple('Leaderboard', 'Nobody has a level yet. Start chatting!');
  const lines = top.map((p, i) => `${['🥇', '🥈', '🥉'][i] ?? `**${i + 1}.**`} <@${p.id}> · Level ${p.level}`);
  const mine = top.some(p => p.id === self) ? null : await standing(ctx.db, self);
  if (mine) lines.push('', ownPlace(mine));
  return simple('🏆 Leaderboard', lines.join('\n'), COLORS.info, { url: mark(ctx.config, 'leaderboard', self) });
}
