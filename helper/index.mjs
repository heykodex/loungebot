/** LoungeBot's helper: levels and welcomes need a live connection, which a Worker can't keep open. Run one copy only. */
import { readFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { wrap } from '../src/db.mjs';
import { connect } from './connect.mjs';
import { drawWelcome, fetchAvatar } from './image.mjs';
import { readSettings } from './settings.mjs';

let settings;
try { settings = readSettings(process.env); } catch (e) { console.error(e.message); process.exit(1); }

const db = wrap(createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN }));
const plain = readFileSync(new URL('./assets/welcome.gif', import.meta.url));
const { client, tidy } = connect({ db, settings, plain, render: async url => drawWelcome(plain, await fetchAvatar(url)) });

const clean = () => tidy().catch(e => console.error('tidy', e.message));
const timer = setInterval(clean, 86_400_000);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { clearInterval(timer); await client.destroy(); process.exit(0); });
try {
  await clean();
  await client.login(process.env.DISCORD_BOT_TOKEN);
} catch (e) {
  console.error(/disallowed intents/i.test(e.message) ? 'Turn on “Server Members Intent” for LoungeBot in the Discord Developer Portal, under Bot.' : `Couldn’t connect: ${e.message}`);
  process.exit(1);
}
