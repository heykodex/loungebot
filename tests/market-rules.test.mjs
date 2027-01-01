import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './harness.mjs';
import { TOPICS } from '../src/market-rules.mjs';

const HERE = '555000000000000001', IMAGES = 'https://example.com/assets';
const press = async (t, as, custom_id, values) => {
  const i = { ...t.interaction(as, { custom_id, component_type: 3, values }), type: 3 };
  const res = await (await t.signed(i)).json();
  return { res, reply: t.discord.replies.at(-1) };
};
const command = async (t, as, permissions, options = []) => {
  const i = t.interaction(as, { name: 'panel', options: [{ name: 'message', value: 'market' }, ...options] });
  i.member.permissions = permissions; i.channel_id = HERE;
  await t.signed(i);
  return JSON.stringify(t.discord.replies.at(-1));
};

test('/panel posts the rules with a menu and website buttons, for administrators only', async () => {
  const t = await setup();
  t.env.PANEL_IMAGES_URL = IMAGES;
  assert.match(await command(t, 'mod', '0'), /Only administrators/);
  assert.equal(t.discord.channel.length, 0);

  assert.match(await command(t, 'boss', '8'), new RegExp(HERE));
  const post = t.discord.channel.at(-1), [menu, buttons] = post.components;
  assert.equal(post.embeds[0].image.url, 'attachment://market-rules.gif');
  assert.deepEqual(menu.components[0].options.map(o => o.value), Object.keys(TOPICS));
  assert.deepEqual(buttons.components.map(b => b.custom_id ?? b.url), ['mr:post', 'https://devlounge.cc/marketplace/rules']);
  assert.deepEqual(post.allowed_mentions, { parse: [] });
});

test('Post a listing answers privately with a link to each form', async () => {
  const t = await setup(), { res, reply } = await press(t, 'other', 'mr:post');
  assert.deepEqual(res, { type: 5, data: { flags: 64 } });
  assert.deepEqual(reply.components[0].components.map(b => b.url), ['https://devlounge.cc/marketplace/new/lfd', 'https://devlounge.cc/marketplace/new/fh', 'https://devlounge.cc/marketplace/mine']);
});

test('a topic opens privately, and the next pick changes that message in place', async () => {
  const t = await setup();
  for (const id of Object.keys(TOPICS)) {
    const { res, reply } = await press(t, 'other', 'mr:open', [id]);
    assert.deepEqual(res, { type: 5, data: { flags: 64 } });
    assert.equal(reply.embeds[0].title, TOPICS[id].label);
    assert.ok(reply.embeds[0].description.length < 4096);
    assert.equal(reply.components[0].components[0].options.find(o => o.default).value, id);
  }
  assert.deepEqual((await press(t, 'other', 'mr:next', ['safe'])).res, { type: 6 });
  for (const id of ['nope', 'constructor']) assert.match(JSON.stringify((await press(t, 'other', 'mr:open', [id])).reply), /That topic is gone/);
});
