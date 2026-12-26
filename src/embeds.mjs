import { formatDuration } from './duration.mjs';
import { modlogUrl } from './util.mjs';

export const COLORS = { warn: 0xf5b82e, mute: 0x0a9bff, ban: 0xff4d6a, note: 0x8b95a7, ok: 0x35d39a, error: 0xff4d6a, info: 0x0a9bff, update: 0x3fe0e8 };
/** A panel's banner: a file in assets/, when PANEL_IMAGES_URL is set. */
export const banner = (ctx, name) => (ctx.config.panelImages ? { image: { url: `${ctx.config.panelImages}/${name}.gif` } } : {});
export const ACTION_LABEL = { warn: 'WARNING', mute: 'MUTE', ban: 'BAN' };

/** Stops user-supplied text from forming masked links, formatting or mentions. */
export const escapeMd = text => String(text).replace(/([\\`*_~|>#\[\]()<:-])/g, '\\$1').replace(/@/g, '@\u200b');
export const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const field = (name, value, inline = false) => ({ name, value: clip(String(value), 1024), inline });
const reasonText = reason => clip(escapeMd(reason), 1024);
const when = ts => `<t:${ts}:F> (<t:${ts}:R>)`;
export const stamp = ts => `${new Date(ts * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;

const branding = config => ({ name: 'LoungeBot · DevLounge Moderation', icon_url: `${config.siteUrl}/assets/apple-touch-icon.png`, url: config.siteUrl });
const DM_TITLE = { warn: 'You have received a warning in DevLounge', mute: 'You have been muted in DevLounge 🔥', ban: 'You have been banned from DevLounge' };

function userFields(record, config) {
  const fields = [field('ACTION', `**${ACTION_LABEL[record.action]}**`), field('Reason', reasonText(record.reason))];
  if (record.action !== 'warn') fields.push(field('Duration', formatDuration(record.duration_seconds, record.action), true));
  if (record.expires_at) fields.push(field('Expires', when(record.expires_at), true));
  fields.push(field('Modlog', `[View Moderation Record](${modlogUrl(config, record.id)})`));
  return fields;
}

/** The notification an affected user receives. Never includes notes or staff-only data. */
export function userNotice(config, record, now) {
  return {
    embeds: [{ author: branding(config), title: DM_TITLE[record.action], color: COLORS[record.action], fields: userFields(record, config), footer: { text: `DevLounge | ${stamp(now)}` } }],
    allowed_mentions: { parse: [] },
  };
}

export function updateNotice(config, record, changed, now) {
  const noun = { warn: 'warning', mute: 'mute', ban: 'ban' }[record.action];
  const lifted = record.status === 'revoked' || record.status === 'expired';
  return {
    embeds: [{
      author: branding(config),
      title: lifted ? `Your DevLounge ${noun} has been lifted` : `Your DevLounge ${noun} was updated`,
      color: lifted ? COLORS.ok : COLORS.update,
      description: `What changed: ${changed.join(', ')}.`,
      fields: userFields(record, config),
      footer: { text: `DevLounge | ${stamp(now)}` },
    }],
    allowed_mentions: { parse: [] },
  };
}

export const retraction = (config, record, now) => ({
  embeds: [{ author: branding(config), title: 'Correction: you were not banned', color: COLORS.info, description: 'A ban notice was sent to you, but the ban did not go through. Please disregard it.', footer: { text: `DevLounge | ${stamp(now)}` } }],
});

export const simple = (title, description, color = COLORS.info, extra = {}) =>
  ({ embeds: [{ title, description, color, ...extra }], components: [], allowed_mentions: { parse: [] } });

export function confirmation(config, record, title, dm) {
  const fields = [
    field('Member', `<@${record.target_discord_id}> (${escapeMd(record.target_username)})`),
    field('Reason', reasonText(record.reason)),
  ];
  if (record.action !== 'warn') fields.push(field('Duration', formatDuration(record.duration_seconds, record.action), true));
  if (record.expires_at) fields.push(field('Expires', when(record.expires_at), true));
  fields.push(field('Modlog', `[Open record](${modlogUrl(config, record.id)})\n\`${record.id}\``));
  if (dm) fields.push(field('Direct message', dm === 'sent' ? 'Delivered' : '⚠️ Could not be delivered. The action still stands.'));
  return simple(title, undefined, COLORS[record.action], { fields, footer: { text: 'DevLounge' } });
}
