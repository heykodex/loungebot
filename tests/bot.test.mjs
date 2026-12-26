import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, text, modlogId, USERS, ROLES, PNG, GUILD } from './harness.mjs';

const NOTE = 'SECRET-STAFF-NOTE alt account suspected';
const troll = USERS.troll[0];
const count = async (t, table) => Number((await t.query(`SELECT COUNT(*) AS n FROM ${table}`))[0].n);

test('full workflow: warn, evidence, DM, modlog link, edit, notes stay private', async () => {
  const t = await setup();

  // 1-3: warning, record and evidence
  const reply = await t.command('mod', 'warn', { user: 'troll', reason: 'Spamming invite links', 'evidence-link': 'https://example.com/proof' }, { files: [PNG] });
  const id = modlogId(reply);
  assert.match(reply.embeds[0].title, /Warning issued/);
  const [record] = await t.query('SELECT * FROM moderation_records WHERE id=?', [id]);
  assert.equal(record.status, 'active');
  assert.equal(record.target_discord_id, troll);
  const evidence = await t.query('SELECT * FROM moderation_evidence WHERE record_id=? ORDER BY rowid', [id]);
  assert.deepEqual(evidence.map(e => e.kind), ['image', 'link']);
  assert.equal(evidence[0].mime_type, 'image/png');
  assert.equal(evidence[0].filename, 'proof shot.png');
  assert.deepEqual(Buffer.from(evidence[0].data), PNG);

  // 4: DM
  const dm = t.discord.dms.at(-1);
  assert.equal(dm.to, troll);
  assert.equal(dm.embeds[0].title, 'You have received a warning in DevLounge');
  assert.ok(text(dm).includes(`[View Moderation Record](https://devlounge.cc/modlogs/${id})`));
  assert.doesNotMatch(text(dm), /case\s*#/i);

  await t.command('mod', 'note', { text: NOTE, modlog: id });

  // 5-6: the modlog record and its evidence are stored for the website to show
  t.discord.files.clear(); // Discord's URL expiring must not matter: the image is stored, not linked
  assert.deepEqual(Buffer.from((await t.query('SELECT data FROM moderation_evidence WHERE id=?', [evidence[0].id]))[0].data), PNG);
  assert.equal((await t.query('SELECT record_id FROM moderation_notes'))[0].record_id, id);

  // 7-9: edit, and the record follows with its history kept for staff
  t.advance(60);
  await t.command('senior', 'edit', { modlog: id, reason: 'Spamming invite links in #help', 'edit-reason': 'clarified' }, { sub: 'warn' });
  const [updated] = await t.query('SELECT reason, edited_at FROM moderation_records WHERE id=?', [id]);
  assert.equal(updated.reason, 'Spamming invite links in #help');
  assert.ok(updated.edited_at);
  const [history1] = await t.query('SELECT * FROM moderation_edits WHERE record_id=?', [id]);
  assert.deepEqual(JSON.parse(history1.changes).reason, { from: 'Spamming invite links', to: 'Spamming invite links in #help' });
  assert.equal(history1.edit_reason, 'clarified');
  assert.equal(t.discord.dms.at(-1).embeds[0].title, 'Your DevLounge warning was updated');

  // 10: notes never reach the member; staff can still read them
  assert.ok(!text(t.discord.dms).includes('SECRET-STAFF-NOTE'));
  assert.ok(text(await t.command('mod', 'modlogs', { user: 'troll' })).includes('SECRET'));
  assert.ok(!text(await t.command('other', 'modlogs', { user: 'troll' })).includes('SECRET'), 'a non-staff member is refused');
});

test('mute: timeout, edits sync Discord, then expiry', async () => {
  const t = await setup();
  const id = modlogId(await t.command('mod', 'mute', { user: 'troll', reason: 'Harassment', duration: '1h', 'evidence-link': 'https://example.com/a' }));
  const issued = t.now();
  assert.equal(Date.parse(t.discord.timeouts.get(troll)) / 1000, issued + 3600);
  assert.equal(t.discord.dms.at(-1).embeds[0].title, 'You have been muted in DevLounge 🔥');
  assert.deepEqual(t.discord.dms.at(-1).embeds[0].fields.map(f => f.name), ['ACTION', 'Reason', 'Duration', 'Expires', 'Modlog']);

  assert.match(text(await t.command('mod', 'edit', { modlog: id, duration: '3d' }, { sub: 'mute' })), /needs Senior Moderator/);
  await t.command('senior', 'edit', { modlog: id, duration: '3d' }, { sub: 'mute' });
  assert.equal(Date.parse(t.discord.timeouts.get(troll)) / 1000, issued + 3 * 86400);
  await t.command('senior', 'edit', { modlog: id, duration: '2h' }, { sub: 'mute' });
  assert.equal(Date.parse(t.discord.timeouts.get(troll)) / 1000, issued + 7200);

  assert.match(text(await t.command('mod', 'mute', { user: 'troll', reason: 'again', duration: '1h', 'evidence-link': 'https://example.com/a' })), /already has an active mute/);

  t.advance(7201);
  await t.cron();
  assert.equal((await t.query('SELECT status FROM moderation_records WHERE id=?', [id]))[0].status, 'expired');
  assert.match(text(await t.command('senior', 'edit', { modlog: id, duration: '1d' }, { sub: 'mute' })), /no longer active/);
});

test('unmute and unban through /edit', async () => {
  const t = await setup();
  const mute = modlogId(await t.command('mod', 'mute', { user: 'troll', reason: 'r', duration: '1d', 'evidence-link': 'https://example.com/a' }));
  await t.command('senior', 'edit', { modlog: mute, revoke: true }, { sub: 'mute' });
  assert.equal(t.discord.timeouts.get(troll), null);
  const ban = modlogId(await t.command('senior', 'ban', { user: 'troll', reason: 'r', duration: 'perm', 'evidence-link': 'https://example.com/a' }));
  assert.ok(t.discord.bans.has(troll));
  await t.command('senior', 'edit', { modlog: ban, revoke: true }, { sub: 'ban' });
  assert.ok(!t.discord.bans.has(troll));
  assert.equal((await t.query('SELECT status FROM moderation_records WHERE id=?', [ban]))[0].status, 'revoked');
  assert.match(t.discord.dms.at(-1).embeds[0].title, /ban has been lifted/);
});

test('temporary ban: DM goes first, unban retries until it works; permanent never expires', async () => {
  const t = await setup();
  const id = modlogId(await t.command('senior', 'ban', { user: 'troll', reason: 'Scamming', duration: '1d', 'evidence-link': 'https://example.com/a' }));
  const order = t.discord.calls.map(c => `${c.method} ${c.path}`);
  assert.ok(order.findIndex(c => c.includes('/channels/dm-')) < order.findIndex(c => c.startsWith('PUT /guilds')));
  const forever = modlogId(await t.command('senior', 'ban', { user: 'other', reason: 'r', duration: 'perm', 'evidence-link': 'https://example.com/a' }));

  t.advance(86401);
  t.discord.failures.set(`DELETE /guilds/${GUILD}/bans`, { status: 403, code: 50013 });
  await t.cron();
  assert.equal((await t.query('SELECT status FROM moderation_records WHERE id=?', [id]))[0].status, 'active');
  t.discord.failures.clear();
  await t.cron();
  assert.equal((await t.query('SELECT status FROM moderation_records WHERE id=?', [id]))[0].status, 'expired');
  assert.ok(!t.discord.bans.has(troll));
  assert.ok(t.discord.bans.has(USERS.other[0]));
});

test('failed Discord action leaves no visible record and sends a correction', async () => {
  const t = await setup();
  t.discord.failures.set(`PUT /guilds/${GUILD}/bans`, { status: 403, code: 50013 });
  const reply = await t.command('senior', 'ban', { user: 'troll', reason: 'r', duration: 'perm', 'evidence-link': 'https://example.com/a' });
  assert.match(text(reply), /Nobody was banned/);
  const [record] = await t.query('SELECT id, status FROM moderation_records');
  assert.equal(record.status, 'failed');
  assert.match(t.discord.dms.at(-1).embeds[0].title, /Correction/);
});

test('a closed DM does not undo the action, and staff are told', async () => {
  const t = await setup();
  t.env.STAFF_LOG_CHANNEL_ID = '700000000000000001';
  t.discord.closedDms.add(troll);
  const reply = await t.command('mod', 'warn', { user: 'troll', reason: 'r', 'evidence-link': 'https://example.com/a' });
  assert.match(text(reply), /Could not be delivered/);
  assert.equal((await t.query('SELECT status FROM moderation_records'))[0].status, 'active');
  assert.equal((await t.query('SELECT status FROM notification_logs'))[0].status, 'failed');
  assert.match(t.discord.channel[0].content, /Couldn’t DM/);
});

test('evidence is required and validated before anything happens', async () => {
  const t = await setup();
  const base = { user: 'troll', reason: 'r', duration: '1h' };
  assert.match(text(await t.command('mod', 'mute', base)), /at least one piece of evidence/);
  assert.match(text(await t.command('mod', 'mute', base, { files: [Buffer.from('<svg onload=alert(1)>')] })), /valid PNG/);
  assert.match(text(await t.command('mod', 'mute', base, { files: [Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)])] })), /4 MB or smaller/);
  for (const link of ['javascript:alert(1)', 'https://user:pw@example.com', 'not a url'])
    assert.match(text(await t.command('mod', 'mute', { ...base, 'evidence-link': link })), /didn’t work/, link);
  assert.equal(await count(t, 'moderation_records'), 0);
  assert.equal(t.discord.timeouts.size, 0);
  assert.equal(t.discord.dms.length, 0);
});

test('evidence edits are kept in history and never empty a record', async () => {
  const t = await setup();
  const id = modlogId(await t.command('mod', 'warn', { user: 'troll', reason: 'r' }, { files: [PNG] }));
  const [first] = await t.query('SELECT id FROM moderation_evidence');
  assert.match(text(await t.command('senior', 'edit', { modlog: id, 'remove-evidence': 1 }, { sub: 'warn' })), /at least one piece of evidence/);
  await t.command('senior', 'edit', { modlog: id, 'remove-evidence': 1, 'evidence-link': 'https://example.com/new' }, { sub: 'warn' });
  assert.equal(await count(t, 'moderation_evidence'), 2);
  assert.ok((await t.query('SELECT removed_at FROM moderation_evidence WHERE id=?', [first.id]))[0].removed_at, 'removed evidence is kept, marked removed');
});

test('permissions: non-staff, rank limits, hierarchy, foreign guild, forged and replayed requests', async () => {
  const t = await setup();
  const warn = { reason: 'r', 'evidence-link': 'https://example.com/a' };
  assert.match(text(await t.command('troll', 'warn', { user: 'other', ...warn })), /staff only/);
  assert.match(text(await t.command('troll', 'modlogs', { user: 'other' })), /staff only/);
  assert.match(text(await t.command('mod', 'ban', { user: 'troll', duration: 'perm', ...warn })), /Senior Moderator/);
  assert.match(text(await t.command('mod', 'warn', { user: 'senior', ...warn })), /rank or higher/);
  assert.match(text(await t.command('mod', 'warn', { user: 'mod', ...warn })), /yourself/);
  assert.match(text(await t.command('senior', 'warn', { user: 'owner', ...warn })), /owner/);
  assert.match(text(await t.command('senior', 'staff', { rank: 'management', user: 'senior' }, { sub: 'set' })), /Management/);
  assert.equal(await count(t, 'moderation_records'), 0);

  await t.command('boss', 'staff', { rank: 'head', role: ROLES.mod }, { sub: 'set' });
  assert.equal((await t.query('SELECT rank FROM staff_permissions WHERE subject_id=?', [ROLES.mod]))[0].rank, 'head');

  const payload = t.interaction('mod', { name: 'modlogs', options: [] });
  assert.equal((await t.signed(payload, { tamper: true })).status, 401);
  assert.equal((await t.signed(payload, { timestamp: String(t.now() - 3600) })).status, 401);
  assert.deepEqual(await (await t.signed({ id: '1', type: 1 })).json(), { type: 1 });
  assert.match(text(await (await t.signed({ ...payload, id: 'x1', guild_id: '1' })).json()), /only works inside/);
});

test('a redelivered command runs once; concurrent mutes create one record', async () => {
  const t = await setup();
  const data = { name: 'warn', resolved: { users: { [troll]: { id: troll, username: 'troll' } } }, options: [{ name: 'user', value: troll }, { name: 'reason', value: 'r' }, { name: 'evidence-link', value: 'https://example.com/a' }] };
  const payload = t.interaction('mod', data);
  await t.signed(payload);
  await t.signed(payload);
  assert.equal(await count(t, 'moderation_records'), 1);
  const mute = { user: 'troll', reason: 'r', duration: '1h', 'evidence-link': 'https://example.com/a' };
  await Promise.all([t.command('mod', 'mute', mute), t.command('senior', 'mute', mute)]);
  assert.equal((await t.query("SELECT COUNT(*) AS n FROM moderation_records WHERE action='mute'"))[0].n, 1);
});

test('notes: subject picker when no user is given, editing keeps the old text', async () => {
  const t = await setup();
  const prompt = await t.command('mod', 'note', { text: 'watch this one' });
  const custom_id = prompt.components[0].components[0].custom_id;
  await t.signed(t.interaction('mod', { custom_id, values: [troll] }, 3));
  const [note] = await t.query('SELECT * FROM moderation_notes');
  assert.equal(note.target_discord_id, troll);
  assert.equal(t.discord.dms.length, 0);
  await t.command('mod', 'edit', { id: note.id, text: 'updated' }, { sub: 'note' });
  const [edit] = await t.query('SELECT * FROM moderation_edits WHERE note_id=?', [note.id]);
  assert.deepEqual(JSON.parse(edit.changes).note, { from: 'watch this one', to: 'updated' });
});

test('/modlogs paginates and re-checks permission on buttons', async () => {
  const t = await setup();
  for (let i = 0; i < 7; i++) { t.advance(1); await t.command('mod', 'warn', { user: 'troll', reason: `w${i}`, 'evidence-link': 'https://example.com/a' }); }
  const first = await t.command('mod', 'modlogs', { user: 'troll' });
  assert.equal(first.embeds[0].fields.length, 5);
  const next = first.components[0].components[1].custom_id;
  await t.signed(t.interaction('mod', { custom_id: next }, 3));
  assert.equal(t.discord.replies.at(-1).embeds[0].fields.length, 2);
  await t.signed(t.interaction('troll', { custom_id: next }, 3));
  assert.match(text(t.discord.replies.at(-1)), /staff only/);
});

test('reasons cannot inject markup, mentions or links', async () => {
  const t = await setup();
  const reason = '<script>alert(1)</script> [free nitro](https://evil.example) @everyone';
  const id = modlogId(await t.command('mod', 'warn', { user: 'troll', reason, 'evidence-link': 'https://example.com/?a="><img>' }));
  const dm = t.discord.dms.at(-1);
  assert.ok(!dm.embeds[0].fields[1].value.includes('](https://evil'));
  assert.deepEqual(dm.allowed_mentions, { parse: [] });
});

test('unconfigured and unknown requests', async () => {
  const t = await setup();
  assert.equal((await t.request('/')).status, 200);
  assert.equal((await t.request('/history')).status, 404, 'the bot serves no website');
  assert.equal((await t.request('/interactions')).status, 405);
  const res = await t.app.fetch(new Request('https://loungebot.example/interactions', { method: 'POST', body: '{}' }), {}, t.execution);
  assert.equal(res.status, 503);
});

test('/staff: the teams are on the list, without any moderation', async () => {
  const t = await setup(), staff = (sub, values = {}) => t.command('boss', 'staff', values, { sub });
  const [event, mod] = [USERS.other[0], USERS.mod[0]];
  assert.match(text(await staff('set', { rank: 'event', user: 'other' })), /is now in \*\*Event Team/);
  assert.match(text(await staff('set', { rank: 'event', user: 'other' })), /Event Team/);
  await staff('set', { rank: 'support', user: 'troll' });
  await staff('set', { rank: 'head', user: 'mod' });
  await staff('set', { rank: 'event', user: 'mod' });
  await staff('set', { rank: 'support', role: ROLES.mod });
  assert.match(text(await staff('set', { rank: 'marketplace', user: 'troll' })), /is now in \*\*Marketplace Staff/);
  const list = (await staff('list')).embeds[0].description.split('\n');
  assert.equal(list[0], `<@${mod}> — Head Staff, Event Team`, 'a team doesn’t replace a rank');
  assert.ok(list.includes(`<@${event}> — Event Team`));
  assert.ok(list.includes(`<@${USERS.troll[0]}> — Marketplace Staff, Support`));
  assert.ok(list.includes(`<@&${ROLES.mod}> — Moderator, Support`));
  for (const who of ['other', 'troll']) assert.match(text(await t.command(who, 'modlogs', { user: 'mod' })), /staff only/);
  assert.match(text(await t.command('troll', 'giveaway', { message: '900000000000000009' }, { sub: 'end' })), /Giveaways are for/);
  assert.match(text(await t.command('other', 'giveaway', { message: '900000000000000009' }, { sub: 'end' })), /isn’t a giveaway/);
  await staff('remove', { user: 'other' }); await staff('remove', { user: 'mod' });
  assert.ok(!(await staff('list')).embeds[0].description.includes(`<@${mod}>`));
  assert.match(text(await t.command('other', 'giveaway', { message: '900000000000000009' }, { sub: 'end' })), /Giveaways are for/);
});
