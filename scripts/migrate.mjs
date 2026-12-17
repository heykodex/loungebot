// Applies migrations/*.sql once each. Needs TURSO_DATABASE_URL (and TURSO_AUTH_TOKEN for Turso Cloud).
import { createClient } from '@libsql/client';
import { readFileSync, readdirSync } from 'node:fs';

const url = process.env.TURSO_DATABASE_URL;
if (!url) throw new Error('Set TURSO_DATABASE_URL first.');
const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
const dir = new URL('../migrations/', import.meta.url);

await client.execute('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
const applied = new Set((await client.execute('SELECT name FROM schema_migrations')).rows.map(r => r.name));
for (const name of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
  if (applied.has(name)) continue;
  const tx = await client.transaction('write'); // all of a migration or none of it
  try {
    await tx.executeMultiple(readFileSync(new URL(name, dir), 'utf8'));
    await tx.execute({ sql: 'INSERT INTO schema_migrations VALUES (?, unixepoch())', args: [name] });
    await tx.commit();
    console.log(`Applied ${name}`);
  } catch (e) {
    await tx.rollback();
    throw e;
  } finally { tx.close(); }
}
console.log('Database is up to date.');
