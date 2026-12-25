import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS, GUILD } from './harness.mjs';

const asks = t => t.discord.did('GET', new RegExp(`^/guilds/${GUILD}$`)).length;
async function staffSet(t, as, permissions) {
  const i = t.interaction(as, { name: 'staff', options: [{ name: 'set', type: 1, options: [{ name: 'rank', value: 'moderator' }, { name: 'user', value: USERS.other[0] }] }] });
  if (permissions) i.member.permissions = permissions;
  await t.signed(i);
  return JSON.stringify(t.discord.replies.at(-1));
}

test('the server owner is Management without being set up', async () => {
  const t = await setup();
  assert.match(await staffSet(t, 'owner', '2251799813685247'), /is now \*\*Moderator\*\*/);
});

test('other administrators and everyone else are not', async () => {
  const t = await setup();
  assert.match(await staffSet(t, 'troll', '8'), /staff only/);
  assert.match(await staffSet(t, 'senior', '8'), /doesn’t allow/);
  const before = asks(t);
  assert.match(await staffSet(t, 'troll', '1024'), /staff only/);
  assert.match(await staffSet(t, 'troll'), /staff only/);
  assert.equal(asks(t), before, 'Discord isn’t asked about ordinary members');
});

test('if Discord can’t say who the owner is, nobody gets more than they had', async () => {
  const t = await setup();
  t.discord.failures.set(`GET /guilds/${GUILD}`, { status: 500 });
  assert.match(await staffSet(t, 'owner', '8'), /staff only/);
});
