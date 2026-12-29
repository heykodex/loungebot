import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS } from './harness.mjs';

const EVENT_ROLE = '800000000000000077';

async function run(t, as, data, { permissions } = {}) {
  const i = t.interaction(as, data);
  if (permissions) i.member.permissions = permissions;
  i.channel_id = '555000000000000001';
  await t.signed(i);
  return t.discord.replies.at(-1);
}

test('/verifymessage posts the embed and a link button, for administrators only', async () => {
  const t = await setup();
  t.env.PANEL_IMAGES_URL = 'https://example.com/a';
  const denied = await run(t, 'mod', { name: 'verifymessage', options: [] }, { permissions: '0' });
  assert.match(JSON.stringify(denied), /Only administrators/);
  assert.equal(t.discord.channel.length, 0);

  const ok = await run(t, 'boss', { name: 'verifymessage', options: [{ name: 'channel', value: '555000000000000009' }] }, { permissions: '8' });
  assert.match(JSON.stringify(ok), /555000000000000009/);
  const post = t.discord.channel.at(-1);
  assert.match(post.embeds[0].title, /Verify your account/);
  assert.equal(post.embeds[0].image.url, 'https://example.com/a/verify.gif');
  assert.match(JSON.stringify(post.embeds[0]), /Bloxlink.*IP address.*devlounge\.cc\/privacy\)/, 'says what is collected');
  const button = post.components[0].components[0];
  assert.equal(button.style, 5);
  assert.equal(button.url, 'https://verify.devlounge.cc');
  assert.equal(button.label, 'Verify');
  assert.equal(post.components[0].components[1].custom_id, 'tk:start');
  assert.deepEqual(post.allowed_mentions, { parse: [] });
});

test('/view alts shows linked accounts to moderators and the Event Team, never an address', async () => {
  const t = await setup();
  t.env.EVENT_TEAM_ROLE_IDS = EVENT_ROLE;
  await t.client.execute({ sql: 'INSERT INTO alt_links VALUES (?,?,?)', args: [USERS.troll[0], USERS.other[0], 1_700_000_000] });
  await t.client.execute({ sql: 'INSERT INTO member_ips VALUES (?,?,?,?)', args: [USERS.other[0], '198.51.100.7', 1, 1] });
  const ask = who => ({ name: 'view', options: [{ name: 'alts', type: 1, options: [{ name: 'user', value: who }] }], resolved: { users: { [USERS.other[0]]: { id: USERS.other[0], username: USERS.other[1] }, [USERS.troll[0]]: { id: USERS.troll[0], username: USERS.troll[1] } } } });

  await t.client.execute({ sql: "INSERT INTO roblox_links VALUES (?,'156','builderman',1,1,1,1)", args: [USERS.other[0]] });
  await t.client.execute({ sql: "INSERT INTO verify_checks (discord_id, status, created_at, updated_at) VALUES (?,'held',1,1)", args: [USERS.troll[0]] });
  const main = JSON.stringify(await run(t, 'mod', ask(USERS.other[0])));
  assert.match(main, /builderman/);
  assert.match(main, new RegExp(`<@${USERS.troll[0]}>`));
  assert.ok(!main.includes('198.51.100.7'));
  assert.match(JSON.stringify(await run(t, 'mod', ask(USERS.troll[0]))), new RegExp(`alt\\*\\* of <@${USERS.other[0]}>`));
  assert.match(JSON.stringify(await run(t, 'mod', ask(USERS.troll[0]))), /mod\/verification/);
  assert.match(JSON.stringify(await run(t, 'mod', ask(USERS.mod[0]))), /No linked alt accounts.*not linked/);

  const denied = await run(t, 'other', ask(USERS.other[0]));
  assert.match(JSON.stringify(denied), /moderators and the Event Team/);

  t.discord.members.set(USERS.other[0], [EVENT_ROLE]); // Event Team member
  const event = JSON.stringify(await run(t, 'other', ask(USERS.other[0])));
  assert.match(event, new RegExp(`<@${USERS.troll[0]}>`)); assert.ok(!event.includes('builderman'), 'Roblox accounts are for moderators');
});
