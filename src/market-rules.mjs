/**
 * The market rules message: the short version, a menu that explains one topic at a time, and buttons to the website.
 * The full rules are src/worker/market-rules.mjs in devlounge-web. Change the topics here together with them.
 */
import { UserError } from './util.mjs';
import { banner, COLORS } from './embeds.mjs';

const list = (...lines) => lines.map(l => `- ${l}`).join('\n');

export const TOPICS = {
  post: { label: 'How to post', hint: 'What a listing needs', text: `Type it in our Hiring or For Hire channel, in your own words. Say clearly what you need or offer, and set a real price. The bot turns it into a listing. You can also press **Post a listing** to use the form.\n\n${list(
    '**Looking For Developers:** you want to hire someone', '**For Hire:** you offer your work. A picture of your work helps, but staff check it first')}\n\nEvery listing is checked first. If the automatic check isn’t sure, or there’s a picture, staff look at it. Use \`/listing\` from the DevLounge Network bot to see yours, and take it down when it’s filled. Listings from the form are on our website, under My listings.` },
  buy: { label: 'Hiring someone', hint: 'Before you pay', text: list(
    'Be clear about what you want, your budget and your deadline', 'Agree on the price, the work, revisions and who owns the result **in writing**, before work starts', 'For large jobs, split the payment into milestones', 'Pay on time once the work is delivered as agreed') },
  sell: { label: 'Working for someone', hint: 'Before you take a job', text: list(
    'Only show work that is **yours**', 'Show real prices, and don’t change the deal after someone agrees', 'Deliver what you agreed, or tell the buyer early if something changes', 'Skill roles are checked by staff. Use `/apply` to get one') },
  banned: { label: 'What isn’t allowed', hint: 'These get a listing removed', text: `${list(
    '**Scams and lying:** fake offers, fake portfolios, pretending to be someone else', '**Stolen work:** anything you have no right to sell or show', '**Harmful things:** malware, phishing, exploits, cheats, selling accounts, fake visits or followers, gambling sites', '**Abuse:** harassment, hate speech, sexual content, sharing personal information, spam')}\n\nDiscord’s and Roblox’s own rules apply too.` },
  safe: { label: 'Staying safe', hint: 'Payments and passwords', text: `${list(
    'Never share a **password, cookie or login code** with anyone', 'Don’t share your address, phone number or school', 'Keep proof of every agreement and payment', 'If someone makes you uncomfortable, stop replying and tell staff')}\n\nDeals are between the people who make them. DevLounge doesn’t hold money and can’t guarantee a deal.` },
  report: { label: 'Reports and decisions', hint: 'Something is wrong with a listing', text: list(
    'Press **Report** on the listing. Staff will look at it', 'Don’t send reports you know are false', 'If staff reject your listing, you’re told why. Fix it and post it again', 'If you think staff got it wrong, open a ticket') },
};

const menu = (id, chosen) => ({ type: 1, components: [{ type: 3, custom_id: id, placeholder: 'Pick a topic', options: Object.entries(TOPICS).map(([value, t]) => ({ value, label: t.label, description: t.hint, default: value === chosen })) }] });
const link = (ctx, label, path) => ({ type: 2, style: 5, label, url: `${ctx.config.siteUrl}/marketplace/${path}` });

/** The message `/panel` posts. */
export const marketRulesPanel = ctx => ({
  embeds: [{
    title: 'Market Rules', color: COLORS.ok,
    description: 'Hire Roblox developers, or get hired. Type your listing in our Hiring or For Hire channel, and the bot checks it and posts it for you.',
    fields: [
      { name: 'The rules in short', value: list('Be honest about what you offer, what it costs and what you own', 'No scams, stolen work, malware, harassment or sexual content', 'Never share a password, cookie or login code', 'DevLounge doesn’t handle payments and can’t guarantee a deal') },
      { name: 'Want to know more?', value: 'Pick a topic below. Only you will see the answer. By posting or answering a listing, you agree to the full rules.' },
    ],
    ...banner(ctx, 'market-rules'),
  }],
  components: [menu('mr:open'), { type: 1, components: [{ type: 2, style: 1, label: 'Post a listing', custom_id: 'mr:post' }, link(ctx, 'Read the full rules', 'rules')] }],
});

/** The Post a listing button: which kind, then straight to that form on the website. */
export const marketPost = ctx => ({
  embeds: [{ title: 'Post a listing', color: COLORS.ok, description: '**Looking For Developers:** you want to hire someone.\n**For Hire:** you offer your work. The website form needs a picture of something you made.\n\nType it in our Hiring or For Hire channel, or fill in the form on our website. Every listing is checked first. You can follow one from the form on our website, under My listings.' }],
  components: [{ type: 1, components: [link(ctx, 'Looking For Developers', 'new/lfd'), link(ctx, 'For Hire', 'new/fh'), link(ctx, 'My listings', 'mine')] }],
  allowed_mentions: { parse: [] },
});

/** The first pick opens a private message. Picks in that message change it in place, so they never pile up. */
export function marketTopic(ctx, id) {
  const topic = Object.hasOwn(TOPICS, id) && TOPICS[id];
  if (!topic) throw new UserError('That topic is gone. Pick another one.');
  return { embeds: [{ title: topic.label, description: topic.text, color: COLORS.ok }], components: [menu('mr:next', id), { type: 1, components: [link(ctx, 'Read the full rules', 'rules')] }], allowed_mentions: { parse: [] } };
}
