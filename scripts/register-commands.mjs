// Registers the slash commands in your server. Run again whenever commands change.
import { COMMANDS } from '../src/commands.mjs';

const { DISCORD_APP_ID, DISCORD_GUILD_ID, DISCORD_BOT_TOKEN } = process.env;
if (!DISCORD_APP_ID || !DISCORD_GUILD_ID || !DISCORD_BOT_TOKEN) throw new Error('Set DISCORD_APP_ID, DISCORD_GUILD_ID and DISCORD_BOT_TOKEN.');
const res = await fetch(`https://discord.com/api/v10/applications/${DISCORD_APP_ID}/guilds/${DISCORD_GUILD_ID}/commands`, {
  method: 'PUT',
  headers: { authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify(COMMANDS),
});
if (!res.ok) throw new Error(`Discord ${res.status}: ${await res.text()}`);
console.log(`Registered ${(await res.json()).length} commands.`);
