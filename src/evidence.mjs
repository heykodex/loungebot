/** Evidence intake: only real images from Discord's CDN, and inert http(s) links. */
import { UserError, randomId, sha256 } from './util.mjs';

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
const DISCORD_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** Identifies an image from its bytes and returns its size, or null. Declared types are never trusted. */
export function inspectImage(b) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (at, n) => String.fromCharCode(...b.subarray(at, at + n));
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG' && ascii(12, 4) === 'IHDR')
    return { mime: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  if (b.length >= 10 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a'))
    return { mime: 'image/gif', width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4);
    if (kind === 'VP8 ') return { mime: 'image/webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    if (kind === 'VP8L') { const bits = view.getUint32(21, true); return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
    if (kind === 'VP8X') return { mime: 'image/webp', width: (b[24] | b[25] << 8 | b[26] << 16) + 1, height: (b[27] | b[28] << 8 | b[29] << 16) + 1 };
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { mime: 'image/jpeg', height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
      i += 2 + view.getUint16(i + 2);
    }
  }
  return null;
}

export function parseLink(input) {
  let url;
  try { url = new URL(String(input).trim()); } catch { throw new UserError('The evidence link isn’t a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 1000)
    throw new UserError('Evidence links must be ordinary http or https URLs under 1000 characters.');
  return url.href;
}

async function download(fetcher, attachment) {
  const url = new URL(attachment.url);
  if (url.protocol !== 'https:' || !DISCORD_HOSTS.has(url.hostname)) throw new UserError('Evidence images must be uploaded through Discord.');
  const tooBig = () => new UserError(`Each evidence image must be ${MAX_IMAGE_BYTES / 1048576} MB or smaller.`);
  if (attachment.size > MAX_IMAGE_BYTES) throw tooBig();
  const res = await fetcher(url.href, { redirect: 'manual' });
  if (!res.ok) throw new UserError('I couldn’t download that attachment from Discord. Try uploading it again.');
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > MAX_IMAGE_BYTES) throw tooBig();
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(total);
  chunks.reduce((at, c) => (bytes.set(c, at), at + c.length), 0);
  return bytes;
}

/** Validates everything before anything is stored or any Discord action is taken. */
export async function collectEvidence(ctx, { attachments = [], link, links = [], images = [] }) {
  const items = [];
  const sources = [
    ...await Promise.all(attachments.map(async attachment => ({ attachment, bytes: await download(ctx.fetch, attachment) }))),
    ...images.map(image => {
      if (image.bytes.length > MAX_IMAGE_BYTES) throw new UserError(`Each evidence image must be ${MAX_IMAGE_BYTES / 1048576} MB or smaller.`);
      return { attachment: { filename: image.filename }, bytes: image.bytes };
    }),
  ];
  for (const { attachment, bytes } of sources) {
    const info = inspectImage(bytes);
    if (!info || !info.width || !info.height || info.width * info.height > MAX_PIXELS)
      throw new UserError('Evidence files must be valid PNG, JPEG, GIF or WebP images.');
    const stem = String(attachment.filename || 'evidence').replace(/\.[^.]*$/, '').replace(/[^\w .-]+/g, '_').slice(0, 80) || 'evidence';
    items.push({
      id: randomId(), kind: 'image', url: null, filename: `${stem}.${EXTENSIONS[info.mime]}`,
      mime: info.mime, size: bytes.length, sha256: await sha256(bytes), data: bytes,
    });
  }
  for (const url of [link, ...links].filter(Boolean))
    items.push({ id: randomId(), kind: 'link', url: parseLink(url), filename: null, mime: null, size: null, sha256: null, data: null });
  return items;
}

export const insertEvidence = (recordId, item, userId, now) => [
  `INSERT INTO moderation_evidence (id, record_id, kind, url, filename, mime_type, size_bytes, sha256, data, uploaded_by, created_at)
   VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  [item.id, recordId, item.kind, item.url, item.filename, item.mime, item.size, item.sha256, item.data, userId, now],
];
