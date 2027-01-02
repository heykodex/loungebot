/** The server's fixed messages: info, scam awareness, partners, Ceazy, RoSchool, tickets and the market rules (/panel), and verification (/verifymessage). */
import { UserError, inviteCode } from './util.mjs';
import { simple, banner, COLORS } from './embeds.mjs';
import { marketRulesPanel } from './market-rules.mjs';
import { GUIDES } from './guides.mjs';

const list = (...lines) => lines.map(l => `- ${l}`).join('\n');
const row = (...components) => ({ type: 1, components });
const link = (ctx, label, path) => ({ type: 2, style: 5, label, url: path.startsWith('https:') ? path : `${ctx.config.siteUrl}${path}` });
const menu = (id, placeholder, topics, chosen) => row({ type: 3, custom_id: id, placeholder, options: Object.entries(topics).map(([value, t]) => ({ value, label: t.label, description: t.hint, default: value === chosen })) });
const press = (label, custom_id, style = 1) => ({ type: 2, style, label, custom_id });

// --- Info --------------------------------------------------------------------------------------------------------
export const WEBSITE = {
  network: { label: 'DevLounge Network', hint: 'One post, many servers', text: 'Post a listing once, and share it with other Roblox developer servers. You choose if yours is shared, and each server’s own staff decide what gets posted there.\n\nRun a developer server? You can ask to join.', links: [['See the Network Tree', '/network'], ['Network Policy', '/network-policy']] },
  market: { label: 'Marketplace', hint: 'Hire developers, or get hired', text: 'Type what you need or what you offer in our Hiring or For Hire channel, or post it on the website. Say what the work is and give a real price. Every listing is checked before it’s posted.', links: [['Browse listings', '/marketplace'], ['Post a listing', '/marketplace/new']] },
  portfolios: { label: 'Portfolios', hint: 'Show your work', text: 'Make a page with your best projects, and look at what other developers have made. Staff check each project before it goes live.', links: [['Make your portfolio', '/portfolios/mine'], ['Browse portfolios', '/portfolios']] },
  match: { label: 'Find a match', hint: 'People to build with', text: 'Say what you do and who you’re looking for in your portfolio, and we show you people who fit. You only connect if you both say yes.', links: [['Find a match', '/portfolios/matches']] },
  skills: { label: 'Skill roles', hint: 'Show what you’re good at', text: 'Send examples of your work and staff review them. Your role shows here and on your For Hire listings. There are three tiers: Starter, Evolving and Master.', links: [['Apply for a skill role', '/marketplace/skill']] },
  tickets: { label: 'Tickets', hint: 'Talk to staff in private', text: 'Ask a question, report someone or apply to partner. You chat with staff on the website, and I message you when they reply.', links: [['Open a ticket', '/tickets']] },
  scams: { label: 'Scam Awareness', hint: 'Spot scams, and what to do after one', text: 'The scams developers run into, how to spot them, videos, and what to do first if one got you.', links: [['Read the guide', '/scams']] },
  appeals: { label: 'Appeals', hint: 'Warned, muted or banned?', text: 'If you think a warning, mute or ban was a mistake, tell the moderators why. You can follow your appeal and reply there.', links: [['Appeal', 'appeal']] },
  account: { label: 'Your account', hint: 'Your history, connections and prizes', text: 'Sign in with Discord to see your own moderation history, your connections and the prizes you’ve won.', links: [['My history', '/history'], ['Connections', '/connections'], ['Inventory', '/inventory']] },
};
export function infoTopic(ctx, id) {
  const t = Object.hasOwn(WEBSITE, id ?? '') && WEBSITE[id];
  if (!t) throw new UserError('That part is gone. Pick another one.');
  const appeal = `https://appeal.${new URL(ctx.config.siteUrl).hostname}`;
  return { embeds: [{ title: t.label, description: t.text, color: COLORS.info }], components: [menu('in:next', 'See what DevLounge has', WEBSITE, id), row(...t.links.map(([label, path]) => link(ctx, label, path === 'appeal' ? appeal : path)))], allowed_mentions: { parse: [] } };
}

/** A channel by its plain name, whatever emoji or divider is around it. */
const find = (channels, ...names) => { const c = names.map(name => channels.find(x => [0, 5].includes(x.type) && x.name.toLowerCase().replace(/[^a-z-]/g, '').replace(/^-+|-+$/g, '') === name)).find(Boolean); return c && `<#${c.id}>`; };
const mention = (channels, ...names) => find(channels, ...names) ?? `**#${names[0]}**`;

async function info(ctx) {
  const channels = await ctx.discord.getChannels(ctx.config.guildId).catch(() => []), roles = find(channels, 'roles');
  const start = [`Read ${mention(channels, 'rules')}`, `[Verify your account](${ctx.config.verifyUrl})`, roles && `Pick your roles in ${roles}`, `Say hi in ${mention(channels, 'chat', 'general')}`].filter(Boolean);
  return {
    embeds: [{
      title: 'Welcome to DevLounge', color: COLORS.info,
      description: 'A community for Roblox developers, from scripters and builders to people who are still learning.',
      fields: [
        { name: 'DevLounge Network', value: 'Post a listing once, and share it with other Roblox developer servers. Pick it below to see how.' },
        { name: 'Hire or get hired', value: `Type what you need in ${mention(channels, 'hiring')}, or what you offer in ${mention(channels, 'for-hire')}. It’s checked, then posted as a listing.` },
        { name: 'Find people to build with', value: `[Matchmaking](${ctx.config.siteUrl}/portfolios/matches) shows you people who fit, and why. You only connect if you both say yes.` },
        { name: 'Getting started', value: start.map((s, i) => `${i + 1}. ${s}`).join('\n') },
        { name: 'Want to know more?', value: 'Pick a part below to see what it does. Only you will see the answer.' },
      ],
      ...banner(ctx, 'info'),
    }],
    components: [menu('in:open', 'See what DevLounge has', WEBSITE), row(press('Open a ticket', 'tk:start'), link(ctx, 'Open the website', '/'))],
  };
}

// --- Scam awareness ----------------------------------------------------------------------------------------------
export const SCAMS = {
  task: { label: 'Fake test tasks', hint: '“Build this first, then I’ll hire you”', text: 'They ask for a “test” before hiring you, keep the work and never answer again.', tip: 'Keep tests tiny, or ask to be paid for them. Show your portfolio instead.' },
  payment: { label: 'No payment, or a fake one', hint: 'Ghosting and edited receipts', text: 'They take the file and disappear, or send a picture of a payment that never happened.', tip: 'Agree on milestones, and look in your own account for the money. Send previews until you’re paid.' },
  game: { label: '“Can you try my game?”', hint: 'A file that steals your accounts', text: 'A friend or stranger sends a download. Opening it steals your Discord and Roblox logins. If it came from a friend, their account may be stolen.', tip: 'Never run a program someone sends you. Real Roblox games open on roblox.com.' },
  cookie: { label: 'Cookies, HAR files and code', hint: 'Tricks that hand over your login', text: 'They want a “HAR file” for a render, ask you to paste code in your browser, or tell you to install an extension. That can give them your account even with 2-step verification on.', tip: 'Never send those files or paste code you were sent.' },
  login: { label: 'Fake logins and QR codes', hint: '“Verify here”', text: 'A page that looks like Roblox or Discord asks for your password, or a bot wants you to scan a QR code.', tip: 'Read the address before you type. Never scan a Discord QR code someone sent you, because it logs them in as you.' },
  staff: { label: 'Pretending to be staff', hint: '“Your account is in trouble”', text: 'Someone says they’re from DevLounge, Roblox or Discord and that you need to act right now.', tip: 'Staff never ask for a password, code, cookie or payment. Check their roles in this server, not their name or picture.' },
};
export function scamTopic(ctx, id) {
  const t = Object.hasOwn(SCAMS, id ?? '') && SCAMS[id];
  if (!t) throw new UserError('That one is gone. Pick another one.');
  return { embeds: [{ title: t.label, description: t.text, fields: [{ name: 'What to do', value: t.tip }], color: COLORS.error }], components: [menu('sc:next', 'Pick a scam', SCAMS, id), row(link(ctx, 'Read the full guide', '/scams'))], allowed_mentions: { parse: [] } };
}
const scams = ctx => ({
  embeds: [{
    title: 'Scam Awareness', color: COLORS.error, description: 'Scammers go after developers. Slow down, and check before you click, pay or send anything.',
    fields: [
      { name: 'Stop if someone', value: list('Rushes you, or wants to move to another app right away', 'Asks you to run a file, plugin, extension or piece of code', 'Wants a password, cookie, QR scan or login code', 'Offers far more than the job is worth') },
      { name: 'Already happened?', value: 'Stop talking to them, take screenshots of everything, and press **Report a scam**. If you opened a file or gave away a login, read the guide first. It tells you what to do right now.' },
      { name: 'Common scams', value: 'Pick one below to see how it works. Only you will see the answer.' },
    ],
    ...banner(ctx, 'scam-awareness'),
  }],
  components: [menu('sc:open', 'Pick a scam', SCAMS), row(link(ctx, 'Full guide and videos', '/scams'), press('Report a scam', 'tk:new:scam', 4))],
});

// --- Partners and tickets ----------------------------------------------------------------------------------------
const partner = ctx => ({
  embeds: [{
    title: 'Partner with DevLounge', color: COLORS.info, description: 'We partner with active, well-run communities that our members would like too.',
    fields: [
      { name: 'What we look for', value: list('An active, friendly community', 'Clear rules, and a team that moderates', 'Follows Discord’s Terms of Service', 'Not made for spam, scams or advertising') },
      { name: 'What you get', value: list('Your own partner post here', 'More people finding your server', 'Events and projects together') },
      { name: 'As a partner', value: list('Post about DevLounge in your server too', 'Tell us if your invite, name or owner changes', 'Don’t advertise in our chats or DMs') },
      { name: 'How to apply', value: 'Press the button and tell us about your server. Staff answer in a private ticket. Meeting the list doesn’t mean we’ll always say yes, and we can end a partnership if something goes wrong.' },
    ],
    ...banner(ctx, 'partner'),
  }],
  components: [row(press('Apply to partner', 'tk:new:partner'))],
});
/** Checks an invite before it goes on a panel. Whoever posts gives it, because partner links must not be in this public code. */
async function inviteTo(ctx, name, input) {
  const code = inviteCode(input);
  if (!code || code.length > 90) throw new UserError(`Paste the ${name} invite link in \`invite\`, such as \`https://discord.gg/example\`.`);
  const found = await ctx.discord.getInvite(code);
  if (!found?.guild) throw new UserError(`That invite doesn’t work. Ask ${name} for a new one that never expires.`);
  if (found.guild.id === ctx.config.guildId) throw new UserError(`That invite is for DevLounge. Paste the one from ${name}.`);
  if (found.expires_at) throw new UserError(`That invite stops working later. Ask ${name} for one that never expires.`);
  return code;
}
async function ceazy(ctx, { invite }) {
  const code = await inviteTo(ctx, 'Ceazy', invite);
  return {
    embeds: [{
      title: 'Need something custom made?', color: 0x7681fb, description: 'Ceazy is our development partner. They’re a studio that takes custom orders, so you can hand your project to a team.',
      fields: [
        { name: 'How to order', value: '1. Press **Join Ceazy**\n2. Open a development ticket in their server\n3. Tell them what you need, and they’ll send you a price' },
        { name: 'Good to know', value: 'Ceazy handles the orders, payments and support in their own server. DevLounge earns a share when you order through this button.' },
      ],
      footer: { text: 'Agree on the price and what you’ll get before you pay.' },
      ...banner(ctx, 'ceazy'),
    }],
    // Discord only colours buttons that answer, never ones that open a link. So this one carries the invite and answers with it.
    components: [row(press('Join Ceazy', `cz:join:${code}`))],
  };
}
async function roschool(ctx, { invite }) {
  const code = await inviteTo(ctx, 'RoSchool', invite);
  return {
    embeds: [{
      title: 'Want to learn Roblox development?', color: 0xffc91f, description: 'RoSchool is our affiliate. They teach scripting, building, animation and more in their own server.',
      fields: [
        { name: '🎓 Free classes', value: '- **Animation Revival**: animate in Blender, for beginners\n- **Visual Arts Effect**: make better VFX in Roblox Studio\n- **Sound Empire**: learn music theory and improve your sounds' },
        { name: '💳 Paid classes', value: '- **Scripting Classes**: learn to script for the first time, in Lua, JavaScript and more\n- **Building Broad**: build better in Roblox Studio, with plugins and more\n- **Modeling**\n- **Graphics**' },
        { name: '📖 Start here', value: 'New to this? Pick a topic below to read a free beginner guide from RoSchool. Only you will see it.' },
        { name: 'Want to learn more?', value: 'Press **More Courses** to get your invite to RoSchool.' },
      ],
      footer: { text: 'RoSchool runs the classes and payments. Check the price with them before you pay.' },
      ...banner(ctx, 'roschool'),
    }],
    components: [menu(`rs:open:${code}`, 'Pick a topic', GUIDES), row(press('More Courses', `rs:join:${code}`))],
  };
}
/** One of RoSchool's guides. The menu carries their invite, so More Courses works there too. */
export function guideTopic(customId, id) {
  const g = Object.hasOwn(GUIDES, id ?? '') && GUIDES[id], code = customId.split(':')[2];
  if (!g) throw new UserError('That guide is gone. Pick another one.');
  return {
    embeds: [{ title: `${g.label} for beginners`, description: g.intro, color: 0xffc91f, fields: g.parts.map(([name, value]) => ({ name, value })), footer: { text: 'Provided by RoSchool, refined for DevLounge' } }],
    components: [menu(`rs:next:${code}`, 'Pick a topic', GUIDES, id), row(press('More Courses', `rs:join:${code}`))], allowed_mentions: { parse: [] },
  };
}
/** The private answer to Join Ceazy and More Courses. Discord shows the invite as a card with its own join button. */
const INVITES = { cz: 'Ceazy', rs: 'RoSchool' };
export function partnerInvite(id) {
  const [who, , code] = id.split(':');
  return { content: `Here’s your invite to ${INVITES[who]}:\nhttps://discord.gg/${code}`, allowed_mentions: { parse: [] } };
}
const tickets = ctx => ({
  embeds: [{
    title: 'Need staff?', color: COLORS.info, description: 'Open a ticket and talk to staff in private.',
    fields: [{ name: 'How it works', value: '1. Press **Open a ticket** and pick what it’s about\n2. Fill in the short form\n3. Chat with staff on our website. I message you here when they reply' }, { name: 'Warned, muted or banned?', value: `Appeals have [their own page](https://appeal.${new URL(ctx.config.siteUrl).hostname}).` }],
    footer: { text: 'Staff never ask for your password, cookie or login code.' },
    ...banner(ctx, 'tickets'),
  }],
  components: [row(press('Open a ticket', 'tk:start'), link(ctx, 'Your tickets', '/tickets'))],
});

/** Posted with /verifymessage. */
export const verifyPanel = ctx => ({
  embeds: [{
    title: 'Verify your account', color: COLORS.info, description: 'Show us you’re a real person, so DevLounge stays safe for everyone.',
    fields: [
      { name: 'How it works', value: '1. Press **Verify**\n2. Log in with Discord\n3. Follow the steps on the page' },
      { name: 'What we see', value: `Your Discord ID, username and avatar, the Roblox account you linked with Bloxlink, and your IP address and browser, so we can spot alt accounts. We never see your password. [Privacy Policy](${ctx.config.siteUrl}/privacy)` },
    ],
    footer: { text: 'Staff never ask for your password, cookie or login code.' },
    ...banner(ctx, 'verify'),
  }],
  components: [row(link(ctx, 'Verify', ctx.config.verifyUrl), press('Get help', 'tk:start', 2))],
});

export const PANELS = {
  info: { name: 'Info', make: info }, scams: { name: 'Scam awareness', make: scams }, partner: { name: 'Partner info', make: partner }, ceazy: { name: 'Ceazy', make: ceazy }, roschool: { name: 'RoSchool', make: roschool },
  tickets: { name: 'Tickets', make: tickets }, market: { name: 'Market rules', make: marketRulesPanel },
};
/** Posts a message with its banner uploaded. From a link, Discord sometimes leaves the picture out without saying so. If the file can't be read, the link is still there. */
export async function sendPanel(ctx, channel, payload) {
  const [body, file] = await upload(ctx, payload);
  await ctx.discord.send(channel, body, file);
}
/** The message with its banner as a file, and that file. */
export async function upload(ctx, payload) {
  const link = payload.embeds[0].image?.url, res = link && await ctx.fetch(link).catch(() => null), data = res?.ok && await res.blob().catch(() => null);
  const name = link?.split('/').pop(), file = data ? { name, data } : undefined, [first, ...rest] = payload.embeds;
  if (link && !file) console.error('banner not loaded', link, res?.status);
  return [{ ...payload, ...(file && { embeds: [{ ...first, image: { url: `attachment://${name}` } }, ...rest] }), allowed_mentions: { parse: [] } }, file];
}
export async function postPanel(ctx, id, channel, options = {}) {
  if (!Object.hasOwn(PANELS, id ?? '')) throw new UserError('Pick which message to post.');
  await sendPanel(ctx, channel, await PANELS[id].make(ctx, options));
  return simple(`${PANELS[id].name} posted`, `Posted in <#${channel}>. You can delete the old one now.`, COLORS.ok);
}
