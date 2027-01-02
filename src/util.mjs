export const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
/** 128 bits from the platform CSPRNG. Used for every public identifier and token. */
export const randomId = (bytes = 16) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async data => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data));

/** An error whose message is safe to show to the person who caused it. */
export class UserError extends Error {}

export const RECORD_ID = /^[a-f0-9]{32}$/;
/** Accepts a bare modlog id or a pasted modlog URL. */
export const parseModlogId = input => {
  const id = String(input).trim().replace(/[<>]/g, '').replace(/\/+$/, '').split('/').pop().toLowerCase();
  if (!RECORD_ID.test(id)) throw new UserError('That isn’t a modlog ID. Paste the ID or the modlog link.');
  return id;
};
export const modlogUrl = (config, id) => `${config.siteUrl}/modlogs/${id}`;

/** The code in a Discord invite link, or undefined when it isn't one. */
export const inviteCode = input => String(input ?? '').trim().match(/^<?(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([\w-]{2,100})\/?(?:\?\S*)?>?$/i)?.[1];

/** What the banners look like now. Change it with new banners, and the bot puts them on its posted panels and member goal. */
export const LOOK = 'wall-2';
