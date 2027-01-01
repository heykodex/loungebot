import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, text, USERS } from './harness.mjs';
import { hex } from '../src/util.mjs';
import { COMMANDS } from '../src/commands.mjs';
import { readFileSync, readdirSync } from 'node:fs';

const SECRET = 'mk-secret';
const sign = async (ts, raw) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}.${raw}`)));
};
const boot = async () => { const t = await setup(); t.env.STAFF_API_SECRET = SECRET; return t; };
const ID = 'MK-ABCD2345';

test('/apply replies privately with the right links and talks to nothing', async () => {
  const t = await boot(), apply = await t.command('other', 'apply');
  assert.deepEqual(apply.components[0].components.map(b => b.url), ['https://devlounge.cc/marketplace/skill', 'https://devlounge.cc/marketplace/mine']);
  assert.equal(t.discord.webCalls.length, 0);
  const res = await t.signed(t.interaction('other', { name: 'apply' }));
  assert.deepEqual((await res.json()).data, { flags: 64 }); // ephemeral
});

test('listings have no commands here, because the DevLounge Network bot has them, and no message mentions the old ones', async () => {
  for (const name of ['post', 'status']) assert.ok(!COMMANDS.some(c => c.name === name), name);
  for (const f of readdirSync('src')) assert.doesNotMatch(readFileSync(`src/${f}`, 'utf8'), /`\/(post|status)\\?`/, f);
});

test('the website is asked with a signature, and an unreachable or unconfigured one is explained', async () => {
  const t = await boot(), contact = async () => { await t.signed(t.interaction('other', { custom_id: `mk:contact:${ID}` }, 3)); return text(t.discord.replies.at(-1)); };
  t.discord.web = () => Response.json({ ok: true, userId: USERS.troll[0], username: 'troll', title: 'A job' });
  await contact();
  const call = t.discord.webCalls[0];
  assert.equal(call.headers['x-staff-signature'], await sign(call.headers['x-staff-timestamp'], call.raw));
  t.discord.web = () => { throw new Error('down'); };
  assert.match(await contact(), /couldn’t be reached/);
  delete t.env.STAFF_API_SECRET;
  assert.match(await contact(), /isn’t connected to the website/);
});

test('Report opens a form first, and submitting it sends the report', async () => {
  const t = await boot();
  const res = await t.signed(t.interaction('other', { custom_id: `mk:report:${ID}` }, 3));
  const modal = await res.json();
  assert.equal(modal.type, 9); assert.equal(modal.data.custom_id, `mk:reportmodal:${ID}`); assert.equal(t.discord.webCalls.length, 0);
  t.discord.web = () => Response.json({ ok: true, reported: true });
  await t.signed(t.interaction('other', { custom_id: `mk:reportmodal:${ID}`, components: [{ type: 1, components: [{ type: 4, custom_id: 'reason', value: 'This looks like a scam' }] }] }, 5));
  assert.deepEqual(t.discord.webCalls[0].body, { action: 'report', userId: USERS.other[0], username: 'other', postId: ID, reason: 'This looks like a scam' });
  assert.match(text(t.discord.replies.at(-1)), /Report sent/);
});

test('Contact and Delete go to the website, which decides; refusals reach the person', async () => {
  const t = await boot();
  t.discord.web = () => Response.json({ ok: true, userId: USERS.troll[0], username: 'troll', title: 'A job' });
  const contact = await t.signed(t.interaction('other', { custom_id: `mk:contact:${ID}` }, 3));
  assert.deepEqual((await contact.json()).data, { flags: 64 });
  assert.match(text(t.discord.replies.at(-1)), new RegExp(`<@${USERS.troll[0]}>`));
  t.discord.web = () => Response.json({ ok: false, error: 'Only Marketplace Staff can remove posts.' });
  await t.signed(t.interaction('other', { custom_id: `mk:remove:${ID}` }, 3));
  assert.deepEqual(t.discord.webCalls.at(-1).body, { action: 'remove', userId: USERS.other[0], postId: ID });
  assert.match(text(t.discord.replies.at(-1)), /Only Marketplace Staff can remove posts/);
  t.discord.web = () => Response.json({ ok: true, removed: true, discord: true });
  await t.signed(t.interaction('mod', { custom_id: `mk:remove:${ID}` }, 3));
  assert.match(text(t.discord.replies.at(-1)), /Listing deleted/);
});

test('malformed Marketplace buttons are refused before anything is sent', async () => {
  const t = await boot();
  await t.signed(t.interaction('other', { custom_id: 'mk:remove:not-an-id' }, 3));
  assert.match(text(t.discord.replies.at(-1)), /out of date/);
  assert.equal(t.discord.webCalls.length, 0);
});
