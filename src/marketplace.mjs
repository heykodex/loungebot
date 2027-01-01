/**
 * Marketplace in Discord. The DevLounge bot keeps no marketplace data: every command and button asks the website's signed API, so
 * the website and Discord always show the same listings, queue positions and permissions. Who is asking comes from Discord's
 * signed interaction; permission for staff actions is re-checked by the website from the person's live roles.
 */
import { UserError, hex } from './util.mjs';
import { simple, COLORS, clip, escapeMd } from './embeds.mjs';

const POST_ID = /^MK-[A-HJ-NP-Z2-9]{8}$/;
export const MARKET_COMMANDS = new Set(['apply']);

async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
/** One signed request to the website. A site that's down or unconfigured is explained, never silently ignored. */
export async function web(ctx, body, path = '/internal/marketplace') {
  if (!ctx.config.staffApiSecret) throw new UserError('This isn’t connected to the website yet. Tell staff.');
  const raw = JSON.stringify(body), ts = ctx.now();
  let res;
  try {
    res = await ctx.fetch(`${ctx.config.siteUrl}${path}`, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-staff-timestamp': String(ts), 'x-staff-signature': await sign(ctx.config.staffApiSecret, `${ts}.${raw}`) } });
  } catch { throw new UserError('The website couldn’t be reached. Try again in a minute.'); }
  const out = await res.json().catch(() => null);
  if (!out) throw new UserError('The website didn’t answer properly. Try again in a minute.');
  if (!out.ok) throw new UserError(out.error ?? 'That didn’t work.');
  return out;
}

const link = (ctx, path, label) => ({ type: 2, style: 5, label, url: `${ctx.config.siteUrl}${path}` });
const BLUE = COLORS.info;

/** Only skill roles. Listings have their own commands on the DevLounge Network bot, so people never see the same thing twice. */
export function runMarketCommand(ctx) {
  return { embeds: [{ title: 'Apply for a skill role', description: 'Skill roles show your verified skills on For Hire listings. Apply on the website with your work examples and proof of ownership. You can also see how your applications are going there.', color: BLUE }], components: [{ type: 1, components: [link(ctx, '/marketplace/skill', 'Apply for a skill role'), link(ctx, '/marketplace/mine', 'My applications')] }] };
}

export const isMarket = interaction => (interaction.type === 2 && MARKET_COMMANDS.has(interaction.data?.name)) || ([3, 5].includes(interaction.type) && /^mk:/.test(interaction.data?.custom_id ?? ''));

/** The Report button opens a form. Nothing is sent until it's submitted. */
export const reportModal = postId => ({ type: 9, data: { custom_id: `mk:reportmodal:${postId}`, title: 'Report this listing', components: [{ type: 1, components: [{ type: 4, custom_id: 'reason', style: 2, label: 'What’s wrong with it?', min_length: 5, max_length: 1000, required: true }] }] } });

export async function runMarketComponent(ctx, interaction) {
  const [, action, id] = interaction.data.custom_id.split(':'), user = interaction.member.user;
  if (!POST_ID.test(id ?? '')) throw new UserError('That button is out of date.');
  if (action === 'contact') {
    const p = await web(ctx, { action: 'contact', userId: user.id, postId: id });
    return { embeds: [{ title: 'Contact', description: `Message <@${p.userId}> (${escapeMd(p.username)}) about “${escapeMd(clip(p.title, 100))}”.\nAgree the details before paying anyone, and don’t pay outside what you’ve agreed.`, color: BLUE }], allowed_mentions: { parse: [] } };
  }
  if (action === 'remove') {
    const res = await web(ctx, { action: 'remove', userId: user.id, postId: id });
    return simple('Listing deleted', res.discord ? `${id} was removed from the website and this message was updated.` : `${id} was removed from the website, but this message couldn’t be updated.`, COLORS.ok);
  }
  throw new UserError('That button is out of date.');
}

export async function runMarketModal(ctx, interaction) {
  const [, action, id] = interaction.data.custom_id.split(':'), user = interaction.member.user;
  if (action !== 'reportmodal' || !POST_ID.test(id ?? '')) throw new UserError('That form is out of date.');
  const reason = interaction.data.components?.flatMap(r => r.components ?? []).find(c => c.custom_id === 'reason')?.value ?? '';
  const res = await web(ctx, { action: 'report', userId: user.id, username: user.username, postId: id, reason });
  return simple(res.already ? 'Already reported' : 'Report sent', res.already ? 'You’ve already reported this listing. Staff will look at it.' : 'Thanks. Marketplace Staff will look at this listing.', COLORS.ok);
}
