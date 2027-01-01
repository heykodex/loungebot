import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { COMMANDS } from '../src/commands.mjs';

test('migrations apply cleanly and only once', async () => {
  const url = `file:${join(mkdtempSync(join(tmpdir(), 'mig-')), 'db')}`;
  const run = () => execFileSync('node', ['scripts/migrate.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, TURSO_DATABASE_URL: url } }).toString();
  assert.match(run(), /Applied 0001_init\.sql/);
  assert.doesNotMatch(run(), /Applied/);
  const tables = (await createClient({ url }).execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r => r.name);
  for (const name of ['users', 'oauth_accounts', 'moderation_records', 'moderation_evidence', 'moderation_edits', 'moderation_notes', 'staff_permissions', 'notification_logs'])
    assert.ok(tables.includes(name), name);
});

test('command definitions meet Discord’s rules', () => {
  const check = (list = []) => {
    assert.ok(list.length <= 25);
    let optional = false;
    for (const o of list) {
      assert.match(o.name, /^[a-z0-9-]{1,32}$/);
      assert.ok(o.description.length >= 1 && o.description.length <= 100, o.name);
      if (o.type !== 1) { assert.ok(!(o.required && optional), `${o.name}: required options must come first`); optional ||= !o.required; }
      if (o.options) check(o.options);
    }
  };
  for (const command of COMMANDS) check([{ ...command, type: 1 }]);
  assert.deepEqual(COMMANDS.map(c => c.name), ['warn', 'mute', 'ban', 'note', 'edit', 'verifymessage', 'panel', 'goal', 'view', 'giveaway', 'post', 'apply', 'status', 'modlogs', 'raid', 'rank', 'leaderboard', 'staff']);
});
