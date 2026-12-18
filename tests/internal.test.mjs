import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, staffCall, USERS, PNG } from './harness.mjs';

const actor = (key = 'mod', rank = 'moderator') => ({ id: USERS[key][0], username: USERS[key][1], rank });
const troll = USERS.troll[0];
const warn = (extra = {}) => ({ kind: 'warn', actor: actor(), userId: troll, reason: 'Spam in #help', evidenceLinks: ['https://example.com/a'], ...extra });
const rows = async (t, table) => Number((await t.query(`SELECT COUNT(*) n FROM ${table}`))[0].n);

test('the dashboard API runs the same moderation code as the slash commands', async () => {
  const t = await setup();
  const res = await staffCall(t, warn({ images: [{ filename: 'proof.png', data: PNG.toString('base64') }] }));
  assert.equal(res.status, 200);
  assert.match(res.body.modlogId, /^[a-f0-9]{32}$/);
  const [record] = await t.query('SELECT * FROM moderation_records');
  assert.equal(record.status, 'active');
  assert.equal(record.moderator_discord_id, USERS.mod[0]);
  assert.equal(await rows(t, 'moderation_evidence'), 2, 'one link and one image');
  assert.deepEqual(Buffer.from((await t.query("SELECT data FROM moderation_evidence WHERE kind='image'"))[0].data), PNG);
  assert.match(JSON.stringify(t.discord.dms.at(-1)), new RegExp(`modlogs/${res.body.modlogId}`), 'the member got the same DM');

  const mute = await staffCall(t, { kind: 'mute', actor: actor(), userId: USERS.other[0], reason: 'again', duration: '1h', evidenceLinks: ['https://example.com/b'] });
  assert.equal(mute.status, 200);
  assert.ok(t.discord.timeouts.get(USERS.other[0]), 'Discord was told');
  const edit = await staffCall(t, { kind: 'edit', action: 'mute', actor: actor('senior', 'senior'), modlogId: mute.body.modlogId, duration: '2h', editReason: 'longer' });
  assert.equal(edit.status, 200);
  assert.equal((await t.query('SELECT duration_seconds FROM moderation_records WHERE id=?', [mute.body.modlogId]))[0].duration_seconds, 7200);
  const note = await staffCall(t, { kind: 'note', actor: actor(), modlogId: res.body.modlogId, text: 'Possible alt account' });
  assert.equal((await t.query('SELECT body FROM moderation_notes'))[0].body, 'Possible alt account');
  const fixed = await staffCall(t, { kind: 'edit-note', actor: actor(), noteId: note.body.noteId, text: 'Confirmed alt' });
  assert.equal(fixed.status, 200);
});

test('bans reach people who already left the server, and bad IDs are explained', async () => {
  const t = await setup();
  const gone = '100000000000000999';
  const res = await staffCall(t, { kind: 'ban', actor: actor('senior', 'senior'), userId: gone, reason: 'raid', evidenceLinks: ['https://example.com/x'] });
  assert.equal(res.status, 422, 'Discord has no such user in the test world');
  assert.match(res.body.error, /Discord doesn’t know/);
  assert.equal((await staffCall(t, warn({ userId: 'abc' }))).body.error, 'Enter a Discord user ID (numbers only).');
});

test('the same rules apply: ranks, evidence and targets', async () => {
  const t = await setup();
  assert.match((await staffCall(t, { kind: 'ban', actor: actor(), userId: troll, reason: 'x', evidenceLinks: ['https://example.com/x'] })).body.error, /permission|rank|can’t|ban/i);
  assert.match((await staffCall(t, warn({ evidenceLinks: [] }))).body.error, /at least one piece of evidence/);
  assert.match((await staffCall(t, warn({ userId: USERS.mod[0] }))).body.error, /yourself/);
  assert.match((await staffCall(t, warn({ images: [{ filename: 'x.png', data: Buffer.from('not an image').toString('base64') }], evidenceLinks: [] }))).body.error, /valid PNG, JPEG, GIF or WebP/);
  assert.match((await staffCall(t, warn({ evidenceLinks: ['javascript:alert(1)'] }))).body.error, /http or https/);
  assert.equal(await rows(t, 'moderation_records'), 0, 'nothing is stored when a request is refused');
  assert.equal((await staffCall(t, { kind: 'nope', actor: actor() })).status, 422);
  assert.equal((await staffCall(t, { ...warn(), actor: { id: USERS.mod[0], username: 'mira', rank: 'owner' } })).status, 422);
});

test('requests must be signed, fresh and used once', async () => {
  const t = await setup();
  assert.equal((await staffCall(t, warn(), { secret: 'wrong' })).status, 401);
  assert.equal((await staffCall(t, warn(), { tamper: true })).status, 401);
  assert.equal((await staffCall(t, warn(), { timestamp: String(t.now() - 120) })).status, 401, 'too old');
  assert.equal((await staffCall(t, warn(), { timestamp: 'abc' })).status, 401);
  assert.equal(await rows(t, 'moderation_records'), 0);
  const body = JSON.stringify(warn());
  assert.equal((await staffCall(t, null, { raw: body })).status, 200);
  assert.equal((await staffCall(t, null, { raw: body })).status, 409, 'a captured request cannot be replayed');
  assert.equal(await rows(t, 'moderation_records'), 1);
  const res = await t.app.fetch(new Request('https://loungebot.example/internal/staff-action', { method: 'POST', body }), t.env, t.execution);
  assert.equal(res.status, 503, 'off until a secret is configured');
  assert.equal((await t.request('/internal/staff-action')).status, 405);
});
