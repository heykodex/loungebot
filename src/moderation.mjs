/** Every change to moderation data goes through here, whoever asks for it. */
import { UserError, randomId, modlogUrl } from './util.mjs';
import { parseDuration, formatDuration, MAX_MUTE } from './duration.mjs';
import { assertCan, rankOf, canEditRecord, can } from './permissions.mjs';
import { collectEvidence, insertEvidence } from './evidence.mjs';
import { explainDiscord } from './discord.mjs';
import { userNotice, updateNotice, retraction } from './embeds.mjs';

const PAST = { warn: 'warned', mute: 'muted', ban: 'banned' };

const audit = (actor, action, subject, detail, now) =>
  ['INSERT INTO audit_log (actor_discord_id, action, subject_id, detail, created_at) VALUES (?,?,?,?,?)', [actor, action, subject, detail ?? null, now]];

export const getRecord = (db, id) => db.one('SELECT * FROM moderation_records WHERE id=?', [id]);

async function notify(ctx, record, kind, payload) {
  let status = 'sent', error = null;
  try { await ctx.discord.dm(record.target_discord_id, payload); }
  catch (e) { status = 'failed'; error = e.message.slice(0, 300); }
  await ctx.db.exec('INSERT INTO notification_logs (id, record_id, recipient_discord_id, kind, status, error, created_at) VALUES (?,?,?,?,?,?,?)',
    [randomId(), record.id, record.target_discord_id, kind, status, error, ctx.now()]);
  if (status === 'failed') await ctx.staffLog(`⚠️ Couldn’t DM <@${record.target_discord_id}> about ${modlogUrl(ctx.config, record.id)}. The action still stands.`);
  return status;
}

/** Staff may only act on people ranked below them. */
async function checkTarget(ctx, actor, target) {
  if (target.id === actor.id) throw new UserError('You can’t moderate yourself.');
  if (target.id === ctx.config.appId) throw new UserError('The DevLounge bot can’t moderate itself.');
  if (target.bot) throw new UserError('Bots can’t be moderated through the DevLounge bot.');
  const member = await ctx.discord.getMember(ctx.config.guildId, target.id);
  const guild = await ctx.discord.getGuild(ctx.config.guildId);
  if (guild.owner_id === target.id) throw new UserError('The server owner can’t be moderated.');
  if (await rankOf(ctx.db, ctx.config, target.id, member?.roles) >= actor.rank) throw new UserError('You can’t moderate staff of your rank or higher.');
  return member;
}

export async function issue(ctx, { action, actor, target, reason, duration, attachments, link, links = [], images = [] }) {
  assertCan(actor.rank, action);
  reason = String(reason ?? '').trim();
  if (!reason || reason.length > 1000) throw new UserError('Give a reason of up to 1000 characters.');
  const seconds = action === 'warn' ? null : parseDuration(duration, action);
  if (!attachments?.length && !link && !links.length && !images.length) throw new UserError('Attach at least one piece of evidence: an image or a link.');

  const member = await checkTarget(ctx, actor, target);
  if (action === 'mute' && !member) throw new UserError('That user isn’t in the server, so they can’t be muted.');
  const evidence = await collectEvidence(ctx, { attachments, link, links, images });

  await expireDue(ctx, { targetId: target.id });
  const now = ctx.now();
  const id = randomId();
  try {
    await ctx.db.batch([
      [`INSERT INTO moderation_records (id, guild_id, action, target_discord_id, target_username, target_avatar, moderator_discord_id,
          moderator_username, moderator_rank, reason, duration_seconds, issued_at, expires_at, status, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`,
        [id, ctx.config.guildId, action, target.id, target.username, target.avatar ?? null, actor.id, actor.username, actor.rank,
          reason, seconds, now, seconds == null ? null : now + seconds, now, now]],
      ...evidence.map(item => insertEvidence(id, item, actor.id, now)),
    ]);
  } catch (e) {
    if (/UNIQUE constraint/i.test(e.message)) throw new UserError(`That member already has an active ${action}. Use \`/edit ${action}\` to change it.`);
    throw e;
  }
  let record = await getRecord(ctx.db, id);
  const auditReason = `${actor.username}: ${reason}`;
  let dm;
  // A banned user shares no server with the bot, so the ban notice has to go first.
  if (action === 'ban') dm = await notify(ctx, record, 'issued', userNotice(ctx.config, record, now));
  try {
    if (action === 'mute') await ctx.discord.timeout(ctx.config.guildId, target.id, record.expires_at, auditReason);
    if (action === 'ban') await ctx.discord.ban(ctx.config.guildId, target.id, auditReason);
  } catch (e) {
    await ctx.db.batch([["UPDATE moderation_records SET status='failed', updated_at=? WHERE id=?", [now, id]], audit(actor.id, `${action}.failed`, id, e.message, now)]);
    if (dm === 'sent') await notify(ctx, record, 'retraction', retraction(ctx.config, record, now));
    throw new UserError(`${explainDiscord(e)} Nobody was ${PAST[action]}.`);
  }
  await ctx.db.batch([["UPDATE moderation_records SET status='active' WHERE id=?", [id]], audit(actor.id, action, id, reason, now)]);
  record = await getRecord(ctx.db, id);
  dm ??= await notify(ctx, record, 'issued', userNotice(ctx.config, record, now));
  return { record, dm };
}

export async function edit(ctx, { action, id, actor, reason, duration, attachments, link, links = [], images = [], removeEvidence, revoke, note, editReason }) {
  const record = await getRecord(ctx.db, id);
  if (!record || record.status === 'failed' || record.status === 'pending') throw new UserError('No modlog found with that ID.');
  if (record.action !== action) throw new UserError(`That modlog is a ${record.action}. Use \`/edit ${record.action}\`.`);
  assertCan(actor.rank, 'edit');
  if (!canEditRecord(actor, record)) throw new UserError('You can only edit records you issued or ones from lower ranks.');

  const now = ctx.now();
  const live = record.status === 'active' && (record.expires_at == null || record.expires_at > now);
  const next = { reason: record.reason, duration_seconds: record.duration_seconds, expires_at: record.expires_at, status: record.status };
  const changes = {}, changed = [];

  if (reason?.trim() && reason.trim() !== record.reason) {
    if (reason.trim().length > 1000) throw new UserError('Give a reason of up to 1000 characters.');
    next.reason = reason.trim();
    changes.reason = { from: record.reason, to: next.reason };
    changed.push('reason');
  }
  if (revoke) {
    if (!live) throw new UserError('That record is no longer active.');
    assertCan(actor.rank, action);
    next.status = 'revoked';
    changes.status = { from: record.status, to: 'revoked' };
    changed.push('lifted by staff');
  } else if (duration) {
    if (action === 'warn') throw new UserError('Warnings don’t have a duration.');
    if (!live) throw new UserError(`That ${action} is no longer active. Issue a new one instead.`);
    assertCan(actor.rank, action);
    const seconds = parseDuration(duration, action);
    if (seconds !== record.duration_seconds) {
      next.duration_seconds = seconds;
      next.expires_at = seconds == null ? null : record.issued_at + seconds; // length counts from when it was issued
      if (action === 'mute' && next.expires_at - now > MAX_MUTE) throw new UserError('Discord limits mutes to 28 days.');
      changes.duration = { from: formatDuration(record.duration_seconds, action), to: formatDuration(seconds, action) };
      changed.push('duration');
      if (next.expires_at != null && next.expires_at <= now) next.status = 'expired';
    }
  }

  const current = await ctx.db.all('SELECT id, kind, filename, url FROM moderation_evidence WHERE record_id=? AND removed_at IS NULL ORDER BY created_at, rowid', [id]);
  let removed = null;
  if (removeEvidence != null) {
    removed = current[removeEvidence - 1];
    if (!removed) throw new UserError(`There is no evidence item #${removeEvidence}. This record has ${current.length}.`);
  }
  const added = await collectEvidence(ctx, { attachments, link, links, images });
  if (removed && current.length - 1 + added.length < 1) throw new UserError('A record must keep at least one piece of evidence. Add a replacement in the same edit.');
  if (current.length + added.length - (removed ? 1 : 0) > 10) throw new UserError('A record can hold up to 10 evidence items.');
  const label = e => e.filename ?? e.url;
  if (added.length || removed) changes.evidence = { from: removed ? label(removed) : null, to: added.map(label).join(', ') || null };

  const noteText = note?.trim();
  if (!Object.keys(changes).length && !noteText) throw new UserError('Nothing to change. Set at least one new value.');

  // Bring Discord in line first: if it refuses, nothing is recorded as changed.
  const auditReason = `${actor.username}: ${editReason || next.reason}`;
  try {
    const lifting = next.status === 'revoked' || next.status === 'expired';
    if (action === 'mute' && (lifting || changes.duration)) await ctx.discord.timeout(ctx.config.guildId, record.target_discord_id, lifting ? null : next.expires_at, auditReason);
    if (action === 'ban' && lifting) await ctx.discord.unban(ctx.config.guildId, record.target_discord_id, auditReason);
  } catch (e) {
    // Someone who left the server has no timeout to clear.
    if (!(action === 'mute' && e.code === 10007 && next.status !== 'active')) throw new UserError(`${explainDiscord(e)} Nothing was changed.`);
  }

  if (Object.keys(changes).length) {
    const guard = 'EXISTS (SELECT 1 FROM moderation_records WHERE id=? AND version=?)';
    const statements = [[
      `INSERT INTO moderation_edits (id, record_id, editor_discord_id, editor_username, changes, edit_reason, created_at)
       SELECT ?,?,?,?,?,?,? WHERE ${guard}`,
      [randomId(), id, actor.id, actor.username, JSON.stringify(changes), editReason?.slice(0, 500) ?? null, now, id, record.version]]];
    for (const item of added) {
      const [sql, args] = insertEvidence(id, item, actor.id, now);
      statements.push([sql.replace(/VALUES \(([?,]+)\)/, `SELECT $1 WHERE ${guard}`), [...args, id, record.version]]);
    }
    if (removed) statements.push([`UPDATE moderation_evidence SET removed_at=?, removed_by=? WHERE id=? AND ${guard}`, [now, actor.id, removed.id, id, record.version]]);
    statements.push([
      `UPDATE moderation_records SET reason=?, duration_seconds=?, expires_at=?, status=?, edited_at=?, updated_at=?, version=version+1 WHERE id=? AND version=?`,
      [next.reason, next.duration_seconds, next.expires_at, next.status, now, now, id, record.version]]);
    statements.push(audit(actor.id, `edit.${action}`, id, JSON.stringify(Object.keys(changes)), now));
    const results = await ctx.db.batch(statements);
    if (results[0].rowsAffected !== 1) throw new UserError('Someone else edited this record at the same time. Check it and try again.');
  }
  if (noteText) await addNote(ctx, { actor, targetId: record.target_discord_id, recordId: id, body: noteText });

  const updated = await getRecord(ctx.db, id);
  // Tell the member only about material changes to a warning or to an action that was in force.
  const material = changed.length && (live || (action === 'warn' && record.status === 'active'));
  const dm = material ? await notify(ctx, updated, 'edited', updateNotice(ctx.config, updated, changed, now)) : null;
  return { record: updated, dm };
}

export async function addNote(ctx, { actor, targetId, recordId = null, body }) {
  assertCan(actor.rank, 'note');
  body = String(body ?? '').trim();
  if (!body || body.length > 2000) throw new UserError('Notes can be up to 2000 characters.');
  if (recordId) {
    const record = await getRecord(ctx.db, recordId);
    if (!record) throw new UserError('No modlog found with that ID.');
    if (targetId && targetId !== record.target_discord_id) throw new UserError('That modlog belongs to a different user.');
    targetId = record.target_discord_id;
  }
  const id = randomId(), now = ctx.now();
  await ctx.db.batch([
    ['INSERT INTO moderation_notes (id, guild_id, target_discord_id, record_id, author_discord_id, author_username, body, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, ctx.config.guildId, targetId, recordId, actor.id, actor.username, body, now, now]],
    audit(actor.id, 'note', id, null, now),
  ]);
  return { id, targetId };
}

export async function editNote(ctx, { actor, id, body, editReason }) {
  assertCan(actor.rank, 'note');
  const note = await ctx.db.one('SELECT * FROM moderation_notes WHERE id=?', [id]);
  if (!note) throw new UserError('No note found with that ID.');
  if (note.author_discord_id !== actor.id && !can(actor.rank, 'edit')) throw new UserError('You can only edit your own notes.');
  body = String(body ?? '').trim();
  if (!body || body.length > 2000) throw new UserError('Notes can be up to 2000 characters.');
  const now = ctx.now();
  await ctx.db.batch([
    ['INSERT INTO moderation_edits (id, note_id, editor_discord_id, editor_username, changes, edit_reason, created_at) VALUES (?,?,?,?,?,?,?)',
      [randomId(), id, actor.id, actor.username, JSON.stringify({ note: { from: note.body, to: body } }), editReason?.slice(0, 500) ?? null, now]],
    ['UPDATE moderation_notes SET body=?, updated_at=? WHERE id=?', [body, now, id]],
    audit(actor.id, 'edit.note', id, null, now),
  ]);
  return { id };
}

/** Closes out mutes and bans whose time is up. Safe to run repeatedly. */
export async function expireDue(ctx, { targetId = null } = {}) {
  const now = ctx.now();
  const due = await ctx.db.all(
    `SELECT * FROM moderation_records WHERE status='active' AND expires_at IS NOT NULL AND expires_at<=?
       ${targetId ? 'AND target_discord_id=?' : ''} ORDER BY expiry_attempts, expires_at LIMIT 10`,
    targetId ? [now, targetId] : [now]);
  let expired = 0;
  for (const record of due) {
    try {
      // Discord ends timeouts by itself; bans have to be removed.
      if (record.action === 'ban') await ctx.discord.unban(record.guild_id, record.target_discord_id, 'Temporary ban expired');
    } catch (e) {
      await ctx.db.exec('UPDATE moderation_records SET expiry_attempts=expiry_attempts+1 WHERE id=?', [record.id]);
      if (record.expiry_attempts === 0) await ctx.staffLog(`⚠️ Couldn’t lift an expired ban: ${modlogUrl(ctx.config, record.id)}. The DevLounge bot will keep retrying.`);
      continue;
    }
    await ctx.db.batch([
      ["UPDATE moderation_records SET status='expired', updated_at=?, version=version+1 WHERE id=? AND status='active'", [now, record.id]],
      audit('system', 'expire', record.id, null, now),
    ]);
    expired++;
  }
  return expired;
}

export async function housekeeping(ctx) {
  await expireDue(ctx);
  const now = ctx.now();
  await ctx.db.batch([
    ["UPDATE moderation_records SET status='failed', updated_at=? WHERE status='pending' AND created_at<?", [now, now - 600]],
    ['DELETE FROM pending_notes WHERE expires_at<?', [now]],
    ['DELETE FROM interactions WHERE created_at<?', [now - 86400]],
  ]);
}
