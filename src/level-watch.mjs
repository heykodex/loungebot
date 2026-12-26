/** Gives XP and level roles. Part of the every-minute check in watch.mjs. */
import { levelOf, levelUpCard, xpFor } from './levels.mjs';
import { avatarUrl } from './watch.mjs';

const COOLDOWN = 60, KEEP_AFTER_LEAVING = 90 * 86400, LOOK_AGAIN = 86400;

/** 15 to 25 XP for a message, at most once a minute per person, by when they wrote it. Returns what to save, and who reached a new level. */
export async function giveXp(db, { joins, messages, noXp, levelRoles = [] }, random = Math.random) {
  const back = joins.length ? [["UPDATE member_levels SET left_at=NULL, role_level=CASE WHEN role_level>0 THEN -1 ELSE 0 END WHERE discord_id IN (SELECT value FROM json_each(?))", [JSON.stringify(joins.map(j => j.id))]]] : [];
  const byUser = Map.groupBy(messages.filter(m => !m.places.some(p => noXp.has(p))), m => m.user);
  if (!byUser.size) return { save: back, ups: [] };
  const rows = await db.all('SELECT discord_id, xp, last_xp_at FROM member_levels WHERE discord_id IN (SELECT value FROM json_each(?))', [JSON.stringify([...byUser.keys()])]);
  const before = new Map(rows.map(r => [r.discord_id, r])), gains = [], ups = [];
  for (const [user, list] of byUser) {
    const had = Number(before.get(user)?.xp ?? 0);
    let last = Number(before.get(user)?.last_xp_at ?? -Infinity), xp = 0;
    for (const m of list) if (m.at - last >= COOLDOWN) { last = Math.floor(m.at); xp += 15 + Math.floor(random() * 11); }
    if (!xp) continue;
    gains.push([user, xp, last]);
    const from = levelOf(had), level = levelOf(had + xp);
    // A level with a role gets its own message, together with the role.
    if (level > from && !levelRoles.some(r => r.level > from && r.level <= level)) ups.push({ id: user, level, avatar: list.at(-1).avatar });
  }
  if (!gains.length) return { save: back, ups };
  return { ups, save: [...back, [
    `INSERT INTO member_levels (discord_id, xp, last_xp_at) SELECT value->>0, value->>1, value->>2 FROM json_each(?) WHERE true
       ON CONFLICT (discord_id) DO UPDATE SET xp=xp+excluded.xp, last_xp_at=excluded.last_xp_at, left_at=NULL`, [JSON.stringify(gains)]]] };
}

/** Everyone whose level role is behind their level. One role at a time, and a DM about a new one. */
export async function giveLevelRoles({ ctx, settings, names, room, each, warn }) {
  const { db, discord, config } = ctx, rewards = settings.levelRoles;
  if (!rewards.length || room() < 7) return;
  const due = await db.all(
    `SELECT discord_id, xp, role_level FROM member_levels WHERE left_at IS NULL AND (${rewards.map(() => '(xp>=? AND role_level<?)').join(' OR ')}) ORDER BY checked_at, discord_id LIMIT 10`,
    rewards.flatMap(r => [xpFor(r.level), r.level]));
  let refused = false;
  await each(due, 6, () => (refused ? 0 : room()), async row => {
    const id = row.discord_id, want = rewards.findLast(r => xpFor(r.level) <= Number(row.xp));
    try {
      const member = await discord.getMember(config.guildId, id);
      if (!member) return void await db.exec('UPDATE member_levels SET left_at=? WHERE discord_id=?', [ctx.now(), id]);
      const have = rewards.filter(r => member.roles.includes(r.role));
      const higher = have.some(r => r.level > want.level); // staff gave it by hand: leave it
      const missing = !higher && !have.includes(want);
      if (missing) await discord.addRole(config.guildId, id, want.role, 'Level reward');
      if (!higher) for (const old of have) if (old !== want) await discord.removeRole(config.guildId, id, old.role, 'Replaced by a higher level');
      await db.exec('UPDATE member_levels SET role_level=? WHERE discord_id=?', [want.level, id]);
      if (missing && Number(row.role_level) >= 0) await congratulate(ctx, member.user ?? { id }, levelOf(row.xp), names[want.role] ?? `level ${want.level}`);
    } catch (e) {
      console.error('level role', e.message);
      // Go to the back of the line, so one person can't block everyone else.
      await db.exec('UPDATE member_levels SET checked_at=? WHERE discord_id=?', [ctx.now(), id]);
      if (e.code !== 50013 && e.code !== 10011) return;
      refused = true;
      await warn('roles', `The DevLounge bot couldn’t change a level role. ${e.code === 50013 ? 'It needs **Manage Roles**, and its role has to be above every level role.' : 'One of the roles in LEVEL_ROLES was deleted.'} It keeps trying, and nobody loses XP.`);
    }
  });
}

/** Closed DMs are fine: they still have the role. The avatar is the small author icon, because a thumbnail is taller than one line and leaves a gap. */
export const congratulate = (ctx, user, level, role, picture = levelUpCard(ctx.config, level)) => ctx.discord.dm(user.id, {
  embeds: [{ ...(picture ? { image: { url: picture } } : { title: `Level ${level}` }), description: `🎉 You reached **level ${level}** in DevLounge${role ? ` and got the **${role}** role` : ''}!`, color: 0x0a9bff, author: { name: 'Level up!', icon_url: avatarUrl(user) } }],
  allowed_mentions: { parse: [] },
}).catch(e => { if (e.code !== 50007) console.error('level message', e.message); });

/** Nobody tells a Worker when someone leaves, so it looks up a couple of people a minute, longest ago first. */
export async function checkWhoLeft({ ctx, room }) {
  if (room() < 5) return;
  const { db, discord, config } = ctx, now = ctx.now();
  const rows = await db.all('SELECT discord_id FROM member_levels WHERE left_at IS NULL AND checked_at<? ORDER BY checked_at LIMIT 2', [now - LOOK_AGAIN]);
  if (!rows.length) return;
  const gone = await Promise.all(rows.map(async r => [r.discord_id, await discord.getMember(config.guildId, r.discord_id).then(m => !m, () => null)]));
  await db.batch([
    ...gone.filter(([, left]) => left !== null).map(([id, left]) => ['UPDATE member_levels SET checked_at=?, left_at=? WHERE discord_id=?', [now, left ? now : null, id]]),
    ['DELETE FROM member_levels WHERE left_at<?', [now - KEEP_AFTER_LEAVING]],
  ]);
}
