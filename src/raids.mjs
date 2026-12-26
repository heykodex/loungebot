/** Raid mode: /raid, and the buttons on the staff alert. raid-watch.mjs notices raids and carries out what is decided here. */
import { UserError, randomId } from './util.mjs';
import { assertCan } from './permissions.mjs';
import { COLORS, simple } from './embeds.mjs';

export const RAID_LENGTH = 3600;
const KICK_WINDOW = 86400;
const audit = (actor, action, id, detail, now) => ['INSERT INTO audit_log (actor_discord_id, action, subject_id, detail, created_at) VALUES (?,?,?,?,?)', [actor, `raid.${action}`, id, detail, now]];
const count = async (db, id, before) => Number((await db.one("SELECT COUNT(*) AS n FROM raid_members WHERE raid_id=? AND state='held' AND held_at<=?", [id, before])).n);
const people = n => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Turns raid mode on, or returns the raid that is already going. */
export async function startRaid(db, { by, reason, now }) {
  const id = randomId();
  const [added] = await db.batch([
    ["INSERT OR IGNORE INTO raids (id, reason, started_by, started_at, ends_at) VALUES (?,?,?,?,?)", [id, reason, by, now, now + RAID_LENGTH]],
    ['INSERT INTO audit_log (actor_discord_id, action, subject_id, detail, created_at) SELECT ?,?,id,?,? FROM raids WHERE id=?', [by, 'raid.start', reason, now, id]],
  ]);
  return { fresh: !!added.rowsAffected, raid: await db.one("SELECT * FROM raids WHERE status='active'") };
}

async function turnOn(ctx, actor) {
  const now = ctx.now();
  const { fresh, raid } = await startRaid(ctx.db, { by: actor.id, reason: `Turned on by <@${actor.id}>.`, now });
  if (!fresh) return simple('Raid mode is already on', raid ? `It ends <t:${raid.ends_at}:R>.` : 'Try again in a moment.');
  // Done here too, so it doesn't have to wait for the next check.
  const paused = await ctx.discord.pauseInvites(ctx.config.guildId, raid.ends_at).then(() => true, e => (console.error('pause invites', e.message), false));
  return simple('🚨 Raid mode is on', `${paused ? 'Invites are paused.' : '⚠️ I couldn’t pause invites. The DevLounge bot needs **Manage Server** for that, so pause them yourself in Server Settings → Invites.'}\nNew people can’t talk for up to an hour, from the next check within a minute. The details are in the staff alert.\nIt ends <t:${raid.ends_at}:R>, or with \`/raid off\`.`, paused ? COLORS.ok : COLORS.warn);
}

async function undo(ctx, actor, id) {
  const now = ctx.now();
  const raid = id ? await ctx.db.one('SELECT * FROM raids WHERE id=?', [id]) : await ctx.db.one("SELECT * FROM raids WHERE status='active'");
  if (!raid) throw new UserError('Raid mode isn’t on.');
  if (raid.undo_by) throw new UserError('That was already undone.');
  await ctx.db.batch([
    ["UPDATE raids SET status='ended', undo_by=? WHERE id=? AND undo_by IS NULL", [actor.id, raid.id]],
    audit(actor.id, 'undo', raid.id, null, now),
  ]);
  const other = await ctx.db.one("SELECT 1 AS found FROM raids WHERE status='active'");
  const opened = other ? true : await ctx.discord.pauseInvites(ctx.config.guildId, null).then(() => true, e => (console.error('open invites', e.message), false));
  const held = await count(ctx.db, raid.id, now);
  return simple('Raid mode is off', `${opened ? 'Invites work again.' : '⚠️ I couldn’t turn invites back on. Check Server Settings → Invites.'}${held ? `\n${people(held)} can talk again within a few minutes.` : ''}`, opened ? COLORS.ok : COLORS.warn);
}

export async function raidCommand(ctx, actor, sub) {
  assertCan(actor.rank, 'mute');
  return sub === 'on' ? turnOn(ctx, actor) : undo(ctx, actor);
}

/** `raid:on`, `raid:undo:<id>`, `raid:kick:<id>`, and `raidgo:<id>:<time>` to confirm a kick. */
export async function raidButton(ctx, actor, kind, a, b) {
  if (kind === 'raid' && a !== 'kick') {
    assertCan(actor.rank, 'mute');
    if (a === 'on') return turnOn(ctx, actor);
    if (a === 'undo') return undo(ctx, actor, b);
    throw new UserError('That button is no longer valid.');
  }
  assertCan(actor.rank, 'ban'); // kicking can't be undone
  const id = kind === 'raid' ? b : a, now = ctx.now(), before = kind === 'raid' ? now : Number(b);
  const raid = await ctx.db.one('SELECT * FROM raids WHERE id=?', [id]);
  if (!raid || raid.started_at < now - KICK_WINDOW) throw new UserError('That raid is too long ago. Use `/ban` for anyone who is left.');
  if (raid.undo_by) throw new UserError('That raid was undone, so nobody is held any more.');
  if (raid.kick_by && !raid.kick_done) throw new UserError('They are already being kicked.');
  const n = await count(ctx.db, id, before);
  if (!n) throw new UserError('Nobody is held right now.');
  if (kind === 'raid') return {
    ...simple(`Kick ${people(n)}?`, 'Everyone who is held from this raid gets kicked. This can’t be undone, but they can join again with an invite.', COLORS.warn),
    components: [{ type: 1, components: [{ type: 2, style: 4, label: `Kick ${people(n)}`, custom_id: `raidgo:${id}:${before}` }] }],
  };
  await ctx.db.batch([
    ['UPDATE raids SET kick_by=?, kick_before=?, kick_done=0 WHERE id=?', [actor.id, before, id]],
    audit(actor.id, 'kick', id, String(n), now),
  ]);
  return simple('Kicking them now', `${people(n)}. The staff alert shows how it goes.`, COLORS.ok);
}
