/**
 * Tickets from Discord: pick what it's about, fill in the form, and the website opens the ticket. The chat is on the website.
 * The questions are the same as src/worker/tickets-data.mjs in devlounge-web, which checks every answer. Change both together.
 */
import { UserError } from './util.mjs';
import { COLORS, clip, escapeMd } from './embeds.mjs';
import { web } from './marketplace.mjs';

const short = (id, label, hint, extra = {}) => ({ id, label, hint, size: [2, 150], ...extra });
const long = (id, label, hint, extra = {}) => ({ id, label, hint, long: true, size: [10, 1500], ...extra });
const optional = { optional: true };

export const CATEGORIES = {
  help: { label: 'General help', about: 'Questions, roles, or something that isn’t working', emoji: '💬', fields: [
    short('subject', 'What do you need help with?', 'My Verified role is missing'), long('details', 'Tell us more', 'What happened, and what have you tried?')] },
  scam: { label: 'Report a scam', about: 'Someone scammed you, or tried to', emoji: '🚨', fields: [
    short('who', 'Who was it?', 'Their username, and Discord ID if you have it'), long('what', 'What happened?', 'Start from the first message and include dates'),
    short('lost', 'What did you lose?', 'Robux, money, an account, or nothing', optional), long('proof', 'Links to proof', 'Message links, listings or profiles', { ...optional, size: [3, 1000] })] },
  report: { label: 'Report a member', about: 'Someone is breaking the rules', emoji: '⚠️', fields: [
    short('who', 'Who are you reporting?', 'Their username, and Discord ID if you have it'), long('what', 'What did they do?', 'Tell us what happened'),
    long('proof', 'Message links', 'Right-click a message and copy its link', { ...optional, size: [3, 1000] })] },
  market: { label: 'Marketplace', about: 'Help with a listing, a review or a deal', emoji: '🛒', fields: [
    short('subject', 'What is it about?', 'A listing ID such as MK-1234ABCD, or a short title'), long('details', 'What happened?', 'Tell us what you need')] },
  partner: { label: 'Partnership', about: 'Partner your server with DevLounge', emoji: '🤝', fields: [
    short('server', 'Server name', 'Your server'), short('invite', 'Permanent invite link', 'https://discord.gg/…', { size: [5, 150] }),
    short('members', 'How many members, and how active?', '800 members, about 60 chat every day'), long('about', 'What is your server about?', 'Who it’s for, and who runs it'),
    long('why', 'Why do you want to partner?', 'What would both servers get out of it?')] },
  staff: { label: 'Report a staff member', about: 'Only administrators and founders can read these', emoji: '🔒', fields: [
    short('who', 'Which staff member?', 'Their username'), long('what', 'What happened?', 'Tell us what they did, and when'), long('proof', 'Links to proof', 'Message links', { ...optional, size: [3, 1000] })] },
};
const category = id => {
  if (!Object.hasOwn(CATEGORIES, id ?? '')) throw new UserError('That kind of ticket is gone. Pick another one.');
  return CATEGORIES[id];
};
const button = (label, url) => ({ type: 1, components: [{ type: 2, style: 5, label, url }] });

/** The Open a ticket button: a private menu, fresh every time. */
export const ticketPicker = () => ({
  embeds: [{ title: 'What is it about?', description: 'Pick one and a short form opens.', color: COLORS.info }],
  components: [{ type: 1, components: [{ type: 3, custom_id: 'tk:pick', placeholder: 'Pick a type', options: Object.entries(CATEGORIES).map(([value, c]) => ({ value, label: c.label, description: c.about, emoji: { name: c.emoji } })) }] }],
  allowed_mentions: { parse: [] },
});

export function ticketModal(id) {
  if (!Object.hasOwn(CATEGORIES, id ?? '')) return { type: 4, data: { flags: 64, content: 'That button is out of date.' } };
  const c = CATEGORIES[id];
  return { type: 9, data: { custom_id: `tk:form:${id}`, title: c.label, components: c.fields.map(f => ({ type: 1, components: [{
    type: 4, custom_id: f.id, style: f.long ? 2 : 1, label: f.label, placeholder: f.hint, min_length: f.size[0], max_length: f.size[1], required: !f.optional }] })) } };
}

export async function submitTicket(ctx, interaction) {
  const id = interaction.data.custom_id.split(':')[2], c = category(id), user = interaction.member.user;
  const answers = Object.fromEntries((interaction.data.components ?? []).flatMap(r => r.components ?? []).filter(x => x.value?.trim()).map(x => [x.custom_id, x.value]));
  try {
    const ticket = await web(ctx, { action: 'create', userId: user.id, username: user.username, category: id, answers }, '/internal/tickets');
    return {
      embeds: [{ title: 'Ticket opened', color: COLORS.ok, description: `**${c.label}**\nStaff will answer on our website, and I’ll send you a message when they do. You can add pictures there too.`, footer: { text: ticket.id } }],
      components: [button('Open the chat', ticket.url)], allowed_mentions: { parse: [] },
    };
  } catch (e) {
    if (!(e instanceof UserError)) throw e; // give back what they typed, so nobody has to write it twice
    return {
      embeds: [{ title: 'Your ticket wasn’t opened', color: COLORS.error, description: e.message,
        fields: c.fields.filter(f => answers[f.id]).map(f => ({ name: f.label, value: clip(escapeMd(answers[f.id]), 900) })) }],
      components: [button('Your tickets', `${ctx.config.siteUrl}/tickets`)], allowed_mentions: { parse: [] },
    };
  }
}
