/** The only place that knows what each rank may do. */
import { UserError } from './util.mjs';
import { ROLE_RANKS } from './staff-roles.mjs';

export const RANKS = { moderator: 1, senior: 2, head: 3, management: 4 };
export const RANK_NAMES = { 1: 'Moderator', 2: 'Senior Moderator', 3: 'Head Staff', 4: 'Management' };

const REQUIRED = {
  warn: 1, mute: 1, note: 1, view: 1,
  ban: 2,
  edit: 2,          // records you issued, or issued by a lower rank
  'edit.any': 3,
  'staff.manage': 4,
};

export const can = (rank, capability) => rank >= (REQUIRED[capability] ?? Infinity);
export function assertCan(rank, capability) {
  if (!can(rank, capability)) throw new UserError(rank ? `Your staff rank doesn’t allow that. It needs ${RANK_NAMES[REQUIRED[capability]]} or higher.` : 'This is for DevLounge staff only.');
}

const ADMINISTRATOR = 8n;
export const isDiscordAdmin = permissions => { try { return !!(BigInt(permissions ?? 0) & ADMINISTRATOR); } catch { return false; } };

/**
 * Highest rank granted to a user: Discord Administrator permission, a configured management user, a department role,
 * or a /staff set entry. Administrators can run every command. 0 = not staff.
 */
export async function rankOf(db, config, userId, roleIds = [], permissions = 0) {
  if (config.managementUserIds.includes(userId) || isDiscordAdmin(permissions)) return RANKS.management;
  const ids = roleIds.filter(id => /^\d+$/.test(id));
  const fromRoles = Math.max(0, ...Object.entries(ROLE_RANKS).filter(([, list]) => list.some(r => ids.includes(r))).map(([rank]) => RANKS[rank]));
  const rows = await db.all(
    `SELECT rank FROM staff_permissions WHERE (subject_type='user' AND subject_id=?)
       OR (subject_type='role' AND subject_id IN (SELECT value FROM json_each(?)))`,
    [userId, JSON.stringify(ids)]);
  return Math.max(fromRoles, ...rows.map(r => RANKS[r.rank]));
}

export const canEditRecord = (actor, record) =>
  can(actor.rank, 'edit.any') ||
  (can(actor.rank, 'edit') && (record.moderator_discord_id === actor.id || actor.rank > record.moderator_rank));
