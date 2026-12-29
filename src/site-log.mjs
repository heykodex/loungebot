/**
 * What happened on the website and in the DevLounge bot's commands, for the server log. Every part already writes its own history, so
 * this only reads what is new since last time. It never includes what people wrote in a ticket or an appeal, and reports
 * about staff aren't logged at all: the log may be open to the person they are about.
 */
import { escapeMd, clip } from './embeds.mjs';
import { modlogUrl } from './util.mjs';

const EACH = 20;
const json = s => { try { return JSON.parse(s ?? 'null') ?? {}; } catch { return {}; } };
const cap = s => s.replace(/^./, x => x.toUpperCase());
const bold = s => `**${escapeMd(clip(String(s ?? ''), 200))}**`;
const TICKET = { help: 'General help', scam: 'Scam report', report: 'Member report', market: 'Marketplace', partner: 'Partnership' };
const KIND = { LFD: 'Looking For Developers', FH: 'For Hire' };
const TICKET_DID = { 'ticket.created': ['opened', 'good'], 'ticket.taken': ['taken'], 'ticket.claimed': ['taken'], 'ticket.released': ['released'], 'ticket.given': ['given to someone else'], 'ticket.reassigned': ['given to someone else'], 'ticket.closed': ['closed', 'bad'], 'ticket.reopened': ['reopened', 'good'] };
const MARKET = {
  'post.submitted': ['New listing sent for review', 'good'], 'post.review_started': ['Listing review started'], 'post.approved': ['Listing approved', 'good'], 'post.rejected': ['Listing rejected', 'bad'], 'post.removed': ['Listing removed by staff', 'bad'], 'post.removed_by_owner': ['Listing taken down by its owner', 'bad'],
  'post.reported': ['Listing reported', 'warn'], 'report.dismissed': ['Report dismissed'], 'application.submitted': ['New skill application', 'good'], 'application.review_started': ['Skill application review started'], 'application.approved': ['Skill application approved', 'good'], 'application.rejected': ['Skill application rejected', 'bad'],
  'role.granted': ['Skill role given', 'good'], 'role.failed': ['Skill role couldn’t be given', 'warn'], 'project.approved': ['Portfolio project approved', 'good'], 'project.rejected': ['Portfolio project rejected', 'bad'], 'portfolio.hidden': ['Portfolio hidden', 'bad'], 'portfolio.shown': ['Portfolio shown again', 'good'], 'portfolio.reported': ['Portfolio reported', 'warn'],
};
const PUNISH = { warn: ['Member warned', 'warn'], mute: ['Member muted', 'bad'], ban: ['Member banned', 'bad'], 'edit.warn': ['Warning edited'], 'edit.mute': ['Mute edited'], 'edit.ban': ['Ban edited'], note: ['Staff note added'], 'edit.note': ['Staff note edited'], 'warn.failed': ['Warning failed', 'warn'], 'mute.failed': ['Mute failed', 'warn'], 'ban.failed': ['Ban failed', 'warn'] };
const BOT = { 'giveaway.start': ['Giveaway started', 'good'], 'giveaway.draw': ['Giveaway ended'], 'giveaway.reroll': ['Giveaway rerolled'], 'giveaway.cancel': ['Giveaway cancelled', 'bad'], 'raid.start': ['Raid mode on', 'bad'], 'raid.undo': ['Raid mode undone', 'good'], 'raid.kick': ['Raiders kicked', 'bad'], 'staff.set': ['Staff rank set'], 'staff.remove': ['Staff rank removed', 'bad'] };
const who = id => (/^\d{17,20}$/.test(id ?? '') ? id : undefined);

/** Each source: its table, and how a row becomes an entry (null: not logged). */
const SOURCES = {
  tickets: ['support_audit_logs', `SELECT a.*, t.category, t.user_discord_id uid, t.user_username uname FROM support_audit_logs a LEFT JOIN support_tickets t ON t.id=a.ticket_id`, (r, c) => {
    const did = TICKET_DID[r.action];
    return !did || !TICKET[r.category] ? null : { title: `Ticket ${did[0]}`, tone: did[1], user: { id: r.uid, name: r.uname }, text: `**Type:** ${TICKET[r.category]}\n**Opened by:** <@${r.uid}>`, by: who(r.actor_id), id: r.ticket_id };
  }],
  appeals: ['appeal_audit_logs', `SELECT a.*, t.category, t.user_discord_id uid, t.user_username uname, t.decision FROM appeal_audit_logs a LEFT JOIN appeal_tickets t ON t.id=a.ticket_id`, r => {
    const did = TICKET_DID[r.action];
    return did ? { title: `${cap(r.category ?? 'ban')} appeal ${did[0]}`, tone: did[1], user: { id: r.uid ?? '0', name: r.uname ?? 'Someone' }, text: `${r.action === 'ticket.closed' && r.decision ? `**Decision:** ${r.decision}\n` : ''}**Appealed by:** <@${r.uid}>`, by: who(r.actor_id), id: r.ticket_id } : null;
  }],
  market: ['marketplace_audit_logs', `SELECT a.*, p.title, p.type, p.user_discord_id uid, p.user_username uname, s.skill, s.tier, s.user_discord_id suid, s.user_username suname FROM marketplace_audit_logs a LEFT JOIN marketplace_posts p ON p.id=a.ref LEFT JOIN skill_applications s ON s.id=a.ref`, (r, c) => {
    const did = MARKET[r.action], d = json(r.detail), uid = r.uid ?? r.suid, link = r.type && r.action === 'post.approved' ? `\n[See it on the website](${c.siteUrl}/marketplace/p/${r.ref})` : '';
    // Who reported something stays between them and Marketplace Staff.
    return did ? { title: did[0], tone: did[1], ...(uid && { user: { id: uid, name: r.uname ?? r.suname } }), text: [r.title && `${bold(r.title)}\n${KIND[r.type]}`, r.skill && `**Skill:** ${escapeMd(r.skill)}, tier ${r.tier}`, uid && `**From:** <@${uid}>`].filter(Boolean).join('\n') + link, by: /reported$/.test(r.action) ? undefined : who(r.actor_id), reason: d.reason ?? undefined, id: r.ref } : null;
  }],
  bot: ['audit_log', `SELECT a.id, a.actor_discord_id actor_id, a.action, a.subject_id, a.detail, a.created_at at, m.target_discord_id uid, m.target_username uname, m.target_avatar uavatar, m.reason, m.expires_at, m.id mid, g.prize, g.channel_id FROM audit_log a LEFT JOIN moderation_records m ON m.id=a.subject_id LEFT JOIN giveaways g ON g.id=a.subject_id`, (r, c) => {
    const p = PUNISH[r.action], b = BOT[r.action];
    if (p) return { title: p[0], tone: p[1], ...(r.uid && { user: { id: r.uid, name: r.uname, avatar: r.uavatar } }), text: [r.uid && `<@${r.uid}>`, r.mid && /^(mute|ban)$/.test(r.action) && r.expires_at && `**Until:** <t:${r.expires_at}:f>`, r.mid && `[Modlog](${modlogUrl(c, r.mid)})`].filter(Boolean).join('\n'), by: who(r.actor_id), reason: /note/.test(r.action) ? undefined : r.reason ?? undefined };
    if (b) return { title: b[0], tone: b[1], text: [r.prize && bold(r.prize), r.channel_id && `**In:** <#${r.channel_id}>`, r.action.startsWith('staff.') && `<@${who(r.subject_id) ?? 0}>`].filter(Boolean).join('\n'), by: who(r.actor_id) };
    return null;
  }],
  // Never who it matched or why: that is for moderators, in the staff portal.
  verify: ['admin_logs', `SELECT a.id, a.kind, a.discord_id uid, a.created_at at, u.username uname FROM admin_logs a LEFT JOIN users u ON u.discord_id=a.discord_id`, r => (
    /^(alt-detected|verify-held)$/.test(r.kind) ? { title: 'Account held at verification', tone: 'warn', user: { id: r.uid, name: r.uname }, text: `<@${r.uid}> is waiting for a moderator to check them.` } : null)],
  staff: ['staff_audit_logs', 'SELECT a.* FROM staff_audit_logs a', r => {
    const [area, did] = r.action.split('.');
    if (area === 'mod' || !did) return null; // moderation from the dashboard is logged by the DevLounge bot itself
    const n = json(r.new), name = n.name ?? n.title ?? n.question;
    return { title: `Staff portal: ${area === 'qotd' ? 'QOTD' : area} ${did.replace(/[-_]/g, ' ')}`, tone: /deny|unpublish/.test(did) ? 'bad' : 'change', text: name ? bold(name) : '', by: who(r.actor_id), id: `${r.target_type} ${r.target_id}` };
  }],
};

/** New entries since `cursors`, oldest first. The first time it only remembers where things are, so nothing old is posted. */
export async function readSiteLog(ctx, cursors) {
  const names = Object.keys(SOURCES), args = names.map(n => cursors?.[n]);
  const results = await ctx.db.batch(names.map((n, i) => (args[i] == null
    ? [`SELECT COALESCE(MAX(id),0) top FROM ${SOURCES[n][0]}`] : [`${SOURCES[n][1]} WHERE a.id>? ORDER BY a.id LIMIT ${EACH}`, [args[i]]])));
  const next = {}, entries = [];
  names.forEach((n, i) => {
    const rows = results[i].rows;
    if (args[i] == null) { next[n] = Number(rows[0].top); return; }
    next[n] = rows.length ? Number(rows.at(-1).id) : args[i];
    for (const r of rows) { const e = SOURCES[n][2](r, ctx.config); if (e) entries.push({ ...e, at: Number(r.at) }); }
  });
  return { entries: entries.sort((a, b) => a.at - b.at), cursors: next, changed: names.some(n => next[n] !== cursors?.[n]) };
}

/** Every minute: wakes the live connection up and hands it what happened. Three requests at most. */
export async function feedLog(ctx, env) {
  if (!env.LOG || !/^\d{17,20}$/.test(env.LOG_CHANNEL_ID ?? '')) return;
  const log = env.LOG.get(env.LOG.idFromName('main')), url = 'https://log.internal/';
  const { cursors } = await (await log.fetch(url)).json();
  const news = await readSiteLog(ctx, cursors);
  if (news.changed) await log.fetch(url, { method: 'POST', body: JSON.stringify({ entries: news.entries, cursors: news.cursors }) });
}
