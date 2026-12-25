/** Settings for the every-minute check. A wrong value turns off only the part it belongs to, and is reported. */
const ID = /^\d{17,20}$/;

export function readWatchSettings(env) {
  const problems = [];
  const id = name => {
    const value = String(env[name] ?? '').trim();
    if (!value) return null;
    if (ID.test(value)) return value;
    problems.push(`${name} isn’t a Discord ID.`);
    return null;
  };
  const picture = name => (/^https:\/\/\S+$/.test(env[name] ?? '') ? env[name] : null);
  const list = name => String(env[name] ?? '').split(',').map(s => s.trim()).filter(Boolean);

  let levelRoles = list('LEVEL_ROLES').map(entry => {
    const [level, role, ...rest] = entry.split(':').map(s => s.trim());
    return rest.length || !/^[1-9]\d{0,2}$/.test(level) || !ID.test(role ?? '') ? null : { level: Number(level), role };
  });
  const distinct = key => new Set(levelRoles.map(r => r?.[key])).size === levelRoles.length;
  if (levelRoles.includes(null) || !distinct('level') || !distinct('role')) {
    problems.push('LEVEL_ROLES should look like `5:role ID,10:role ID`, with every level and role once. Until then nobody gets a level role.');
    levelRoles = [];
  }
  const noXp = list('NO_XP_CHANNEL_IDS');
  if (!noXp.every(c => ID.test(c))) problems.push('NO_XP_CHANNEL_IDS has something that isn’t a Discord ID.');

  const settings = {
    levels: env.LEVELS === 'on',
    levelRoles: levelRoles.sort((a, b) => a.level - b.level),
    noXpChannels: new Set(noXp),
    welcomeChannel: id('WELCOME_CHANNEL_ID'), startChannel: id('WELCOME_START_CHANNEL_ID'),
    welcomeImage: picture('WELCOME_IMAGE_URL'),
    boostChannel: id('BOOST_CHANNEL_ID'), boostImage: picture('BOOST_IMAGE_URL'),
    showcaseChannel: id('SHOWCASE_CHANNEL_ID'),
    deleteJoins: env.DELETE_JOIN_MESSAGES === 'on',
    alertChannel: id('RAID_ALERT_CHANNEL_ID'), alertRole: id('RAID_ALERT_ROLE_ID'),
    // Cloudflare's free plan allows 50 outgoing requests per run. On the paid plan this can be higher.
    requestLimit: Math.min(1000, Math.max(20, Number(env.REQUEST_LIMIT) || 50)),
  };
  if (settings.welcomeChannel && !settings.startChannel) {
    problems.push('WELCOME_START_CHANNEL_ID is missing, so nobody is welcomed.');
    settings.welcomeChannel = null;
  }
  settings.on = settings.levels || !!settings.welcomeChannel || !!settings.alertChannel || !!settings.boostChannel || !!settings.showcaseChannel;
  return { settings, problems };
}
