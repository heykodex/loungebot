/**
 * A signed API for the staff dashboard (the devlounge-web Worker), so dashboard actions run through exactly the same
 * code, rules and database as the slash commands. Requests carry an HMAC of the body made with STAFF_API_SECRET.
 */
import { UserError, RECORD_ID, hex, sha256 } from './util.mjs';
import { RANKS } from './permissions.mjs';
import { issue, edit, addNote, editNote } from './moderation.mjs';

const WINDOW = 60; // seconds a signed request stays valid
const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const SNOWFLAKE = /^\d{5,25}$/;

async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
export const signBody = async (secret, timestamp, body) => sign(secret, `${timestamp}.${body}`);

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const actorFrom = raw => {
  const rank = RANKS[raw?.rank];
  if (!SNOWFLAKE.test(raw?.id ?? '') || !rank || !raw.username) throw new UserError('Missing or invalid actor.');
  return { id: raw.id, username: String(raw.username).slice(0, 80), rank };
};

async function targetFrom(ctx, userId) {
  if (!SNOWFLAKE.test(userId ?? '')) throw new UserError('Enter a Discord user ID (numbers only).');
  const member = await ctx.discord.getMember(ctx.config.guildId, userId);
  const user = member?.user ?? await ctx.discord.getUser(userId);
  if (!user) throw new UserError('Discord doesn’t know that user ID.');
  return { id: userId, username: user.username, avatar: user.avatar ?? null, bot: !!user.bot };
}

const imagesFrom = list => (list ?? []).map(image => {
  const bytes = Uint8Array.from(atob(String(image.data ?? '')), c => c.charCodeAt(0));
  return { filename: String(image.filename ?? 'evidence'), bytes };
});

async function perform(ctx, body) {
  const actor = actorFrom(body.actor);
  const evidence = { links: Array.isArray(body.evidenceLinks) ? body.evidenceLinks.slice(0, 10) : [], images: imagesFrom(body.images) };
  switch (body.kind) {
    case 'warn': case 'mute': case 'ban': {
      const { record, dm } = await issue(ctx, { action: body.kind, actor, target: await targetFrom(ctx, body.userId), reason: body.reason, duration: body.duration, ...evidence });
      return { modlogId: record.id, dm };
    }
    case 'edit': {
      if (!RECORD_ID.test(body.modlogId ?? '')) throw new UserError('That isn’t a modlog ID.');
      const { record, dm } = await edit(ctx, {
        action: body.action, id: body.modlogId, actor, reason: body.reason, duration: body.duration, ...evidence,
        removeEvidence: body.removeEvidence ? Number(body.removeEvidence) : null, revoke: !!body.revoke, note: body.note, editReason: body.editReason,
      });
      return { modlogId: record.id, dm };
    }
    case 'note': {
      if (body.modlogId && !RECORD_ID.test(body.modlogId)) throw new UserError('That isn’t a modlog ID.');
      if (!body.modlogId && !SNOWFLAKE.test(body.userId ?? '')) throw new UserError('Enter a Discord user ID or a modlog ID.');
      const saved = await addNote(ctx, { actor, targetId: body.userId || null, recordId: body.modlogId || null, body: body.text });
      return { noteId: saved.id };
    }
    case 'edit-note': {
      if (!RECORD_ID.test(body.noteId ?? '')) throw new UserError('That isn’t a note ID.');
      await editNote(ctx, { actor, id: body.noteId, body: body.text, editReason: body.editReason });
      return { noteId: body.noteId };
    }
    default: throw new UserError('Unknown action.');
  }
}

export async function handleStaffAction(ctx, request, secret) {
  const timestamp = request.headers.get('x-staff-timestamp') ?? '';
  const signature = request.headers.get('x-staff-signature') ?? '';
  const raw = await request.text();
  if (raw.length > 12 * 1024 * 1024) return reply({ ok: false, error: 'Too large.' }, 413);
  const age = Math.abs(ctx.now() - Number(timestamp));
  const expected = await signBody(secret, timestamp, raw);
  if (!/^\d+$/.test(timestamp) || age > WINDOW || !timingSafeEqual(signature, expected)) return reply({ ok: false, error: 'Unauthorized.' }, 401);
  // A signed request can be used once.
  const replay = await ctx.db.exec('INSERT OR IGNORE INTO interactions (id, created_at) VALUES (?,?)', [`staff:${await sha256(signature)}`, ctx.now()]);
  if (replay.rowsAffected === 0) return reply({ ok: false, error: 'Already processed.' }, 409);
  try {
    return reply({ ok: true, ...await perform(ctx, JSON.parse(raw)) });
  } catch (e) {
    if (e instanceof UserError) return reply({ ok: false, error: e.message }, 422);
    console.error('staff action failed', e.stack ?? e.message);
    return reply({ ok: false, error: 'Something went wrong. Nothing was saved unless you see it in the modlog.' }, 500);
  }
}
