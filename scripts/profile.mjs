// The bot's own Discord profile: picture, banner and About Me. Runs from the Actions tab, or when one of the files changes on main.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ABOUT = `The bot of DevLounge, a community for Roblox developers.

• Type a Hiring or For Hire listing, checked before it’s posted
• Find a match, show your work, earn skill roles
• Coming soon: DevLounge Network. One post, many servers

https://devlounge.cc`;
const asset = name => `data:image/${name.split('.').pop()};base64,${readFileSync(new URL(`../assets/${name}`, import.meta.url)).toString('base64')}`;

export async function setProfile(token, call = fetch) {
  const api = async (method, path, body) => {
    const res = await call(`https://discord.com/api/v10${path}`, { method, headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    if (!res.ok) throw new Error(`Discord ${res.status} on ${path}: ${await res.text()}`);
    return res.json();
  };
  const old = await api('GET', '/applications/@me'), me = await api('GET', '/users/@me');
  console.log(`Before: ${me.username}, picture ${me.avatar}, banner ${me.banner}, About Me:\n${old.description || '(empty)'}\n`); // so it can be put back
  const picture = asset('bot-avatar.png');
  const now = await api('PATCH', '/users/@me', { avatar: picture, banner: asset('bot-banner.gif') });
  await api('PATCH', '/applications/@me', { icon: picture, description: ABOUT });
  console.log(`Now: picture ${now.avatar}, banner ${now.banner}. About Me updated.`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.env.DISCORD_BOT_TOKEN) throw new Error('Set DISCORD_BOT_TOKEN.');
  await setProfile(process.env.DISCORD_BOT_TOKEN);
}
