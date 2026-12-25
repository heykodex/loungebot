/** Levels: the maths, and /rank and /leaderboard. XP is given out by level-watch.mjs. */
import { UserError } from './util.mjs';
import { COLORS, simple } from './embeds.mjs';
import { avatarUrl } from './watch.mjs';

/** XP needed to go from this level to the next: about an hour of chatting to level 5, four hours to level 10. */
export const xpForNext = level => 5 * level ** 2 + 50 * level + 100;

export function progress(xp) {
  let level = 0, left = Number(xp);
  while (left >= xpForNext(level)) left -= xpForNext(level++);
  return { level, into: left, needed: xpForNext(level) };
}
export const levelOf = xp => progress(xp).level;
/** All the XP it takes to reach a level. */
export const xpFor = level => Array.from({ length: level }, (_, i) => xpForNext(i)).reduce((a, b) => a + b, 0);

/** The address of a ready-made picture from assets/levels, or null. The free Cloudflare plan has no time to draw one. */
const TOP_CARD = 100, LEVEL_UP = new Set([5, 10, 20, 35, 50, 60]); // which ones exist
const card = (config, name) => config.levelCards && `${config.levelCards}/${name}.gif`;
const levelCard = (config, level) => (level <= TOP_CARD ? card(config, `level-${level}`) : null);
export const levelUpCard = (config, level) => (LEVEL_UP.has(level) ? card(config, `up-${level}`) : levelCard(config, level));

const n = value => Number(value).toLocaleString('en-US');

/** Someone's level and place, or null. */
async function standing(db, id) {
  const row = await db.one('SELECT xp FROM member_levels WHERE discord_id=? AND left_at IS NULL', [id]);
  if (!row) return null;
  const above = await db.one('SELECT COUNT(*) AS n FROM member_levels WHERE left_at IS NULL AND (xp>?1 OR (xp=?1 AND discord_id<?2))', [row.xp, id]);
  return { id, ...progress(row.xp), place: Number(above.n) + 1 };
}

const PAGE = 10;
/** One page of the leaderboard, best first. A page that doesn't exist becomes the nearest one that does. */
async function boardPage(db, wanted) {
  const total = Number((await db.one('SELECT COUNT(*) AS n FROM member_levels WHERE left_at IS NULL')).n);
  const pages = Math.max(1, Math.ceil(total / PAGE)), page = Math.min(Math.max(1, wanted), pages);
  const rows = await db.all('SELECT discord_id, xp FROM member_levels WHERE left_at IS NULL ORDER BY xp DESC, discord_id LIMIT ? OFFSET ?', [PAGE, (page - 1) * PAGE]);
  return { page, pages, people: rows.map((r, i) => ({ id: r.discord_id, level: levelOf(r.xp), place: (page - 1) * PAGE + i + 1 })) };
}

export async function rankCommand(ctx, interaction, userId) {
  const self = interaction.member.user.id, id = userId ?? self;
  if (interaction.data.resolved?.users?.[id]?.bot) throw new UserError('Bots don’t have levels.');
  const s = await standing(ctx.db, id);
  if (!s) return simple('Rank', id === self ? 'You don’t have a level yet. Start chatting!' : `<@${id}> doesn’t have a level yet.`);
  const full = Math.floor((s.into / s.needed) * 12);
  const picture = levelCard(ctx.config, s.level);
  return simple(picture ? undefined : `Level ${s.level}`, `<@${id}> is **#${n(s.place)}** in DevLounge.\n\n${'▰'.repeat(full)}${'▱'.repeat(12 - full)}\n${n(s.into)} / ${n(s.needed)} XP to level ${s.level + 1}`, COLORS.info, { thumbnail: { url: avatarUrl(interaction.data.resolved?.users?.[id] ?? interaction.member.user) }, ...(picture && { image: { url: picture } }) });
}

/** The buttons under the leaderboard. Only `owner`, who asked for it, can use them. */
function pageButtons(owner, page, pages) {
  if (pages < 2) return [];
  const turn = (emoji, to, disabled) => ({ type: 2, style: 2, emoji: { name: emoji }, custom_id: `lb:${owner}:${to}`, disabled });
  return [{ type: 1, components: [
    turn('◀️', page - 1, page <= 1),
    { type: 2, style: 2, label: `Page ${page} of ${pages}`, custom_id: 'lbpage', disabled: true },
    turn('▶️', page + 1, page >= pages),
  ] }];
}

/** The asker's own place, if it isn't on this page. */
async function ownPlace(db, owner, people) {
  const s = people.some(p => p.id === owner) ? null : await standing(db, owner);
  return s && `**${n(s.place)}.** <@${owner}> · Level ${s.level}`;
}

async function showBoard({ db, config }, owner, { page, pages, people }) {
  const lines = people.map(p => `${['🥇', '🥈', '🥉'][p.place - 1] ?? `**${n(p.place)}.**`} <@${p.id}> · Level ${p.level}`);
  const mine = await ownPlace(db, owner, people);
  if (mine) lines.push('', mine);
  const picture = card(config, 'leaderboard'), board = simple(picture ? undefined : '🏆 Leaderboard', lines.join('\n'), COLORS.info);
  if (picture) {
    board.embeds[0].image = { url: card(config, 'divider') }; // makes the list as wide as the banner
    board.embeds.unshift({ color: COLORS.info, image: { url: picture } });
  }
  return { ...board, components: pageButtons(owner, page, pages) };
}

export async function leaderboardCommand(ctx, interaction) {
  const board = await boardPage(ctx.db, 1);
  if (!board.people.length) return simple('Leaderboard', 'Nobody has a level yet. Start chatting!');
  return showBoard(ctx, interaction.member.user.id, board);
}

/** Someone else's leaderboard: the press is answered privately and the message stays as it is. */
export const notTheirs = interaction => /^lb:(\d+):/.exec(interaction.data.custom_id)?.[1] !== interaction.member.user.id;

export const turnPage = async (ctx, owner, wanted) => showBoard(ctx, owner, await boardPage(ctx.db, wanted));
