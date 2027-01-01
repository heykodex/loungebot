/** Slash command definitions (registered with Discord) and their handlers. */
import { UserError, randomId, parseModlogId, modlogUrl, RECORD_ID } from './util.mjs';
import { formatDuration } from './duration.mjs';
import { assertCan, inEventTeam, rankOf, RANKS, RANK_NAMES, TEAM_NAMES } from './permissions.mjs';
import { issue, edit, addNote, editNote, getRecord } from './moderation.mjs';
import { giveawayCommand, giveawayButton } from './giveaways.mjs';
import { rankCommand, leaderboardCommand, turnPage } from './levels.mjs';
import { raidCommand, raidButton } from './raids.mjs';
import { marketPost, marketTopic } from './market-rules.mjs';
import { PANELS, postPanel, sendPanel, verifyPanel, infoTopic, scamTopic, guideTopic, partnerInvite } from './panels.mjs';
import { MOST } from './goal.mjs';
import { ticketPicker } from './tickets.mjs';
import { COLORS, ACTION_LABEL, escapeMd, clip, simple, confirmation } from './embeds.mjs';

const SUB = 1, STRING = 3, INTEGER = 4, BOOLEAN = 5, USER = 6, CHANNEL = 7, ROLE = 8, ATTACHMENT = 11;
const opt = (type, name, description, required = false, extra = {}) => ({ type, name, description, required, ...extra });
const evidence = [
  opt(ATTACHMENT, 'evidence-img1', 'Screenshot (PNG, JPEG, GIF or WebP, up to 4 MB)'),
  opt(ATTACHMENT, 'evidence-img2', 'Second screenshot'),
  opt(STRING, 'evidence-link', 'Link to evidence', false, { max_length: 1000 }),
];
const reason = required => opt(STRING, 'reason', 'Shown to the member', required, { max_length: 1000 });
const issuing = (name, description, duration) => ({
  name, description,
  options: [opt(USER, 'user', 'Member', true), reason(true), ...(duration ? [opt(STRING, 'duration', duration, true, { max_length: 20 })] : []), ...evidence],
});
const editing = action => ({
  type: SUB, name: action, description: `Edit a ${action}`,
  options: [
    opt(STRING, 'modlog', 'Modlog ID or link', true),
    reason(false),
    ...(action === 'warn' ? [] : [opt(STRING, 'duration', `New total length from when it was issued, e.g. 3d${action === 'ban' ? ' or perm' : ''}`, false, { max_length: 20 })]),
    ...evidence,
    opt(INTEGER, 'remove-evidence', 'Number of the evidence item to remove', false, { min_value: 1 }),
    opt(BOOLEAN, 'revoke', action === 'ban' ? 'Unban now' : action === 'mute' ? 'Unmute now' : 'Withdraw this warning'),
    opt(STRING, 'note', 'Add an internal staff note to this record', false, { max_length: 2000 }),
    opt(STRING, 'edit-reason', 'Why you are editing', false, { max_length: 500 }),
  ],
});
const rankOption = opt(STRING, 'rank', 'Staff rank or team', true, { choices: [...Object.keys(RANKS).map(r => ({ name: RANK_NAMES[RANKS[r]], value: r })), ...Object.entries(TEAM_NAMES).map(([value, name]) => ({ name, value }))] });
const giveawayMessage = opt(STRING, 'message', 'Link of the giveaway message. Defaults to the latest one in this channel', false, { max_length: 200 });

/** Commands whose reply everyone in the channel sees. All others answer privately. */
export const PUBLIC_COMMANDS = new Set(['rank', 'leaderboard']);

export const COMMANDS = [
  issuing('warn', 'Warn a member'),
  issuing('mute', 'Time out a member', 'e.g. 1h, 12h, 3d, 7d'),
  issuing('ban', 'Ban a member', 'e.g. 3d, 30d or perm'),
  { name: 'note', description: 'Add an internal staff note', options: [
    opt(STRING, 'text', 'Only staff can see this', true, { max_length: 2000 }),
    opt(USER, 'user', 'Who it is about'),
    opt(STRING, 'modlog', 'Attach to a modlog'),
  ] },
  { name: 'edit', description: 'Edit a moderation record or note', options: [
    editing('mute'), editing('ban'), editing('warn'),
    { type: SUB, name: 'note', description: 'Edit a staff note', options: [
      opt(STRING, 'id', 'Note ID', true), opt(STRING, 'text', 'New text', true, { max_length: 2000 }), opt(STRING, 'edit-reason', 'Why you are editing', false, { max_length: 500 }),
    ] },
  ] },
  { name: 'verifymessage', description: 'Post the verification message with its Start verification button (administrators)', default_member_permissions: '8',
    options: [opt(CHANNEL, 'channel', 'Where to post it. Defaults to this channel', false, { channel_types: [0, 5] })] },
  { name: 'panel', description: 'Post one of the server’s fixed messages (administrators)', default_member_permissions: '8',
    options: [opt(STRING, 'message', 'Which message', true, { choices: Object.entries(PANELS).map(([value, p]) => ({ name: p.name, value })) }), opt(CHANNEL, 'channel', 'Where to post it. Defaults to this channel', false, { channel_types: [0, 5] }), opt(STRING, 'invite', 'Only for Ceazy and RoSchool: the invite link to their server', false, { max_length: 200 })] },
  { name: 'goal', description: 'Post the live member goal, or change the goal (administrators)', default_member_permissions: '8',
    options: [opt(INTEGER, 'members', 'How many members you want to reach', true, { min_value: 2, max_value: MOST }), opt(CHANNEL, 'channel', 'Where to post it, or move it to. Defaults to where it is, or this channel', false, { channel_types: [0, 5] })] },
  { name: 'view', description: 'View staff-only information', options: [
    { type: SUB, name: 'alts', description: 'See a member’s alt accounts and linked Roblox account', options: [opt(USER, 'user', 'Member', true)] },
  ] },
  { name: 'giveaway', description: 'Run a giveaway (Head Staff and the Event Team)', options: [
    { type: SUB, name: 'start', description: 'Post a giveaway', options: [
      opt(STRING, 'prize', 'What someone can win, e.g. 600 Robux', true, { max_length: 200 }),
      opt(STRING, 'duration', 'How long it runs, e.g. 12h, 3d, 1w', true, { max_length: 20 }),
      opt(INTEGER, 'winners', 'How many people win. Defaults to 1', false, { min_value: 1, max_value: 10 }),
      opt(ROLE, 'role', 'Only members with this role can enter'),
      opt(STRING, 'server', 'Invite link of another server people have to join first', false, { max_length: 200 }),
      opt(USER, 'host', 'Who gives the prize. They can’t enter. Defaults to you'),
      opt(STRING, 'details', 'Anything else people should know', false, { max_length: 1000 }),
      opt(CHANNEL, 'channel', 'Where to post it. Defaults to this channel', false, { channel_types: [0, 5] }),
    ] },
    { type: SUB, name: 'end', description: 'End a giveaway now and draw the winners', options: [giveawayMessage] },
    { type: SUB, name: 'reroll', description: 'Draw someone else instead of a winner', options: [opt(USER, 'user', 'The winner to replace, if there are several'), giveawayMessage] },
    { type: SUB, name: 'cancel', description: 'Cancel a giveaway without a winner', options: [giveawayMessage] },
  ] },
  { name: 'post', description: 'Post a Marketplace listing (Looking For Developers or For Hire)' },
  { name: 'apply', description: 'Apply for a Marketplace skill role' },
  { name: 'status', description: 'See your Marketplace listings and skill applications' },
  { name: 'modlogs', description: 'View a member’s moderation history (staff only)', options: [opt(USER, 'user', 'Member', true)] },
  { name: 'raid', description: 'Protect the server during a raid (staff only)', options: [
    { type: SUB, name: 'on', description: 'Pause invites and stop new people from talking' },
    { type: SUB, name: 'off', description: 'Turn raid mode off and undo it' },
  ] },
  { name: 'rank', description: 'See your level, or someone else’s', options: [opt(USER, 'user', 'Member')] },
  { name: 'leaderboard', description: 'See the most active members' },
  { name: 'staff', description: 'Manage staff ranks and teams', options: [
    { type: SUB, name: 'set', description: 'Give a role or user a rank, or add them to a team', options: [rankOption, opt(ROLE, 'role', 'Role'), opt(USER, 'user', 'User')] },
    { type: SUB, name: 'remove', description: 'Remove a role or user from staff', options: [opt(ROLE, 'role', 'Role'), opt(USER, 'user', 'User')] },
    { type: SUB, name: 'list', description: 'Show everyone on staff' },
  ] },
].map(command => ({ ...command, contexts: [0], integration_types: [0] }));

const options = list => Object.fromEntries((list ?? []).map(o => [o.name, o.value]));

const ADMINISTRATOR = 8n;
const isAdministrator = member => !!(BigInt(member.permissions ?? 0) & ADMINISTRATOR);

export async function actorFrom(ctx, interaction) {
  const { user, roles } = interaction.member;
  let rank = await rankOf(ctx.db, ctx.config, user.id, roles);
  // The server owner is always Management. Discord is only asked about administrators, because an owner is always one.
  if (rank < RANKS.management && isAdministrator(interaction.member)) {
    const guild = await ctx.discord.getGuild(ctx.config.guildId).catch(e => (console.error('owner check', e.message), null));
    if (guild?.owner_id === user.id) rank = RANKS.management;
  }
  return { id: user.id, username: user.username, rank };
}

function targetFrom(interaction, id) {
  const user = interaction.data.resolved?.users?.[id];
  if (!user) throw new UserError('I couldn’t read that user. Try again.');
  return { id, username: user.username, avatar: user.avatar, bot: !!user.bot };
}

const attachmentsFrom = (interaction, o) =>
  [o['evidence-img1'], o['evidence-img2']].filter(Boolean).map(id => interaction.data.resolved?.attachments?.[id]).filter(Boolean);

export const PAGE_SIZE = 5;
export async function historyPage(ctx, actor, targetId, page) {
  assertCan(actor.rank, 'view');
  const now = ctx.now();
  const counted = await ctx.db.one(
    `SELECT (SELECT COUNT(*) FROM moderation_records WHERE target_discord_id=?1 AND status NOT IN ('pending','failed'))
          + (SELECT COUNT(*) FROM moderation_notes WHERE target_discord_id=?1) AS total`, [targetId]);
  const total = Number(counted.total);
  if (!total) return simple('Modlogs', `<@${targetId}> has a clean record. No modlogs or notes.`, COLORS.ok);
  const pages = Math.ceil(total / PAGE_SIZE);
  page = Math.min(Math.max(0, page), pages - 1);
  const rows = await ctx.db.all(
    `SELECT 'record' AS type, id, action, status, reason AS body, issued_at AS at, expires_at, duration_seconds, moderator_discord_id AS staff, record_id
       FROM (SELECT *, NULL AS record_id FROM moderation_records WHERE target_discord_id=?1 AND status NOT IN ('pending','failed'))
     UNION ALL
     SELECT 'note', id, NULL, NULL, body, created_at, NULL, NULL, author_discord_id, record_id FROM moderation_notes WHERE target_discord_id=?1
     ORDER BY at DESC, id LIMIT ?2 OFFSET ?3`, [targetId, PAGE_SIZE, page * PAGE_SIZE]);

  const fields = rows.map(row => {
    if (row.type === 'note') return {
      name: '📝 STAFF NOTE (internal)',
      value: clip(`${clip(escapeMd(row.body), 500)}\nBy <@${row.staff}> · <t:${row.at}:d>\nNote ID \`${row.id}\`${row.record_id ? ` · [linked modlog](${modlogUrl(ctx.config, row.record_id)})` : ''}`, 1024),
    };
    const status = row.status === 'active' && row.expires_at && row.expires_at <= now ? 'expired' : row.status;
    const length = row.action === 'warn' ? '' : ` · ${formatDuration(row.duration_seconds, row.action)}`;
    return {
      name: `${ACTION_LABEL[row.action]} · ${status.toUpperCase()}${length}`,
      value: clip(`${clip(escapeMd(row.body), 500)}\nBy <@${row.staff}> · <t:${row.at}:f>\n[View modlog](${modlogUrl(ctx.config, row.id)}) · \`${row.id}\``, 1024),
    };
  });
  const button = (label, to, disabled) => ({ type: 2, style: 2, label, custom_id: `ml:${targetId}:${to}:${label[0]}`, disabled });
  return {
    ...simple('Moderation history', `<@${targetId}> · ${total} ${total === 1 ? 'entry' : 'entries'}`, COLORS.info, { fields, footer: { text: `Page ${page + 1} of ${pages} · Staff only` } }),
    components: pages > 1 ? [{ type: 1, components: [button('Previous', page - 1, page === 0), button('Next', page + 1, page === pages - 1)] }] : [],
  };
}

async function staffCommand(ctx, actor, interaction) {
  assertCan(actor.rank, 'staff.manage');
  const sub = interaction.data.options[0], o = options(sub.options);
  if (sub.name === 'list') {
    const ranks = await ctx.db.all('SELECT subject_type, subject_id, rank FROM staff_permissions');
    const teams = await ctx.db.all('SELECT subject_type, subject_id, team FROM staff_teams ORDER BY team');
    const all = new Map(); // one line each, highest rank first, then the teams
    for (const r of ranks.sort((a, b) => RANKS[b.rank] - RANKS[a.rank])) all.set(`${r.subject_type === 'role' ? '@&' : '@'}${r.subject_id}`, [RANK_NAMES[RANKS[r.rank]]]);
    for (const r of teams) {
      const who = `${r.subject_type === 'role' ? '@&' : '@'}${r.subject_id}`;
      all.set(who, [...(all.get(who) ?? []), TEAM_NAMES[r.team]]);
    }
    const lines = [...all].map(([who, names]) => `<${who}> — ${names.join(', ')}`);
    return simple('Staff ranks', clip(lines.join('\n') || 'Nobody is on the list yet.', 4000));
  }
  if (!!o.role === !!o.user) throw new UserError('Choose exactly one of `role` or `user`.');
  const [type, id] = o.role ? ['role', o.role] : ['user', o.user];
  if (type === 'role' && id === ctx.config.guildId) throw new UserError('`@everyone` can’t be a staff role.');
  const now = ctx.now();
  const team = TEAM_NAMES[o.rank];
  const changes = team
    ? [['INSERT OR IGNORE INTO staff_teams (subject_type, subject_id, team, added_by, created_at) VALUES (?,?,?,?,?)', [type, id, o.rank, actor.id, now]]]
    : sub.name === 'set'
    ? [[`INSERT INTO staff_permissions (subject_type, subject_id, rank, added_by, created_at) VALUES (?,?,?,?,?)
        ON CONFLICT (subject_type, subject_id) DO UPDATE SET rank=excluded.rank, added_by=excluded.added_by`, [type, id, o.rank, actor.id, now]]]
    : ['staff_permissions', 'staff_teams'].map(table => [`DELETE FROM ${table} WHERE subject_type=? AND subject_id=?`, [type, id]]);
  await ctx.db.batch([...changes, ['INSERT INTO audit_log (actor_discord_id, action, subject_id, detail, created_at) VALUES (?,?,?,?,?)', [actor.id, `staff.${sub.name}`, id, o.rank ?? null, now]]]);
  return simple('Staff updated', `${type === 'role' ? `<@&${id}>` : `<@${id}>`} ${team ? `is now in **${team}**.` : sub.name === 'set' ? `is now **${RANK_NAMES[RANKS[o.rank]]}**.` : 'is no longer on staff.'}`, COLORS.ok);
}

async function verifyMessage(ctx, interaction, o) {
  if (!isAdministrator(interaction.member)) throw new UserError('Only administrators can post the verification message.');
  const channel = o.channel ?? interaction.channel_id;
  await sendPanel(ctx, channel, verifyPanel(ctx));
  return simple('Verification message posted', `Posted in <#${channel}>. You can delete the old one now.`, COLORS.ok);
}

async function viewAlts(ctx, actor, interaction, o) {
  if (!(actor.rank >= 1 || await inEventTeam(ctx.db, ctx.config, interaction.member))) throw new UserError('This is for DevLounge moderators and the Event Team.');
  const id = o.user;
  const mine = await ctx.db.one('SELECT main_discord_id, detected_at FROM alt_links WHERE alt_discord_id=?', [id]);
  const alts = await ctx.db.all('SELECT alt_discord_id, detected_at FROM alt_links WHERE main_discord_id=? ORDER BY detected_at DESC LIMIT 25', [id]);
  const lines = mine
    ? [`<@${id}> is an **alt** of <@${mine.main_discord_id}> (linked <t:${mine.detected_at}:R>).`]
    : alts.length ? alts.map(a => `<@${a.alt_discord_id}> (\`${a.alt_discord_id}\`) · linked <t:${a.detected_at}:R>`) : ['No linked alt accounts.'];
  // Moderators also see the Roblox account and whether the website is holding this one. The Event Team only sees the links.
  if (actor.rank >= 1) {
    const check = await ctx.db.one("SELECT status FROM verify_checks WHERE discord_id=? AND status='held'", [id]);
    const roblox = await ctx.db.one('SELECT roblox_id, username FROM roblox_links WHERE discord_id=? AND current=1', [id]);
    if (check) lines.push(`Waiting for a decision in the [staff portal](${ctx.config.staffUrl}/mod/verification).`);
    lines.push(roblox ? `Roblox: [${escapeMd(roblox.username ?? roblox.roblox_id)}](https://www.roblox.com/users/${roblox.roblox_id}/profile)` : 'Roblox: not linked on the website.');
  }
  return { ...simple(`Alt accounts · ${escapeMd(interaction.data.resolved?.users?.[id]?.username ?? id)}`, clip(lines.join('\n'), 4000), alts.length || mine ? COLORS.warn : COLORS.ok), allowed_mentions: { parse: [] } };
}

/** Runs a slash command and returns the reply. */
export async function runCommand(ctx, interaction) {
  const actor = await actorFrom(ctx, interaction);
  const { name } = interaction.data;
  const o = options(interaction.data.options);

  if (name === 'warn' || name === 'mute' || name === 'ban') {
    const { record, dm } = await issue(ctx, {
      action: name, actor, target: targetFrom(interaction, o.user), reason: o.reason, duration: o.duration,
      attachments: attachmentsFrom(interaction, o), link: o['evidence-link'],
    });
    const title = { warn: '✅ Warning issued', mute: '✅ Member muted', ban: '✅ Member banned' }[name];
    return confirmation(ctx.config, record, title, dm);
  }

  if (name === 'note') {
    assertCan(actor.rank, 'note');
    const recordId = o.modlog ? parseModlogId(o.modlog) : null;
    if (!o.user && !recordId) {
      const pending = randomId();
      await ctx.db.exec('INSERT INTO pending_notes (id, author_discord_id, body, expires_at) VALUES (?,?,?,?)', [pending, actor.id, o.text, ctx.now() + 600]);
      return { ...simple('Who is this note about?', 'Pick the member below. The note is saved once you choose.'), components: [{ type: 1, components: [{ type: 5, custom_id: `note:${pending}`, placeholder: 'Select a member' }] }] };
    }
    const saved = await addNote(ctx, { actor, targetId: o.user, recordId, body: o.text });
    return noteSaved(saved);
  }

  if (name === 'edit') {
    const sub = interaction.data.options[0], e = options(sub.options);
    if (sub.name === 'note') {
      const id = String(e.id).trim().toLowerCase();
      if (!RECORD_ID.test(id)) throw new UserError('That isn’t a note ID.');
      await editNote(ctx, { actor, id, body: e.text, editReason: e['edit-reason'] });
      return simple('✅ Note updated', 'The previous text is kept in the edit history.', COLORS.ok);
    }
    const { record, dm } = await edit(ctx, {
      action: sub.name, actor, id: parseModlogId(e.modlog), reason: e.reason, duration: e.duration,
      attachments: attachmentsFrom(interaction, e), link: e['evidence-link'],
      removeEvidence: e['remove-evidence'], revoke: e.revoke, note: e.note, editReason: e['edit-reason'],
    });
    return confirmation(ctx.config, record, '✅ Modlog updated', dm);
  }

  if (name === 'verifymessage') return verifyMessage(ctx, interaction, o);
  if (name === 'panel') {
    if (!isAdministrator(interaction.member)) throw new UserError('Only administrators can post these messages.');
    return postPanel(ctx, o.message, o.channel ?? interaction.channel_id, { invite: o.invite });
  }
  if (name === 'goal') {
    if (!isAdministrator(interaction.member)) throw new UserError('Only administrators can change the member goal.');
    if (!ctx.live) throw new UserError('The live connection is off, so I can’t count members.');
    const r = await (await ctx.live().fetch('https://log.internal/', { method: 'POST', body: JSON.stringify({ goal: { goal: o.members, here: interaction.channel_id, to: o.channel } }) })).json();
    if (r.error) throw new UserError(r.error);
    // Right after an update, the connection can still run the old code for a moment, and that doesn't know goals.
    if (!r.goal || !r.channel) throw new UserError('I was just updated and I’m still starting up. Nothing was changed. Try again in a few minutes.');
    const many = Number(r.goal).toLocaleString('en-US');
    return simple(r.posted ? 'Member goal posted' : 'Goal changed', `The goal is **${many}** members, in <#${r.channel}>.${r.late ? ' The picture couldn’t be changed yet. I’ll try again in a minute.' : r.posted ? ' Use `/goal` again to change it.' : ''}`, COLORS.ok);
  }
  if (name === 'view') {
    const sub = interaction.data.options[0];
    if (sub.name === 'alts') return viewAlts(ctx, actor, interaction, options(sub.options));
  }
  if (name === 'giveaway') {
    const sub = interaction.data.options[0];
    return giveawayCommand(ctx, actor, interaction, sub.name, options(sub.options));
  }
  if (name === 'modlogs') return historyPage(ctx, actor, targetFrom(interaction, o.user).id, 0);
  if (name === 'raid') return raidCommand(ctx, actor, interaction.data.options[0].name);
  if (name === 'rank') return rankCommand(ctx, interaction, o.user);
  if (name === 'leaderboard') return leaderboardCommand(ctx, interaction);
  if (name === 'staff') return staffCommand(ctx, actor, interaction);
  throw new UserError('Unknown command.');
}

const noteSaved = ({ id, targetId }) => simple('📝 Note saved', `Staff-only note about <@${targetId}>.\nNote ID \`${id}\``, COLORS.note);

/** Buttons and menus. Permission is re-checked on every press. */
export async function runComponent(ctx, interaction) {
  if (interaction.data.custom_id === 'mr:post') return marketPost(ctx); // for everyone, like the topics
  if (/^mr:(open|next)$/.test(interaction.data.custom_id)) return marketTopic(ctx, interaction.data.values?.[0]);
  if (/^(cz|rs):join:[\w-]+$/.test(interaction.data.custom_id)) return partnerInvite(interaction.data.custom_id);
  if (/^rs:(open|next):[\w-]+$/.test(interaction.data.custom_id)) return guideTopic(interaction.data.custom_id, interaction.data.values?.[0]);
  if (/^in:(open|next)$/.test(interaction.data.custom_id)) return infoTopic(ctx, interaction.data.values?.[0]);
  if (/^sc:(open|next)$/.test(interaction.data.custom_id)) return scamTopic(ctx, interaction.data.values?.[0]);
  if (interaction.data.custom_id === 'tk:start') return ticketPicker();
  const actor = await actorFrom(ctx, interaction);
  const [kind, a, b] = interaction.data.custom_id.split(':');
  if (kind === 'ml' && /^\d+$/.test(a)) return historyPage(ctx, actor, a, Number(b) || 0);
  if (kind === 'raid' || kind === 'raidgo') return raidButton(ctx, actor, kind, a, b);
  if (kind === 'lb' && /^\d+$/.test(b)) return turnPage(ctx, a, Number(b));
  if (kind === 'gw' && (a === 'enter' || a === 'leave') && RECORD_ID.test(b)) return giveawayButton(ctx, interaction, a, b);
  if (kind === 'note') {
    assertCan(actor.rank, 'note');
    const pending = await ctx.db.one('DELETE FROM pending_notes WHERE id=? AND author_discord_id=? AND expires_at>=? RETURNING body', [a, actor.id, ctx.now()]);
    if (!pending) throw new UserError('That note prompt has expired. Run `/note` again.');
    return noteSaved(await addNote(ctx, { actor, targetId: interaction.data.values[0], body: pending.body }));
  }
  throw new UserError('That button is no longer valid.');
}
