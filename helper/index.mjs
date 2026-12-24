/** LoungeBot's helper: levels and welcomes need a live connection, which a Worker can't keep open. Run one copy only. */
import { createClient } from '@libsql/client';
import { wrap } from '../src/db.mjs';
import { connect } from './connect.mjs';
import * as art from './image.mjs';
import { readSettings } from './settings.mjs';

let settings;
try { settings = readSettings(process.env); } catch (e) { console.error(e.message); process.exit(1); }

const db = wrap(createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN }));
const { client, tick, tidy } = connect({ db, settings, art, avatar: art.fetchAvatar });

const clean = () => tidy().catch(e => console.error('tidy', e.message));
const timers = [setInterval(clean, 86_400_000), setInterval(() => { if (client.isReady()) tick().catch(e => console.error('raid', e.message)); }, 5000)];
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { timers.forEach(clearInterval); await client.destroy(); process.exit(0); });
try {
  await clean();
  await client.login(process.env.DISCORD_BOT_TOKEN);
} catch (e) {
  console.error(/disallowed intents/i.test(e.message) ? 'Turn on “Server Members Intent” for LoungeBot in the Discord Developer Portal, under Bot.' : `Couldn’t connect: ${e.message}`);
  process.exit(1);
}
