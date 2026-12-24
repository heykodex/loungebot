/** Gives XP for chatting and swaps level roles. Never sees or stores what a message says. */
import { levelOf } from '../src/levels.mjs';
import { picture } from './cards.mjs';

const COOLDOWN = 60, ROLE_RETRY = 600, KEEP_AFTER_LEAVING = 90 * 86400;

export function createLevels({ db, actions, settings, art, person, now, random = Math.random, warn }) {
  const last = new Map(); // saves asking the database about every message
  let rolesPausedUntil = 0;
  const earned = level => settings.levelRoles.findLast(r => r.level <= level) ?? null;

  /** One level role at a time. A higher one that staff gave by hand is left alone. Returns true if the new role was added. */
  async function syncRoles(userId, roleIds, level) {
    const want = earned(level);
    if (!want || now() < rolesPausedUntil) return false;
    const have = settings.levelRoles.filter(r => roleIds.includes(r.role));
    if (have.some(r => r.level > want.level)) return false;
    const missing = !have.includes(want);
    try {
      if (missing) await actions.addRole(userId, want.role);
      for (const old of have) if (old !== want) await actions.removeRole(userId, old.role);
      return missing;
    } catch (e) {
      if (e.code === 10007) return false; // left in the meantime
      rolesPausedUntil = now() + ROLE_RETRY;
      const why = e.code === 50013 ? 'It needs **Manage Roles**, and its role has to be above every level role.' : e.code === 10011 ? 'One of the roles in LEVEL_ROLES was deleted.' : `Discord said: ${e.message}.`;
      await warn(`⚠️ LoungeBot couldn’t change a level role. ${why} It will try again later, and nobody loses XP.`);
      return false;
    }
  }

  /** Tells someone about their new role in a DM. Closed DMs are fine: they still have the role. */
  async function congratulate(userId, level, role) {
    const text = `🎉 You reached **level ${level}** in DevLounge and got the **${actions.roleName(role)}** role!`;
    let message = { embeds: [{ description: text, color: 0x0a9bff }], allowedMentions: { parse: [] } };
    try {
      const who = await person(userId);
      message = picture(await art.drawLevelUp({ ...who, level }), `Level ${level}. Nice work, ${who.name}!`, text);
    } catch (e) { console.error('level picture', e.message); }
    await actions.dm(userId, message).catch(e => { if (e.code !== 50007) throw e; });
  }

  return {
    async onMessage({ userId, channelIds, roleIds }) {
      if (channelIds.some(id => settings.noXpChannels.has(id))) return;
      const at = now();
      if (at - (last.get(userId) ?? -Infinity) < COOLDOWN) return;
      if (last.size > 5000) for (const [id, seen] of last) if (at - seen >= COOLDOWN) last.delete(id);
      last.set(userId, at);
      const gain = 15 + Math.floor(random() * 11);
      const row = await db.one(
        `INSERT INTO member_levels (discord_id, xp, last_xp_at) VALUES (?1,?2,?3)
           ON CONFLICT (discord_id) DO UPDATE SET xp=xp+excluded.xp, last_xp_at=excluded.last_xp_at, left_at=NULL
           WHERE last_xp_at<=?3-${COOLDOWN} RETURNING xp`, [userId, gain, at]);
      if (!row) return; // XP was given less than a minute ago, just before a restart
      const level = levelOf(row.xp), before = levelOf(Number(row.xp) - gain);
      const added = await syncRoles(userId, roleIds, level);
      const reward = settings.levelRoles.find(r => r.level > before && r.level <= level);
      if (!added || !reward) return;
      await congratulate(userId, level, reward.role);
    },
    /** Someone who comes back keeps their XP and gets their role back. */
    async onJoin(userId) {
      const row = await db.one('UPDATE member_levels SET left_at=NULL WHERE discord_id=? RETURNING xp', [userId]);
      if (row) await syncRoles(userId, [], levelOf(row.xp));
    },
    onLeave: userId => db.exec('UPDATE member_levels SET left_at=? WHERE discord_id=?', [now(), userId]),
    tidy: () => db.exec('DELETE FROM member_levels WHERE left_at<?', [now() - KEEP_AFTER_LEAVING]),
  };
}
