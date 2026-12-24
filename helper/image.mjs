/** Draws someone's avatar into every frame of the welcome GIF. */
import sharp from 'sharp';

const W = 1200, H = 400, SIZE = 196, X = 1012, Y = 200, R = SIZE / 2, MAX_AVATAR = 4_000_000;
const ring = Buffer.from(`<svg width="${W}" height="${H}"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#5cc0ff"/><stop offset="1" stop-color="#1878dc"/></linearGradient></defs>
  <circle cx="${X}" cy="${Y}" r="${R + 14}" fill="#05070b"/><circle cx="${X}" cy="${Y}" r="${R + 7}" fill="none" stroke="url(#g)" stroke-width="5"/></svg>`);
const circle = Buffer.from(`<svg width="${SIZE}" height="${SIZE}"><circle cx="${R}" cy="${R}" r="${R}"/></svg>`);

export async function drawWelcome(base, avatar) {
  const face = await sharp(avatar).resize(SIZE, SIZE, { fit: 'cover' }).ensureAlpha().composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer();
  const layer = await sharp(ring).composite([{ input: face, left: X - R, top: Y - R }]).png().toBuffer();
  return sharp(base, { animated: true }).composite([{ input: layer, tile: true, gravity: 'northwest' }])
    .gif({ reuse: false, effort: 1, dither: 0.6 }).timeout({ seconds: 30 }).toBuffer();
}

export async function fetchAvatar(url, fetcher = fetch) {
  if (new URL(url).hostname !== 'cdn.discordapp.com') throw new Error('not a Discord avatar');
  const res = await fetcher(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (!res.ok) throw new Error(`avatar ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_AVATAR) throw new Error('avatar too large');
  return bytes;
}
