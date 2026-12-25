import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, text, USERS } from './harness.mjs';
import { hex } from '../src/util.mjs';

const SECRET = 'mk-secret';
const sign = async (ts, raw) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}.${raw}`)));
};
const boot = async () => { const t = await setup(); t.env.STAFF_API_SECRET = SECRET; return t; };
const ID = 'MK-ABCD2345';

test('/post and /apply reply privately with the right links and talk to nothing', async () => {
  const t = await boot();
  const post = await t.command('other', 'post'), apply = await t.command('other', 'apply');
  assert.equal(post.components[0].components[0].url, 'https://devlounge.cc/marketplace');
  assert.equal(apply.components[0].components[0].url, 'https://devlounge.cc/marketplace/skill');
  assert.equal(t.discord.webCalls.length, 0);
  const res = await t.signed(t.interaction('other', { name: 'post' }));
  assert.deepEqual((await res.json()).data, { flags: 64 }); // ephemeral
});

test('/status asks the website for this person’s own items, signed, and shows what comes back', async () => {
  const t = await boot();
  t.discord.web = () => Response.json({ ok: true, posts: [{ id: ID, kind: 'LFD', category: 'Scripter', status: 'In Queue', position: 3, submitted: '2026-12-24T10:00:00Z', updated: '2026-12-24T10:00:00Z', url: null }], applications: [{ id: 'SK-ABCD2345', kind: 'Skill', category: 'Starter Scripter', status: 'Under Review', position: 1, submitted: '2026-12-24T10:00:00Z', updated: '2026-12-25T10:00:00Z' }] });
  const reply = await t.command('other', 'status');
  const call = t.discord.webCalls[0];
  assert.deepEqual(call.body, { action: 'status', userId: USERS.other[0] });
  assert.equal(call.headers['x-staff-signature'], await sign(call.headers['x-staff-timestamp'], call.raw));
  const out = text(reply);
  assert.match(out, /In Queue · queue position 3/); assert.match(out, /Under Review · queue position 1/); assert.match(out, /Starter Scripter/);
  assert.match(out, /Only you can see this/);
});

test('/status says so when there is nothing, and explains an unreachable or unconfigured website', async () => {
  const t = await boot();
  t.discord.web = () => Response.json({ ok: true, posts: [], applications: [] });
  assert.match(text(await t.command('other', 'status')), /haven’t sent anything yet/);
  t.discord.web = () => { throw new Error('down'); };
  assert.match(text(await t.command('other', 'status')), /couldn’t be reached/);
  delete t.env.STAFF_API_SECRET;
  assert.match(text(await t.command('other', 'status')), /isn’t connected to the website/);
});

test('Report Post opens a form first, and submitting it sends the report', async () => {
  const t = await boot();
  const res = await t.signed(t.interaction('other', { custom_id: `mk:report:${ID}` }, 3));
  const modal = await res.json();
  assert.equal(modal.type, 9); assert.equal(modal.data.custom_id, `mk:reportmodal:${ID}`); assert.equal(t.discord.webCalls.length, 0);
  t.discord.web = () => Response.json({ ok: true, reported: true });
  await t.signed(t.interaction('other', { custom_id: `mk:reportmodal:${ID}`, components: [{ type: 1, components: [{ type: 4, custom_id: 'reason', value: 'This looks like a scam' }] }] }, 5));
  assert.deepEqual(t.discord.webCalls[0].body, { action: 'report', userId: USERS.other[0], username: 'other', postId: ID, reason: 'This looks like a scam' });
  assert.match(text(t.discord.replies.at(-1)), /Report sent/);
});

test('Contact and Remove Post go to the website, which decides; refusals reach the person', async () => {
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
  assert.match(text(t.discord.replies.at(-1)), /Post removed/);
});

test('malformed Marketplace buttons are refused before anything is sent', async () => {
  const t = await boot();
  await t.signed(t.interaction('other', { custom_id: 'mk:remove:not-an-id' }, 3));
  assert.match(text(t.discord.replies.at(-1)), /out of date/);
  assert.equal(t.discord.webCalls.length, 0);
});
