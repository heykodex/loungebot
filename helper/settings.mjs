/** Reads the helper's settings. A wrong value stops it at the start instead of failing quietly later. */
const ID = /^\d{17,20}$/;

export function readSettings(env) {
  const problems = [];
  const id = (name, required) => {
    const value = String(env[name] ?? '').trim();
    if (!value) { if (required) problems.push(`${name} is missing`); return null; }
    if (!ID.test(value)) problems.push(`${name} isn’t a Discord ID`);
    return value;
  };
  const list = name => String(env[name] ?? '').split(',').map(s => s.trim()).filter(Boolean);
  for (const name of ['DISCORD_BOT_TOKEN', 'TURSO_DATABASE_URL']) if (!env[name]) problems.push(`${name} is missing`);

  const levelRoles = list('LEVEL_ROLES').map(entry => {
    const [level, role, ...rest] = entry.split(':').map(s => s.trim());
    if (rest.length || !/^[1-9]\d{0,2}$/.test(level) || !ID.test(role ?? '')) problems.push(`LEVEL_ROLES has a bad entry: ${entry}. Use level:role ID, separated by commas`);
    return { level: Number(level), role };
  }).sort((a, b) => a.level - b.level);
  if (new Set(levelRoles.map(r => r.level)).size !== levelRoles.length || new Set(levelRoles.map(r => r.role)).size !== levelRoles.length) problems.push('LEVEL_ROLES has the same level or role twice');
  const noXpChannels = list('NO_XP_CHANNEL_IDS');
  if (!noXpChannels.every(c => ID.test(c))) problems.push('NO_XP_CHANNEL_IDS has something that isn’t a Discord ID');

  const settings = {
    guildId: id('DISCORD_GUILD_ID', true), levelRoles, noXpChannels: new Set(noXpChannels),
    welcomeChannel: id('WELCOME_CHANNEL_ID'), startChannel: id('WELCOME_START_CHANNEL_ID'), logChannel: id('STAFF_LOG_CHANNEL_ID'),
  };
  settings.alertChannel = id('RAID_ALERT_CHANNEL_ID') ?? settings.logChannel;
  settings.alertRole = id('RAID_ALERT_ROLE_ID');
  if (settings.welcomeChannel && !settings.startChannel) problems.push('WELCOME_START_CHANNEL_ID is missing');
  if (problems.length) throw new Error(`Settings need fixing:\n- ${problems.join('\n- ')}`);
  return settings;
}
