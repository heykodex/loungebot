/** Text as shapes, so cards look the same on every computer, whichever fonts it has. The letters are Nunito Sans (OFL). */
import { readFileSync } from 'node:fs';

const LETTERS = JSON.parse(readFileSync(new URL('./assets/letters.json', import.meta.url), 'utf8'));
const known = c => c in LETTERS.bold;

export const widthOf = (text, size, weight = 'bold') => [...text].reduce((sum, c) => sum + (LETTERS[weight][c]?.[0] ?? 0), 0) * size / 1000;

/** One line of text as SVG. `y` is the baseline. */
export function line(text, { x, y, size, fill, weight = 'bold', align = 'left' }) {
  const start = x - { left: 0, center: 0.5, right: 1 }[align] * widthOf(text, size, weight);
  let at = 0, shapes = '';
  for (const c of text) {
    const [advance, path] = LETTERS[weight][c] ?? [0, ''];
    if (path) shapes += `<path transform="translate(${at})" d="${path}"/>`;
    at += advance;
  }
  return `<g fill="${fill}" transform="translate(${start} ${y}) scale(${size / 1000})">${shapes}</g>`;
}

export function fit(text, size, width, weight) {
  if (widthOf(text, size, weight) <= width) return text;
  const chars = [...text];
  while (chars.length && widthOf(`${chars.join('')}...`, size, weight) > width) chars.pop();
  return `${chars.join('').trimEnd()}...`;
}

/** Someone's display name without emoji. If it uses letters the font doesn't have, their username, which is always plain. */
export function plainName(displayName, username) {
  const name = displayName.normalize('NFKC').replace(/[[\p{Extended_Pictographic}\p{Emoji_Component}]--[0-9#*]]|[\p{Cf}\p{Co}]/gv, '').replace(/\s+/g, ' ').trim();
  return name && [...name].every(known) && /[\p{L}\p{N}]/u.test(name) ? name : [...username].filter(known).join('');
}
