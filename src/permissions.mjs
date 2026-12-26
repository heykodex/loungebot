/** The only place that knows what each rank may do. */
import { UserError } from './util.mjs';

export const RANKS = { moderator: 1, senior: 2, head: 3, management: 4 };
export const RANK_NAMES = { 1: 'Moderator', 2: 'Senior Moderator', 3: 'Head Staff', 4: 'Management' };
/** Teams aren't ranks: they never allow moderation. Support and Marketplace are for the staff portal. */
export const TEAM_NAMES = { event: 'Event Team', support: 'Support', marketplace: 'Marketplace Staff' };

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

/** Highest rank granted to a user directly or through any of their guild roles. 0 = not staff. */
export async function rankOf(db, config, userId, roleIds = []) {
  if (config.managementUserIds.includes(userId)) return RANKS.management;
  const ids = roleIds.filter(id => /^\d+$/.test(id));
  const rows = await db.all(
    `SELECT rank FROM staff_permissions WHERE (subject_type='user' AND subject_id=?)
       OR (subject_type='role' AND subject_id IN (SELECT value FROM json_each(?)))`,
    [userId, JSON.stringify(ids)]);
  return Math.max(0, ...rows.map(r => RANKS[r.rank]));
}

/** In the Event Team, through /staff set or one of the roles in EVENT_TEAM_ROLE_IDS. */
export async function inEventTeam(db, config, member) {
  const roles = member.roles ?? [];
  if (roles.some(r => config.eventTeamRoleIds.includes(r))) return true;
  return !!(await db.one(
    `SELECT 1 AS found FROM staff_teams WHERE team='event' AND ((subject_type='user' AND subject_id=?)
       OR (subject_type='role' AND subject_id IN (SELECT value FROM json_each(?)))) LIMIT 1`, [member.user.id, JSON.stringify(roles)]));
}

export const canEditRecord = (actor, record) =>
  can(actor.rank, 'edit.any') ||
  (can(actor.rank, 'edit') && (record.moderator_discord_id === actor.id || actor.rank > record.moderator_rank));
