/**
 * The server log: turns what happened into cards. Nothing here talks to Discord or a database.
 *
 * An entry is { title, tone, user?, text?, fields?, by?, reason?, id?, at }. The same change can arrive twice, once as
 * the change and once from Discord's audit log with who did it, so entries with the same key are merged before they are posted.
 */
import { escapeMd, clip } from './embeds.mjs';
import { avatarUrl } from './watch.mjs';

const TONE = { good: 0x35d49a, bad: 0xff5a6e, change: 0x0a9bff, warn: 0xffb454 };
const EPOCH = 1420070400000n;
export const madeAt = id => Math.floor(Number((BigInt(id) >> 22n) + EPOCH) / 1000);
export const person = u => u && { id: u.id, name: u.global_name || u.username || u.name || u.id, tag: u.username ?? null, avatar: u.avatar ?? null };
const roles = ids => ids.map(id => `<@&${id}>`).join(' ');
export const quote = (text, max = 1000) => clip(String(text ?? ''), max) || '*nothing*';

export function toEmbed(e) {
  const lines = [e.text, e.by && `**By:** <@${e.by}>`, e.reason && `**Reason:** ${escapeMd(clip(e.reason, 400))}`].filter(Boolean);
  return {
    ...(e.user && { author: { name: clip(e.user.tag && e.user.tag !== e.user.name ? `${e.user.name} (${e.user.tag})` : String(e.user.name), 200), ...(/^\d+$/.test(e.user.id) && { icon_url: avatarUrl(e.user) }) } }),
    title: clip(e.title, 200), color: TONE[e.tone] ?? TONE.change,
    ...(lines.length && { description: clip(lines.join('\n'), 3500) }),
    ...(e.fields?.length && { fields: e.fields.slice(0, 10).map(([name, value]) => ({ name: clip(name, 200), value: clip(String(value), 1000) || '*nothing*' })) }),
    ...((e.id ?? e.user?.id) && { footer: { text: `ID: ${e.id ?? e.user.id}` } }),
    timestamp: new Date(e.at * 1000).toISOString(),
  };
}
const size = e => [e.title, e.description, e.author?.name, e.footer?.text, ...(e.fields ?? []).flatMap(f => [f.name, f.value])].reduce((n, s) => n + (s?.length ?? 0), 0);
/** Up to 10 cards and 5,500 characters a message: Discord's limits are 10 and 6,000. Returns [cards, ids of the entries]. */
export function pack(entries) {
  const out = [];
  let total = 0;
  for (const { id, entry } of entries) {
    const card = toEmbed(entry), n = size(card), last = out.at(-1);
    if (last && last.cards.length < 10 && total + n <= 5500) { last.cards.push(card); last.ids.push(id); total += n; } else { out.push({ cards: [card], ids: [id] }); total = n; }
  }
  return out;
}

/** Two halves of one change. The audit log knows who and why; the change itself knows what. */
export function merge(a, b) {
  const list = key => [...new Set([...(a[key] ?? []), ...(b[key] ?? [])])];
  const out = { ...a, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v != null)), at: a.at, user: a.user?.avatar !== undefined && a.user.name !== a.user.id ? a.user : b.user ?? a.user };
  if (a.add || b.add || a.remove || b.remove) Object.assign(out, roleChange(list('add'), list('remove')));
  if (a.kind === 'left' || b.kind === 'left') { const left = a.kind === 'left' ? a : b, why = left === a ? b : a; Object.assign(out, { title: why.title ?? left.title, text: left.text, fields: left.fields }); }
  return out;
}
const roleChange = (add, remove) => ({ add, remove, title: add.length && remove.length ? 'Roles changed' : `Role${add.length + remove.length > 1 ? 's' : ''} ${add.length ? 'given' : 'removed'}`,
  text: [add.length && `**Given:** ${roles(add)}`, remove.length && `**Removed:** ${roles(remove)}`].filter(Boolean).join('\n') });

// --- Members -----------------------------------------------------------------------------------------------------
export function joined(member, at) {
  const u = member.user, made = madeAt(u.id), fresh = at - made < 7 * 86400;
  return { title: u.bot ? 'Bot added' : 'Member joined', tone: fresh ? 'warn' : 'good', user: person(u), text: `<@${u.id}>\n**Account made:** <t:${made}:R>${fresh ? '\n**New account.** Less than a week old.' : ''}`, at };
}
export function left(user, before, at) {
  const had = (before?.roles ?? []).slice(0, 30);
  return { kind: 'left', title: 'Member left', tone: 'bad', user: person(user), text: `<@${user.id}>${before?.joined ? `\n**Joined:** <t:${before.joined}:R>` : ''}`, fields: had.length ? [['Roles', roles(had)]] : [], at };
}
/** What changed about a member, as [key, entry]. */
export function memberChanges(before, member, at) {
  const u = member.user, user = person(u), out = [], now = memberRow(member);
  const add = now.roles.filter(r => !before.roles.includes(r)), remove = before.roles.filter(r => !now.roles.includes(r));
  if (add.length || remove.length) out.push([`roles:${u.id}`, { ...roleChange(add, remove), tone: 'change', user, at }]);
  if (before.nick !== now.nick) out.push([`nick:${u.id}`, nickname(user, before.nick, now.nick, at)]);
  if (before.tag !== now.tag || before.name !== now.name) out.push([`name:${u.id}`, { title: 'Name changed', tone: 'change', user, fields: [['Before', escapeMd(`${before.name} (${before.tag})`)], ['After', escapeMd(`${now.name} (${now.tag})`)]], at }]);
  if (before.avatar !== now.avatar) out.push([`avatar:${u.id}`, { title: 'Profile picture changed', tone: 'change', user, text: `<@${u.id}>`, at }]);
  if (!!before.boost !== !!now.boost) out.push([`boost:${u.id}`, { title: now.boost ? 'Started boosting' : 'Stopped boosting', tone: now.boost ? 'good' : 'warn', user, text: `<@${u.id}>`, at }]);
  return out;
}
const nickname = (user, before, after, at) => ({ title: 'Nickname changed', tone: 'change', user, fields: [['Before', before ? escapeMd(before) : '*none*'], ['After', after ? escapeMd(after) : '*none*']], at });
export const memberRow = m => ({ name: m.user.global_name || m.user.username, tag: m.user.username, avatar: m.user.avatar ?? null, nick: m.nick ?? null, roles: [...(m.roles ?? [])].sort(), joined: m.joined_at ? Math.floor(Date.parse(m.joined_at) / 1000) : null, boost: m.premium_since ? 1 : 0, bot: m.user.bot ? 1 : 0 });

// --- Messages ----------------------------------------------------------------------------------------------------
const files = names => (names?.length ? [[names.length > 1 ? 'Files' : 'File', names.map(escapeMd).join('\n')]] : []);
export const messageDeleted = (m, at) => ({ title: 'Message deleted', tone: 'bad', user: m.user, text: `**In:** <#${m.channel}>\n**Sent:** <t:${madeAt(m.id)}:R>`, fields: [...(m.text ? [['Message', quote(m.text)]] : []), ...(m.text.length > 1000 ? [['Message, continued', quote(m.text.slice(999))]] : []), ...files(m.files)], id: m.id, at });
export const messageEdited = (m, after, guild, at) => ({ title: 'Message edited', tone: 'change', user: m.user, text: `**In:** <#${m.channel}> · [Open message](https://discord.com/channels/${guild}/${m.channel}/${m.id})`, fields: [['Before', quote(m.text)], ['After', quote(after)]], id: m.id, at });
export function messagesPurged(channel, count, known, at) {
  const lines = known.slice(0, 40).map(m => `**${escapeMd(m.user.name)}:** ${clip(m.text || (m.files.length ? `[${m.files.join(', ')}]` : ''), 150)}`).join('\n');
  return { title: `${count} messages deleted at once`, tone: 'bad', text: `**In:** <#${channel}>${lines ? `\n\n${clip(lines, 2800)}` : ''}`, at };
}

// --- Voice -------------------------------------------------------------------------------------------------------
export const voice = (user, before, after, at) => (after && before
  ? { title: 'Moved voice channel', tone: 'change', user, text: `<#${before}> → <#${after}>`, at }
  : { title: after ? 'Joined voice channel' : 'Left voice channel', tone: after ? 'good' : 'bad', user, text: `<#${after ?? before}>`, at });

export const threadMade = (t, at) => ({ title: t.forum ? 'New forum post' : 'Thread created', tone: 'good', user: { id: t.owner_id, name: t.owner_id }, text: `<#${t.id}> in <#${t.parent_id}>\n**${escapeMd(t.name ?? '')}**\n**By:** <@${t.owner_id}>`, id: t.id, at });

// --- Discord's audit log: everything staff and bots do ------------------------------------------------------------
const PERMISSIONS = ['Create Invite', 'Kick Members', 'Ban Members', 'Administrator', 'Manage Channels', 'Manage Server', 'Add Reactions', 'View Audit Log', 'Priority Speaker', 'Video', 'View Channels', 'Send Messages', 'Send TTS Messages', 'Manage Messages', 'Embed Links', 'Attach Files', 'Read Message History', 'Mention Everyone', 'Use External Emojis', 'View Server Insights', 'Connect', 'Speak', 'Mute Members', 'Deafen Members', 'Move Members', 'Use Voice Activity', 'Change Nickname', 'Manage Nicknames', 'Manage Roles', 'Manage Webhooks', 'Manage Expressions', 'Use Application Commands', 'Request to Speak', 'Manage Events', 'Manage Threads', 'Create Public Threads', 'Create Private Threads', 'Use External Stickers', 'Send Messages in Threads', 'Use Activities', 'Timeout Members', 'View Monetization', 'Use Soundboard', 'Create Expressions', 'Create Events', 'Use External Sounds', 'Send Voice Messages', null, null, 'Create Polls', 'Use External Apps', 'Pin Messages', 'Bypass Slowmode'];
const names = bits => PERMISSIONS.filter((n, i) => n && (bits >> BigInt(i)) & 1n);
const bits = v => { try { return BigInt(v ?? 0); } catch { return 0n; } };
/** [what was turned on, what was turned off] */
const turned = c => { const a = bits(c?.old_value), b = bits(c?.new_value); return [names(b & ~a), names(a & ~b)]; };

const THINGS = { 1: ['Server', ''], 10: ['Channel', 'created'], 11: ['Channel', 'changed'], 12: ['Channel', 'deleted'], 13: ['Channel permissions', 'added'], 14: ['Channel permissions', 'changed'], 15: ['Channel permissions', 'removed'],
  30: ['Role', 'created'], 31: ['Role', 'changed'], 32: ['Role', 'deleted'], 40: ['Invite', 'created'], 41: ['Invite', 'changed'], 42: ['Invite', 'deleted'], 50: ['Webhook', 'created'], 51: ['Webhook', 'changed'], 52: ['Webhook', 'deleted'],
  60: ['Emoji', 'added'], 61: ['Emoji', 'renamed'], 62: ['Emoji', 'deleted'], 80: ['App', 'added'], 81: ['App', 'changed'], 82: ['App', 'removed'], 83: ['Stage', 'started'], 84: ['Stage', 'changed'], 85: ['Stage', 'ended'],
  90: ['Sticker', 'added'], 91: ['Sticker', 'changed'], 92: ['Sticker', 'deleted'], 100: ['Discord event', 'created'], 101: ['Discord event', 'changed'], 102: ['Discord event', 'cancelled'], 111: ['Thread', 'changed'], 112: ['Thread', 'deleted'],
  121: ['Command permissions', 'changed'], 130: ['Sound', 'added'], 131: ['Sound', 'changed'], 132: ['Sound', 'deleted'], 140: ['AutoMod rule', 'created'], 141: ['AutoMod rule', 'changed'], 142: ['AutoMod rule', 'deleted'],
  163: ['Onboarding question', 'created'], 164: ['Onboarding question', 'changed'], 165: ['Onboarding question', 'deleted'], 166: ['Onboarding', 'created'], 167: ['Onboarding', 'changed'], 190: ['Server guide', 'created'], 191: ['Server guide', 'changed'] };
const REMOVED = /deleted|removed|cancelled|ended/, ADDED = /created|added|started/;
const LABEL = { name: 'Name', topic: 'Topic', nsfw: 'Age-restricted', rate_limit_per_user: 'Slowmode (seconds)', bitrate: 'Bitrate', user_limit: 'User limit', color: 'Color', hoist: 'Shown separately', mentionable: 'Can be mentioned', description: 'Description', code: 'Code', max_uses: 'Max uses', max_age: 'Lasts (seconds)', temporary: 'Temporary',
  archived: 'Archived', locked: 'Locked', verification_level: 'Verification level', explicit_content_filter: 'Content filter', default_message_notifications: 'Notifications', mfa_level: '2FA for moderators', afk_timeout: 'AFK timeout', vanity_url_code: 'Custom invite', premium_progress_bar_enabled: 'Boost bar', enabled: 'On', status: 'Status', location: 'Location', auto_archive_duration: 'Hides after (minutes)', default_auto_archive_duration: 'Threads hide after (minutes)' };
const CHANNEL_KEYS = { channel_id: 'Channel', system_channel_id: 'System messages', rules_channel_id: 'Rules channel', public_updates_channel_id: 'Updates channel', afk_channel_id: 'AFK channel', parent_id: 'Category' };
const show = (key, v) => (v === undefined || v === null || v === '' ? '*none*' : key in CHANNEL_KEYS ? `<#${v}>` : key === 'color' ? `#${Number(v).toString(16).padStart(6, '0')}` : v === true ? 'Yes' : v === false ? 'No' : escapeMd(clip(String(v), 300)));

const change = (d, key) => d.changes?.find(c => c.key === key);
/** The changes people can read. Pictures are only mentioned; IDs and settings objects are left out. */
function details(d, made) {
  const out = [];
  for (const c of d.changes ?? []) {
    const label = LABEL[c.key] ?? CHANNEL_KEYS[c.key];
    if (label && typeof (c.new_value ?? c.old_value) !== 'object') out.push([label, made ? show(c.key, c.new_value ?? c.old_value) : `${show(c.key, c.old_value)} → ${show(c.key, c.new_value)}`]);
    else if (/^(icon|banner|splash|avatar|discovery_splash|image|unicode_emoji)(_hash)?$/.test(c.key)) out.push([c.key.replace(/_hash$/, '').replace(/_/g, ' ').replace(/^./, x => x.toUpperCase()), made ? 'Set' : 'Changed']);
    else if (/^(permissions|allow|deny)$/.test(c.key)) {
      const [on, off] = turned(c), [plus, minus] = c.key === 'deny' ? ['Now denied', 'No longer denied'] : c.key === 'allow' ? ['Now allowed', 'No longer allowed'] : ['Permissions added', 'Permissions removed'];
      if (on.length) out.push([plus, on.join(', ')]);
      if (off.length) out.push([minus, off.join(', ')]);
    }
  }
  return out;
}

/** An audit log entry, as [key, entry], or null when it is logged somewhere else or says nothing. `me` is the DevLounge bot's own ID. */
export function fromAudit(d, users, at, me) {
  const type = d.action_type, by = d.user_id, own = by === me, reason = d.reason, o = d.options ?? {}, target = d.target_id;
  const who = () => users(target) ?? { id: target, name: target }, base = { by, reason, at };
  switch (type) {
    case 20: return [`left:${target}`, { ...base, title: 'Member kicked', tone: 'bad', user: who(), text: `<@${target}>` }];
    case 21: return [null, { ...base, title: 'Inactive members removed', tone: 'bad', text: `**Removed:** ${Number(o.members_removed) || 0}\n**Inactive for:** ${Number(o.delete_member_days) || 0} days` }];
    // The DevLounge bot's own bans and mutes are logged with their modlog instead.
    case 22: return own ? null : [`ban:${target}`, { ...base, title: 'Member banned', tone: 'bad', user: who(), text: `<@${target}>` }];
    case 23: return [`unban:${target}`, { ...base, title: 'Member unbanned', tone: 'good', user: who(), text: `<@${target}>` }];
    case 24: {
      const until = change(d, 'communication_disabled_until'), nick = change(d, 'nick'), mute = change(d, 'mute'), deaf = change(d, 'deaf');
      if (until) {
        const on = until.new_value && Date.parse(until.new_value) / 1000 > at;
        return on && own ? null : [`timeout:${target}`, { ...base, title: on ? 'Member timed out' : 'Timeout removed', tone: on ? 'bad' : 'good', user: who(), text: `<@${target}>${on ? `\n**Until:** <t:${Math.floor(Date.parse(until.new_value) / 1000)}:f>` : ''}` }];
      }
      if (nick) return [`nick:${target}`, { ...nickname(who(), nick.old_value, nick.new_value, at), reason, ...(by !== target && { by }) }];
      if (mute || deaf) { const c = mute ?? deaf; return [null, { ...base, title: `Server ${mute ? 'muted' : 'deafened'} in voice${c.new_value ? '' : ', undone'}`, tone: c.new_value ? 'bad' : 'good', user: who(), text: `<@${target}>` }]; }
      return null;
    }
    case 25: { const ids = key => (change(d, key)?.new_value ?? []).map(r => r.id); return [`roles:${target}`, { ...base, ...roleChange(ids('$add'), ids('$remove')), tone: 'change', user: who() }]; }
    case 26: return [null, { ...base, title: 'Moved people in voice', tone: 'change', text: `**To:** <#${o.channel_id}>\n**People:** ${o.count}` }];
    case 27: return [null, { ...base, title: 'Disconnected people from voice', tone: 'bad', text: `**People:** ${o.count}` }];
    case 28: return [null, { ...base, title: 'Bot added', tone: 'warn', user: who(), text: `<@${target}>` }];
    case 72: return own ? null : [`purged:${target}:${o.channel_id}`, { ...base, title: 'Deleted someone’s message', tone: 'bad', user: who(), text: `**From:** <@${target}>\n**In:** <#${o.channel_id}>` }];
    case 73: return own ? null : [`bulk:${target}`, base]; // only says who
    case 74: case 75: return [null, { ...base, title: `Message ${type === 74 ? 'pinned' : 'unpinned'}`, tone: 'change', text: `**In:** <#${o.channel_id}>` }];
    case 110: return null; // logged when the thread appears
    case 143: case 144: case 145: return [null, { at, title: ['AutoMod blocked a message', 'AutoMod flagged a message', 'AutoMod timed someone out'][type - 143], tone: 'warn', user: users(by) ?? { id: by, name: by }, text: `<@${by}>${o.channel_id ? `\n**In:** <#${o.channel_id}>` : ''}${o.auto_moderation_rule_name ? `\n**Rule:** ${escapeMd(o.auto_moderation_rule_name)}` : ''}` }];
    default: {
      const [thing, did] = THINGS[type] ?? ['Server', ''], gone = REMOVED.test(did), made = ADDED.test(did);
      const name = change(d, 'name'), label = o.role_name ?? name?.new_value ?? name?.old_value;
      const on = /^Channel/.test(thing) && !gone || thing === 'Thread' && !gone ? `<#${target}>` : thing === 'Role' && !gone ? `<@&${target}>` : thing === 'Invite' ? escapeMd(String(change(d, 'code')?.new_value ?? change(d, 'code')?.old_value ?? '')) : label ? `**${escapeMd(String(label))}**` : '';
      const whose = [13, 14, 15].includes(type) && o.id ? `**For:** ${o.type === '1' ? `<@${o.id}>` : `<@&${o.id}>`}` : '';
      const fields = gone && ![15].includes(type) ? [] : details(d, made);
      if ([11, 14, 31, 111].includes(type) && !fields.length) return null; // only its position, or something nobody can read
      return [[11, 14, 31].includes(type) ? `${type}:${target}:${o.id ?? ''}:${by}` : null, { ...base, title: `${thing} ${did || 'settings changed'}`, tone: gone ? 'bad' : made ? 'good' : 'change', text: [on, whose].filter(Boolean).join('\n'), fields, id: target }];
    }
  }
}
