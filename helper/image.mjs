/** Draws the welcome, level and leaderboard GIFs: a still layer on top of every frame of a moving background. */
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { fit, line, widthOf } from './text.mjs';

const asset = name => readFileSync(new URL(`./assets/${name}`, import.meta.url));
export const WELCOME = asset('welcome.gif');
const CARD = asset('card.gif'), BOARD = asset('leaderboard.gif');
const MAX_AVATAR = 4_000_000, MAX_WAITING = 8;
const WHITE = '#ffffff', GREY = '#a3b1c2', BLUE = 'url(#blue)';
const DEFS = '<defs><linearGradient id="blue" x2="0" y2="1"><stop stop-color="#6cc8ff"/><stop offset="1" stop-color="#1c86f0"/></linearGradient><linearGradient id="bar"><stop stop-color="#55c1ff"/><stop offset="1" stop-color="#1c78e0"/></linearGradient></defs>';
const n = value => Number(value).toLocaleString('en-US');

// One picture at a time: each uses the whole processor for a few seconds.
let queue = Promise.resolve(), waiting = 0;
function inTurn(work) {
  if (waiting >= MAX_WAITING) return Promise.reject(new Error('too many pictures waiting'));
  waiting++;
  const result = queue.then(work).finally(() => { waiting--; });
  queue = result.catch(() => {});
  return result;
}

async function round(avatar, size) {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`);
  return sharp(avatar).resize(size, size, { fit: 'cover' }).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}

async function draw(background, w, h, svg, faces) {
  const layer = await sharp(Buffer.from(`<svg width="${w}" height="${h}">${DEFS}${svg}</svg>`))
    .composite(await Promise.all(faces.map(async f => ({ input: await round(f.avatar, f.size), left: f.x, top: f.y })))).png().toBuffer();
  return sharp(background, { animated: true }).composite([{ input: layer, tile: true, gravity: 'northwest' }])
    .gif({ reuse: false, effort: 1, dither: 0.6 }).timeout({ seconds: 30 }).toBuffer();
}

const FACE = { x: 1012, y: 200, size: 196 };
const ring = `<circle cx="${FACE.x}" cy="${FACE.y}" r="112" fill="#05070b"/><circle cx="${FACE.x}" cy="${FACE.y}" r="105" fill="none" stroke="${BLUE}" stroke-width="5"/>`;
const card = (background, svg, avatar) => inTurn(() => draw(background, 1200, 400, ring + svg, [{ avatar, size: FACE.size, x: FACE.x - FACE.size / 2, y: FACE.y - FACE.size / 2 }]));
const heading = level => line('LEVEL ', { x: 80, y: 184, size: 84, fill: WHITE, weight: 'black' }) + line(String(level), { x: 80 + widthOf('LEVEL ', 84, 'black'), y: 184, size: 84, fill: BLUE, weight: 'black' });

export const drawWelcome = avatar => card(WELCOME, '', avatar);

export const drawLevelUp = ({ avatar, name, level }) => card(CARD,
  heading(level) + line(fit(`Nice work, ${name}!`, 30, 720), { x: 82, y: 236, size: 30, fill: GREY }) + '<rect x="82" y="262" width="120" height="6" rx="3" fill="url(#bar)"/>', avatar);

export const drawRank = ({ avatar, name, level, into, needed, place }) => card(CARD,
  line(fit(name, 34, 560), { x: 82, y: 98, size: 34, fill: WHITE }) + line(`#${n(place)}`, { x: 96 + widthOf(fit(name, 34, 560), 34), y: 98, size: 34, fill: BLUE, weight: 'black' })
  + heading(level)
  + `<rect x="82" y="216" width="640" height="22" rx="11" fill="#1d2632"/><rect x="82" y="216" width="${Math.max(22, Math.round(640 * into / needed))}" height="22" rx="11" fill="url(#bar)"/>`
  + line(`${n(into)} / ${n(needed)} XP`, { x: 82, y: 276, size: 26, fill: GREY }), avatar);

const MEDALS = ['#ffd257', '#d3dce6', '#e59a5b'];
/** `people`: up to ten of { avatar, name, level, place }, best first. */
export const drawLeaderboard = ({ people, page, pages }) => inTurn(() => {
  let svg = line('LEADER', { x: 36, y: 74, size: 52, fill: WHITE, weight: 'black' }) + line('BOARD', { x: 36 + widthOf('LEADER', 52, 'black'), y: 74, size: 52, fill: BLUE, weight: 'black' });
  if (pages > 1) svg += line(`${n(page)} / ${n(pages)}`, { x: 766, y: 66, size: 24, fill: GREY, align: 'right' });
  const faces = [];
  svg += `<rect x="32" y="98" width="736" height="${people.length * 56 + 4}" rx="18" fill="#070a10" fill-opacity=".8"/>`;
  people.forEach((p, i) => {
    const y = 102 + i * 56, name = fit(p.name, 26, 420);
    if (i) svg += `<rect x="52" y="${y - 3}" width="696" height="1" fill="#ffffff" fill-opacity=".08"/>`;
    svg += line(String(p.place), { x: 63, y: y + 34, size: p.place > 999 ? 17 : p.place > 99 ? 22 : 26, fill: MEDALS[p.place - 1] ?? GREY, weight: 'black', align: 'center' })
      + `<circle cx="116" cy="${y + 25}" r="21" fill="${MEDALS[p.place - 1] ?? '#2b3a4d'}"/>`
      + line(name, { x: 152, y: y + 34, size: 26, fill: WHITE })
      + line(`Level ${p.level}`, { x: 748, y: y + 34, size: 24, fill: '#7cc8ff', align: 'right' });
    faces.push({ avatar: p.avatar, size: 38, x: 97, y: y + 6 });
  });
  return draw(BOARD, 800, 680, svg, faces);
});

export async function fetchAvatar(url, fetcher = fetch) {
  if (new URL(url).hostname !== 'cdn.discordapp.com') throw new Error('not a Discord avatar');
  const res = await fetcher(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (!res.ok) throw new Error(`avatar ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_AVATAR) throw new Error('avatar too large');
  return bytes;
}
