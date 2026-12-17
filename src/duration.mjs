import { UserError } from './util.mjs';

const UNITS = { m: 60, h: 3600, d: 86400, w: 604800 };
export const MAX_MUTE = 28 * 86400; // Discord's timeout ceiling
export const MAX_BAN = 1825 * 86400;

/** "1h", "3d", "1d12h" -> seconds. "perm" (bans only) -> null. */
export function parseDuration(input, action) {
  const text = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (text === 'perm' || text === 'permanent') {
    if (action !== 'ban') throw new UserError('Only bans can be permanent. Mutes need a length such as `7d`.');
    return null;
  }
  if (!/^(\d{1,6}[mhdw])+$/.test(text)) throw new UserError('Durations look like `30m`, `1h`, `3d`, `2w`' + (action === 'ban' ? ' or `perm`.' : '.'));
  const seconds = [...text.matchAll(/(\d+)([mhdw])/g)].reduce((sum, [, n, unit]) => sum + Number(n) * UNITS[unit], 0);
  if (seconds < 60) throw new UserError('The duration must be at least one minute.');
  if (action === 'mute' && seconds > MAX_MUTE) throw new UserError('Discord limits mutes to 28 days.');
  if (action === 'ban' && seconds > MAX_BAN) throw new UserError('Temporary bans are limited to five years. Use `perm` instead.');
  return seconds;
}

export function formatDuration(seconds, action) {
  if (seconds == null) return action === 'ban' ? 'Permanent' : '—';
  const parts = [];
  let rest = seconds;
  for (const [size, name] of [[86400, 'day'], [3600, 'hour'], [60, 'minute']]) {
    const n = Math.floor(rest / size);
    if (n) parts.push(`${n} ${name}${n === 1 ? '' : 's'}`);
    rest -= n * size;
  }
  return parts.join(', ');
}
