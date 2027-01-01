/**
 * Draws the member goal banner: the ready-made one in assets/member-goal.gif, with the numbers and the bar added.
 *
 * Only the ribbons on the right move, and every frame after the first repaints just those. So the numbers go on the first
 * frame, and the rest of the file is copied as it is. That takes a few milliseconds.
 */
import { LETTERS } from './goal-letters.mjs';

export const BAR = { x: 66, y: 172, w: 560, h: 16 };
const BLUE = [[108, 196, 255], [28, 128, 240]], WHITE = [255, 255, 255], GREY = [150, 160, 176], TRACK = [38, 44, 56];

const GRAIN = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]].map(r => r.map(v => (v / 15 - 0.5) * 0.1));

/** Reads the pixels of a GIF's picture data. */
function unpack(bytes, at, size) {
  const min = bytes[at++], clear = 1 << min, out = new Uint8Array(size), prefix = new Uint16Array(4096), last = new Uint8Array(4096), stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) last[i] = i;
  let bits = min + 1, next = clear + 2, old = -1, first = 0, n = 0, buffer = 0, have = 0;
  for (let length = bytes[at++]; length; length = bytes[at++]) {
    for (const end = at + length; at < end; at++) {
      buffer |= bytes[at] << have; have += 8;
      while (have >= bits) {
        let code = buffer & ((1 << bits) - 1);
        buffer >>>= bits; have -= bits;
        if (code === clear) { bits = min + 1; next = clear + 2; old = -1; continue; }
        if (code === clear + 1 || n >= size) continue;
        const now = code;
        let s = 0;
        if (code >= next) { stack[s++] = first; code = old; }
        while (code >= clear) { stack[s++] = last[code]; code = prefix[code]; }
        stack[s++] = first = last[code];
        while (s && n < size) out[n++] = stack[--s];
        if (old >= 0 && next < 4096) { prefix[next] = old; last[next++] = first; if (next === 1 << bits && bits < 12) bits++; }
        old = now;
      }
    }
  }
  return { pixels: out, end: at };
}

/** Writes pixels the way a GIF wants them. */
function pack(pixels) {
  const out = [8], clear = 256, table = new Int16Array(4096 * 256).fill(-1), used = [];
  let bits = 9, next = 258, buffer = 0, have = 0, block = [];
  const byte = b => { block.push(b); if (block.length === 255) { out.push(255, ...block); block = []; } };
  const write = code => { buffer |= code << have; have += bits; while (have >= 8) { byte(buffer & 255); buffer >>>= 8; have -= 8; } };
  write(clear);
  let code = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const key = code * 256 + pixels[i];
    if (table[key] >= 0) { code = table[key]; continue; }
    write(code);
    if (next < 4096) {
      table[key] = next; used.push(key);
      if (next++ === 1 << bits) bits++;
    } else {
      write(clear);
      for (const k of used) table[k] = -1;
      used.length = 0; bits = 9; next = 258;
    }
    code = pixels[i];
  }
  write(code); write(257);
  if (have) byte(buffer & 255);
  if (block.length) out.push(block.length, ...block);
  out.push(0);
  return Uint8Array.from(out);
}

/** Takes the ready-made banner apart once, so every drawing after that is quick. */
export function readBanner(bytes) {
  if (String.fromCharCode(...bytes.subarray(0, 6)) !== 'GIF89a' || bytes[10] !== 0x87) throw new Error('not the banner');
  const width = bytes[6] | bytes[7] << 8, height = bytes[8] | bytes[9] << 8;
  let at = 13 + 768;
  while (bytes[at] === 0x21) { at += 2; while (bytes[at]) at += bytes[at] + 1; at++; }
  if (bytes[at] !== 0x2c || bytes[at + 9]) throw new Error('not the banner');
  const { pixels, end } = unpack(bytes, at + 10, width * height);
  return { width, height, palette: bytes.slice(13, 13 + 768), head: bytes.slice(0, at + 10), pixels, tail: bytes.slice(end), near: new Map() };
}

/** The palette's closest color. The last one means "see-through". */
function nearest({ palette, near }, r, g, b) {
  const key = r << 16 | g << 8 | b;
  let best = near.get(key);
  if (best !== undefined) return best;
  for (let i = 0, d = Infinity; i < 255; i++) {
    const a = palette[i * 3] - r, c = palette[i * 3 + 1] - g, e = palette[i * 3 + 2] - b, far = a * a * 2 + c * c * 4 + e * e * 3;
    if (far < d) { d = far; best = i; }
  }
  near.set(key, best);
  return best;
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
function dot(banner, pixels, x, y, color, strength) {
  if (!strength || x < 0 || x >= banner.width || y < 0 || y >= banner.height) return;
  const at = y * banner.width + x, p = pixels[at] * 3;
  pixels[at] = nearest(banner, ...mix([...banner.palette.subarray(p, p + 3)], color, strength));
}

const shapes = new Map();
function shape(size, char) {
  const key = size + char, [width, data] = LETTERS[size].chars[char];
  if (!shapes.has(key)) shapes.set(key, Uint8Array.from(atob(data), c => c.charCodeAt(0)));
  return { width, height: LETTERS[size].height, data: shapes.get(key) };
}
export const widthOf = (size, text) => [...text].reduce((n, c) => n + LETTERS[size].chars[c][0], 0);
/** `color`: one color, or two for top to bottom. */
export function write(banner, pixels, size, text, x, y, color) {
  for (const char of text) {
    const s = shape(size, char), [top, bottom] = LETTERS[size].ink;
    for (let j = 0; j < s.height; j++) {
      const c = Array.isArray(color[0]) ? mix(...color, Math.min(1, Math.max(0, (j - top) / (bottom - top)))) : color;
      for (let i = 0; i < s.width; i++) { const n = j * s.width + i; dot(banner, pixels, x + i, y + j, c, (n & 1 ? s.data[n >> 1] & 15 : s.data[n >> 1] >> 4) / 15); }
    }
    x += s.width;
  }
  return x;
}
/** A bar with round ends. */
function bar(banner, pixels, width, paint) {
  const r = BAR.h / 2;
  for (let j = 0; j < BAR.h; j++) for (let i = 0; i < width; i++) {
    const dx = Math.max(r - i - 0.5, i + 0.5 - (width - r), 0), dy = j + 0.5 - r;
    dot(banner, pixels, BAR.x + i, BAR.y + j, paint(i, j), dx ? Math.min(1, Math.max(0, r + 0.5 - Math.hypot(dx, dy))) : 1);
  }
}

const n = value => Number(value).toLocaleString('en-US');
export const NUMBER_X = { x: 432, y: 82 };
/** The banner with these numbers on it, as a GIF. */
export function drawGoal(banner, count, goal) {
  const pixels = banner.pixels.slice(), full = Math.min(1, count / goal), y = BAR.y + BAR.h + 14;
  write(banner, pixels, 'big', n(count), NUMBER_X.x, NUMBER_X.y, BLUE);
  bar(banner, pixels, BAR.w, () => TRACK);
  if (count > 0) bar(banner, pixels, Math.max(BAR.h, Math.round(BAR.w * full)), (i, j) => mix(...BLUE, Math.min(1, Math.max(0, i / BAR.w + GRAIN[j & 3][i & 3])))); // a little grain hides the steps between the few blues there are
  write(banner, pixels, 'small', n(goal), write(banner, pixels, 'small', 'GOAL ', BAR.x, y, GREY), y, WHITE);
  const left = `${n(Math.max(0, goal - count))} TO GO`;
  write(banner, pixels, 'small', left, BAR.x + BAR.w - widthOf('small', left), y, GREY);
  return join(banner, pixels);
}
export function join(banner, pixels) {
  const data = pack(pixels), out = new Uint8Array(banner.head.length + data.length + banner.tail.length);
  out.set(banner.head); out.set(data, banner.head.length); out.set(banner.tail, banner.head.length + data.length);
  return out;
}
