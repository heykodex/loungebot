/** Levels: the maths, and /rank and /leaderboard. The helper (helper/) is what gives out XP. */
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
const place = async (ctx, row) => Number((await ctx.db.one('SELECT COUNT(*) AS n FROM member_levels WHERE left_at IS NULL AND (xp>?1 OR (xp=?1 AND discord_id<?2))', [row.xp, row.discord_id])).n) + 1;

export async function rankCommand(ctx, interaction, userId) {
  const self = interaction.member.user.id, id = userId ?? self;
  if (interaction.data.resolved?.users?.[id]?.bot) throw new UserError('Bots don’t have levels.');
  const row = await ctx.db.one('SELECT * FROM member_levels WHERE discord_id=? AND left_at IS NULL', [id]);
  if (!row) return simple('Rank', id === self ? 'You don’t have a level yet. Start chatting!' : `<@${id}> doesn’t have a level yet.`);
  const { level, into, needed } = progress(row.xp);
  const full = Math.floor((into / needed) * 12);
  return simple(`Level ${level}`, `<@${id}> is **#${n(await place(ctx, row))}** in DevLounge.\n\n${'▰'.repeat(full)}${'▱'.repeat(12 - full)}\n${n(into)} / ${n(needed)} XP to level ${level + 1}`);
}

export async function leaderboardCommand(ctx, interaction) {
  const rows = await ctx.db.all('SELECT * FROM member_levels WHERE left_at IS NULL ORDER BY xp DESC, discord_id LIMIT 10');
  if (!rows.length) return simple('Leaderboard', 'Nobody has a level yet. Start chatting!');
  const lines = rows.map((r, i) => `${['🥇', '🥈', '🥉'][i] ?? `**${i + 1}.**`} <@${r.discord_id}> · Level ${levelOf(r.xp)}`);
  const self = interaction.member.user.id;
  if (!rows.some(r => r.discord_id === self)) {
    const mine = await ctx.db.one('SELECT * FROM member_levels WHERE discord_id=? AND left_at IS NULL', [self]);
    if (mine) lines.push('', `**${n(await place(ctx, mine))}.** <@${self}> · Level ${levelOf(mine.xp)}`);
  }
  return simple('🏆 Leaderboard', lines.join('\n'), COLORS.info);
}
