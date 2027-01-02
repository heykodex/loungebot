import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { setup, USERS } from './harness.mjs';
import { LOOK } from '../src/util.mjs';

const id = n => String(555000000000000000n + BigInt(n)), old = n => String(600000000000000000n + BigInt(n));
const FILES = ['info', 'scam-awareness', 'partner', 'ceazy', 'roschool', 'tickets', 'market-rules', 'verify'];
const button = custom_id => [{ type: 1, components: [{ type: 2, style: 1, label: 'x', custom_id }] }];

/** A server where the bot posted every panel a while ago, one per channel, between other messages. */
async function world() {
  const t = await setup(), d = t.discord;
  Object.assign(t.env, { LEVELS: 'on', PANEL_IMAGES_URL: 'https://example.com/a/' });
  for (const code of ['studio', 'school']) d.invites.set(code, { guild: { id: '910000000000000009', name: code }, expires_at: null });
  const bot = { id: t.env.DISCORD_APP_ID, bot: true };
  const say = (channel, n, author, more) => d.written.set(channel, [...(d.written.get(channel) ?? []), { id: old(n), type: 0, author, ...more }]);
  const banner = name => ({ embeds: [{ title: 'Old words', image: { url: `https://cdn.discordapp.com/attachments/1/2/${name}.gif?ex=1&is=2` } }] });
  FILES.forEach((name, i) => {
    d.places.push({ id: id(i), type: 0, name: name, last_message_id: old(i * 10 + 3) });
    say(id(i), i * 10 + 1, { id: USERS.other[0] }, banner(name)); // a member's copy
    say(id(i), i * 10 + 2, bot, { ...banner(name), components: name === 'ceazy' ? button('cz:join:studio') : name === 'roschool' ? button('rs:join:school') : [] });
    say(id(i), i * 10 + 3, bot, banner('welcome')); // another message of the bot
  });
  const edits = () => d.calls.filter(c => c.method === 'PATCH' && /^\/channels\/\d+\/messages\/\d+$/.test(c.path));
  const minutes = async n => { let most = 0; for (let i = 0; i < n; i++) { const a = d.calls.length + t.used.database; t.advance(60); await t.cron(); most = Math.max(most, d.calls.length + t.used.database - a); } return most; };
  return { t, d, edits, minutes };
}

test('new banners: the bot updates its posted panels once, and nobody else’s messages', async () => {
  const { t, d, edits, minutes } = await world(), most = await minutes(6);
  assert.ok(most <= 50, `${most} requests in one minute`);
  assert.deepEqual(edits().map(c => c.path).sort(), FILES.map((_, i) => `/channels/${id(i)}/messages/${old(i * 10 + 2)}`).sort());
  for (const { path, body } of edits()) {
    const name = FILES[Number(BigInt(path.split('/')[2]) - BigInt(id(0)))];
    assert.equal(body.embeds[0].image.url, `attachment://${name}.gif`);
    assert.deepEqual(body.attachments, [{ id: 0, filename: `${name}.gif` }], 'the old picture goes away');
    assert.notEqual(body.embeds[0].title, 'Old words');
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    if (name === 'ceazy') assert.ok(JSON.stringify(body.components).includes('cz:join:studio'));
    if (name === 'roschool') assert.ok(JSON.stringify(body.components).includes('rs:join:school'));
  }
  assert.equal(d.channel.length, FILES.length, 'nothing new was posted');
  const before = d.calls.length; await minutes(2);
  assert.ok(!d.calls.slice(before).some(c => c.method === 'PATCH'), 'and never again');
  assert.equal(JSON.parse((await t.query('SELECT data FROM watch_state'))[0].data).panels.look, LOOK);
});

test('a panel whose invite stopped working keeps its words, and channels that fail don’t stop the rest', async () => {
  const { d, edits, minutes } = await world();
  d.invites.delete('studio');
  d.failures.set(`GET /channels/${id(0)}/messages`, { status: 403, code: 50001 });
  d.failures.set(`PATCH /channels/${id(1)}/`, { status: 500 });
  await minutes(3);
  d.failures.delete(`PATCH /channels/${id(1)}/`);
  await minutes(6);
  const last = n => edits().filter(c => c.path.startsWith(`/channels/${id(n)}/`)).at(-1)?.body;
  assert.equal(last(0), undefined);
  assert.equal(last(1).embeds[0].image.url, 'attachment://scam-awareness.gif');
  const ceazy = last(3);
  assert.deepEqual(ceazy.embeds, [{ title: 'Old words', image: { url: 'attachment://ceazy.gif' } }]);
  assert.equal(ceazy.components, undefined, 'its buttons stay as they are');
  assert.ok(last(7), 'the last channel is done too');
});

test('a banner that can’t be loaded is tried again, not replaced with nothing', async () => {
  const { d, edits, minutes } = await world();
  d.banners = false; await minutes(2);
  assert.equal(edits().length, 0);
  d.banners = true; await minutes(6);
  assert.equal(edits().length, FILES.length);
});

test('every banner exists', () => { for (const f of [...FILES.map(f => `wall-2/${f}`), 'wall-2/member-goal', 'wall/boost', 'wall/welcome']) assert.ok(existsSync(new URL(`../assets/${f}.gif`, import.meta.url)), f); });
