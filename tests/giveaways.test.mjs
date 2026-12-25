import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS, ROLES, text } from './harness.mjs';
import { shuffle } from '../src/giveaways.mjs';

const CHANNEL = '555000000000000001', VERIFIED = '800000000000000050', EVENT_ROLE = '800000000000000077';

async function world() {
  const t = await setup();
  let replies = 0;
  const run = async (as, data, type) => {
    const i = t.interaction(as, data, type);
    i.channel_id = CHANNEL;
    const res = await (await t.signed(i)).json();
    replies = t.discord.replies.length;
    return { ...t.discord.replies[replies - 1], ack: res };
  };
  const give = (as, sub, values = {}) => run(as, { name: 'giveaway', options: [{ name: sub, type: 1, options: Object.entries(values).map(([name, value]) => ({ name, value })) }] });
  const start = async (values = {}, as = 'boss') => {
    const reply = await give(as, 'start', { prize: '600 Robux', duration: '3d', ...values });
    const [g] = await t.query('SELECT * FROM giveaways ORDER BY rowid DESC LIMIT 1');
    return { reply, ...g };
  };
  const press = (as, g, action = 'enter') => run(as, { custom_id: `gw:${action}:${g.id}`, component_type: 2 }, 3);
  /** Adds members nobody else needs to know about. */
  const crowd = async (g, n, roles = []) => {
    const ids = Array.from({ length: n }, (_, i) => String(700000000000000000n + BigInt(i)));
    for (const id of ids) t.discord.members.set(id, roles);
    await t.client.batch(ids.map(id => ({ sql: 'INSERT INTO giveaway_entries VALUES (?,?,0)', args: [g.id, id] })), 'write');
    return ids;
  };
  const row = async id => (await t.query('SELECT * FROM giveaways WHERE id=?', [id]))[0];
  const winners = async id => (await t.query('SELECT discord_id FROM giveaway_winners WHERE giveaway_id=? AND replaced_at IS NULL', [id])).map(r => r.discord_id);
  const wins = () => t.discord.channel.filter(m => /Congratulations|nobody could be drawn/.test(m.content ?? ''));
  const edits = () => t.discord.did('PATCH', /\/channels\/\d+\/messages/).map(c => c.body);
  return { t, give, start, press, crowd, row, winners, wins, edits };
}

test('a giveaway runs from start to winner', async () => {
  const { t, start, press, row, winners, wins, edits } = await world();
  const g = await start({ winners: 1, details: 'Have fun' });
  assert.match(text(g.reply), /Giveaway started/);
  const post = t.discord.channel[0];
  assert.match(post.embeds[0].title, /600 Robux/);
  assert.match(text(post), new RegExp(`<t:${t.now() + 3 * 86400}:R>`));
  assert.deepEqual(post.allowed_mentions, { parse: [] });
  assert.ok(post.nonce.length <= 25 && post.enforce_nonce);

  const entered = await press('other', g);
  assert.match(text(entered), /You’re in/);
  assert.deepEqual(entered.ack, { type: 5, data: { flags: 64 } }, 'the answer is private and leaves the giveaway message alone');
  assert.match(text(await press('other', g)), /already in/);

  await t.cron();
  assert.match(text(edits().at(-1)), /"Entries","value":"1"/);
  const quiet = edits().length;
  await t.cron();
  assert.equal(edits().length, quiet, 'no edits while nothing changes');
  assert.equal(wins().length, 0);

  t.advance(3 * 86400);
  assert.match(text(await press('troll', g)), /giveaway is over/, 'closed on time, even before the job runs');
  await t.cron();
  assert.deepEqual(await winners(g.id), [USERS.other[0]]);
  assert.equal(wins().length, 1);
  assert.deepEqual(wins()[0].allowed_mentions, { users: [USERS.other[0]] });
  assert.equal(wins()[0].message_reference.message_id, g.message_id);
  assert.match(text(edits().at(-1)), new RegExp(`"Winner","value":"<@${USERS.other[0]}>"`));
  assert.deepEqual(edits().at(-1).components, []);
  await t.cron();
  assert.equal(wins().length, 1, 'announced once');
  assert.equal((await row(g.id)).status, 'ended');
});

test('only Head Staff, Management and the Event Team run giveaways', async () => {
  const { t, give, start } = await world();
  t.env.EVENT_TEAM_ROLE_IDS = EVENT_ROLE;
  for (const who of ['other', 'mod', 'senior']) for (const sub of ['start', 'end', 'reroll', 'cancel'])
    assert.match(text(await give(who, sub, sub === 'start' ? { prize: 'x', duration: '1d' } : {})), /Giveaways are for/);
  assert.equal(t.discord.channel.length, 0);
  t.discord.members.set(USERS.other[0], [EVENT_ROLE]);
  assert.match(text((await start({}, 'other')).reply), /started/);
});

test('bad input is refused before anything is posted', async () => {
  const { t, give } = await world();
  const bad = async values => text(await give('boss', 'start', { prize: 'x', duration: '1d', ...values }));
  assert.match(await bad({ duration: 'perm' }), /need an end/);
  assert.match(await bad({ duration: 'soon' }), /Durations look like/);
  assert.match(await bad({ duration: '61d' }), /up to 60 days/);
  assert.match(await bad({ prize: '   ' }), /what the prize is/);
  assert.equal(t.discord.channel.length, 0);
  assert.match(text(await give('boss', 'end')), /no running giveaway/);
  assert.match(text(await give('boss', 'end', { message: 'hello' })), /Copy Message Link/);
  assert.match(text(await give('boss', 'end', { message: '123456789012345678' })), /isn’t a giveaway/);
});

test('a prize can’t ping anyone or hide a link', async () => {
  const { t, start, press } = await world();
  const g = await start({ prize: '@everyone [free](https://evil.example) <@&1>' });
  await press('other', g);
  t.advance(4 * 86400);
  await t.cron();
  for (const m of t.discord.channel) {
    assert.ok(!text(m).includes('@everyone') && !text(m).includes('[free](') && !text(m).includes(' <@&1>'));
    assert.deepEqual(m.allowed_mentions.parse ?? [], []);
  }
});

test('the role is checked on entry and again at the draw', async () => {
  const { t, start, press, winners } = await world();
  const g = await start({ role: VERIFIED });
  assert.match(text(await press('other', g)), new RegExp(`need the <@&${VERIFIED}> role`));
  t.discord.members.set(USERS.other[0], [VERIFIED]);
  t.discord.members.set(USERS.troll[0], [VERIFIED]);
  await press('other', g); await press('troll', g);
  t.discord.members.set(USERS.other[0], []);
  t.advance(4 * 86400);
  await t.cron();
  assert.deepEqual(await winners(g.id), [USERS.troll[0]]);
});

test('hosts can’t enter, and leaving works', async () => {
  const { t, start, press, wins, winners } = await world();
  const g = await start();
  assert.match(text(await press('boss', g)), /hosting this giveaway/);
  await press('other', g);
  const left = await press('other', g, 'leave');
  assert.match(text(left), /You left/);
  assert.deepEqual(left.ack, { type: 6 });
  t.advance(4 * 86400);
  await t.cron();
  assert.deepEqual(await winners(g.id), []);
  assert.match(wins()[0].content, /nobody could be drawn/);
});

test('one entry per person, however many accounts', async () => {
  const { t, start, press, winners } = await world();
  const link = (alt, main) => t.client.execute({ sql: 'INSERT INTO alt_links VALUES (?,?,0)', args: [USERS[alt][0], USERS[main][0]] });
  await link('troll', 'other');
  const g = await start({ winners: 3 });
  await press('troll', g);
  assert.match(text(await press('other', g)), /linked to yours is already in/);
  // Linked only after both entered: the draw still counts them once.
  await press('mod', g); await press('senior', g);
  await link('mod', 'senior');
  t.advance(4 * 86400);
  await t.cron();
  const won = await winners(g.id);
  assert.equal(won.length, 2);
  assert.ok(won.includes(USERS.troll[0]));
});

test('people who left can’t win, however many there are', async () => {
  const { t, start, crowd, winners, wins } = await world();
  const g = await start({ winners: 2 });
  const ids = await crowd(g, 100);
  for (const id of ids.slice(2)) t.discord.members.delete(id);
  t.advance(4 * 86400);
  for (let i = 0; i < 4; i++) {
    const before = t.discord.calls.length;
    await t.cron();
    assert.ok(t.discord.calls.length - before <= 40, 'stays inside what one Worker run may do');
  }
  assert.deepEqual((await winners(g.id)).sort(), ids.slice(0, 2));
  assert.equal(wins().length, 1);
});

test('a Discord outage delays the result and never loses or repeats it', async () => {
  const { t, start, press, winners, wins, row, edits } = await world();
  const g = await start();
  await press('other', g);
  t.advance(4 * 86400);
  t.discord.failures.set('GET /guilds', { status: 500 });
  await t.cron();
  assert.equal((await row(g.id)).status, 'active', 'not drawn while nobody can be checked');
  assert.equal((await t.query('SELECT COUNT(*) AS n FROM giveaway_entries'))[0].n, 1, 'and nobody loses their entry');
  t.discord.failures.clear();
  t.discord.failures.set('POST /channels', { status: 500 });
  await t.cron(); await t.cron();
  const chosen = await winners(g.id);
  assert.equal(chosen.length, 1);
  assert.equal(wins().length, 0);
  t.discord.failures.clear();
  await t.cron(); await t.cron();
  assert.equal(wins().length, 1);
  assert.deepEqual(await winners(g.id), chosen);
  assert.ok(edits().length);
});

test('a failing giveaway never stops mutes and bans from expiring', async () => {
  const { t, start } = await world();
  await start();
  await t.command('senior', 'ban', { user: 'troll', reason: 'spam', duration: '1d', 'evidence-link': 'https://example.com/x' });
  assert.ok(t.discord.bans.has(USERS.troll[0]));
  await t.client.execute('DROP TABLE giveaway_winners');
  await t.client.execute('DROP TABLE giveaway_entries');
  await t.client.execute('DROP TABLE giveaways'); // as if the code were live before the migration
  t.advance(2 * 86400);
  await t.cron();
  assert.ok(!t.discord.bans.has(USERS.troll[0]));
});

test('two draws at once still give one set of winners', async () => {
  const { t, start, crowd, winners } = await world();
  const g = await start({ winners: 2 });
  await crowd(g, 20);
  t.advance(4 * 86400);
  await Promise.all([t.cron(), t.cron(), t.cron()]);
  assert.equal((await winners(g.id)).length, 2);
});

test('/giveaway end draws now, and cancel draws nobody', async () => {
  const { t, give, start, press, wins, winners, row, edits } = await world();
  const g = await start();
  await press('other', g);
  assert.match(text(await give('boss', 'end')), new RegExp(`Winners: <@${USERS.other[0]}>`));
  assert.equal(wins().length, 1);
  await t.cron();
  assert.equal(wins().length, 1);
  assert.match(text(await give('boss', 'end', { message: `https://discord.com/channels/1/${CHANNEL}/${g.message_id}` })), /already over/);

  const second = await start({ prize: 'Nitro' });
  await press('other', second);
  assert.match(text(await give('boss', 'cancel')), /cancelled/);
  assert.match(text(edits().at(-1)), /was cancelled/);
  t.advance(9 * 86400);
  await t.cron();
  assert.equal((await row(second.id)).status, 'cancelled');
  assert.deepEqual(await winners(second.id), []);
  assert.match(text(await press('troll', second)), /giveaway is over/);
});

test('/giveaway reroll replaces a winner with someone new', async () => {
  const { t, give, start, crowd, press, winners, wins, edits } = await world();
  const g = await start();
  await crowd(g, 2);
  assert.match(text(await give('boss', 'reroll')), /no finished giveaway/);
  t.advance(4 * 86400);
  await t.cron();
  const [first] = await winners(g.id);
  await give('boss', 'reroll');
  const [second] = await winners(g.id);
  assert.notEqual(second, first);
  assert.deepEqual(wins().at(-1).allowed_mentions, { users: [second] });
  assert.ok(text(edits().at(-1)).includes(second) && !text(edits().at(-1)).includes(first));
  assert.match(text(await give('boss', 'reroll')), /Nobody else can win/, 'and never someone who already won');
  assert.deepEqual(await winners(g.id), [second]);

  const many = await start({ winners: 2 });
  for (const who of ['other', 'troll', 'mod']) await press(who, many);
  t.advance(4 * 86400);
  await t.cron();
  assert.match(text(await give('boss', 'reroll')), /several winners/);
  assert.match(text(await give('boss', 'reroll', { user: '1' })), /isn’t a winner/);
  const [out, stays] = await winners(many.id);
  await give('boss', 'reroll', { user: out });
  const after = await winners(many.id);
  assert.equal(after.length, 2);
  assert.ok(after.includes(stays) && !after.includes(out));
});

test('a channel the bot can’t post in leaves nothing behind', async () => {
  const { t, give } = await world();
  t.discord.failures.set('POST /channels', { status: 403, code: 50013 });
  assert.match(text(await give('boss', 'start', { prize: 'x', duration: '1d' })), /Send Messages/);
  assert.equal((await t.query('SELECT COUNT(*) AS n FROM giveaways'))[0].n, 0);
});

test('entries are deleted 30 days after the end', async () => {
  const { t, give, start, press, winners } = await world();
  const g = await start();
  await press('other', g);
  t.advance(4 * 86400); await t.cron();
  t.advance(29 * 86400); await t.cron();
  assert.equal((await t.query('SELECT COUNT(*) AS n FROM giveaway_entries'))[0].n, 1);
  t.advance(2 * 86400); await t.cron();
  assert.equal((await t.query('SELECT COUNT(*) AS n FROM giveaway_entries'))[0].n, 0);
  assert.equal((await winners(g.id)).length, 1);
  assert.match(text(await give('boss', 'reroll')), /already deleted/);
});

test('the shuffle is fair', () => {
  const first = Array(5).fill(0);
  for (let i = 0; i < 20000; i++) first[shuffle([0, 1, 2, 3, 4])[0]]++;
  for (const n of first) assert.ok(Math.abs(n - 4000) < 400, String(first));
});

const THERE = '910000000000000001', INVITE = 'https://discord.gg/knight';
async function sponsored(members = []) {
  const w = await world(), { discord } = w.t;
  discord.invites.set('knight', { guild: { id: THERE, name: 'Knight *HQ*' }, expires_at: null });
  discord.servers.set(THERE, new Set(members.map(m => USERS[m][0])));
  return { ...w, discord, there: discord.servers.get(THERE) };
}

test('another server: people join it first, and are checked again at the draw', async () => {
  const { t, start, press, row, winners, there, edits, discord } = await sponsored(['troll']);
  const g = await start({ server: `${INVITE}?event=1`, role: VERIFIED });
  assert.match(text(g.reply), /started/);
  const [post] = discord.channel, [enter, join] = post.components[0].components;
  assert.match(text(post), /Members of \[Knight \\\\\*HQ\\\\\*\]\(https:\/\/discord\.gg\/knight\)/);
  assert.match(text(post), new RegExp(`<@&${VERIFIED}>`));
  assert.deepEqual([enter.label, join.style, join.label, join.url], ['Enter', 5, 'Join Knight *HQ*', INVITE]);
  for (const who of ['other', 'troll']) discord.members.set(USERS[who][0], [VERIFIED]);
  const refused = await press('other', g);
  assert.match(text(refused), /Join \*\*Knight .* first/);
  assert.equal(refused.components[0].components[0].url, INVITE);
  assert.equal((await t.query('SELECT * FROM giveaway_entries')).length, 0);
  there.add(USERS.other[0]);
  assert.match(text(await press('other', g)), /You’re in.*DevLounge and/);
  await press('troll', g);
  there.delete(USERS.other[0]);
  t.advance(4 * 86400); await t.cron();
  assert.deepEqual(await winners(g.id), [USERS.troll[0]]);
  assert.deepEqual(edits().at(-1).components, []);
  assert.equal((await row(g.id)).server_id, THERE);
});

test('another server: a link that can’t work is refused before anything is posted', async () => {
  const { t, give, discord } = await sponsored();
  const tryIt = async server => text(await give('boss', 'start', { prize: 'x', duration: '3d', server }));
  assert.match(await tryIt('knight'), /paste an invite link/);
  assert.match(await tryIt('https://evil.example/discord.gg/knight'), /paste an invite link/);
  assert.match(await tryIt('discord.gg/nothing'), /doesn’t work/);
  discord.invites.set('home', { guild: { id: '900000000000000001', name: 'DevLounge' } });
  assert.match(await tryIt('discord.gg/home'), /for DevLounge/);
  discord.invites.set('short', { guild: { id: THERE, name: 'K' }, expires_at: new Date((t.now() + 86400) * 1000).toISOString() });
  assert.match(await tryIt('https://discord.com/invite/short'), /before the giveaway ends/);
  discord.servers.clear();
  assert.match(await tryIt(INVITE), new RegExp(`add it there\\]\\(https://discord\\.com/oauth2/authorize\\?client_id=\\d+&scope=bot&permissions=0&guild_id=${THERE}`));
  assert.equal(discord.channel.length, 0);
  assert.equal((await t.query('SELECT * FROM giveaways')).length, 0);
});

test('another server: if the bot is removed from it, nobody new enters, the draw still happens and staff know', async () => {
  const { t, start, press, winners, discord } = await sponsored(['other']);
  t.env.STAFF_LOG_CHANNEL_ID = '555000000000000099';
  const g = await start({ server: INVITE });
  await press('other', g);
  discord.servers.clear();
  assert.match(text(await press('troll', g)), /can’t check who is in/);
  t.advance(4 * 86400); await t.cron();
  assert.deepEqual(await winners(g.id), [USERS.other[0]]);
  assert.equal(discord.channel.filter(m => /no longer in/.test(m.content ?? '')).length, 1);
});

test('another server: Discord failing for a moment decides nothing', async () => {
  const { t, start, press, winners, discord, row } = await sponsored(['other']);
  const g = await start({ server: INVITE });
  await press('other', g);
  t.advance(4 * 86400);
  discord.failures.set(`GET /guilds/${THERE}`, { status: 500 });
  await t.cron();
  assert.equal((await row(g.id)).status, 'active');
  discord.failures.clear(); await t.cron();
  assert.deepEqual(await winners(g.id), [USERS.other[0]]);
});

test('another server: many people who left it don’t use up the free limit', async () => {
  const { t, start, crowd, winners, there, row, discord } = await sponsored();
  const g = await start({ server: INVITE }), ids = await crowd(g, 40);
  there.add(ids[7]);
  t.advance(4 * 86400);
  for (let i = 0; i < 5 && (await row(g.id)).status === 'active'; i++) {
    const before = discord.calls.length + t.used.database;
    await t.cron();
    assert.ok(discord.calls.length + t.used.database - before <= 46);
  }
  assert.deepEqual(await winners(g.id), [ids[7]]);
});

test('the winner is drawn when the time is up, without a command', async () => {
  const { t, start, press, wins, row, edits } = await world();
  const g = await start({ duration: '1m' }), waits = [];
  await press('other', g);
  t.used.sleep = async ms => { waits.push(ms); t.advance(ms / 1000); };
  t.advance(15);
  await t.cron();
  assert.deepEqual(waits, [45_000]);
  assert.equal(wins().length, 1);
  assert.equal(Number((await row(g.id)).closed_at), Number(g.ends_at), 'to the second');
  assert.deepEqual(edits().at(-1).components, []);
  await t.cron(); await t.cron();
  assert.equal(wins().length, 1, 'announced once');
  assert.equal(waits.length, 1, 'no waiting when nothing is about to end');
});

test('drawing on time: ended by hand or by two runs meanwhile, it still counts once', async () => {
  const { t, give, start, press, wins, winners } = await world();
  const g = await start({ duration: '1m' });
  await press('other', g); await press('troll', g);
  let wake;
  const asleep = new Promise(waiting => { t.used.sleep = () => new Promise(r => { wake = r; waiting(); }); });
  const first = t.app.scheduled({}, t.env, { waitUntil() {} }); // this run is waiting while the rest happens
  await asleep;
  t.used.sleep = async () => {};
  await give('boss', 'end');
  t.advance(60);
  wake();
  await Promise.all([first, t.cron()]);
  await t.cron();
  assert.equal(wins().length, 1);
  assert.equal((await winners(g.id)).length, 1);
});

test('hosting for someone else: they can’t enter, and staff who enter have no say in who wins', async () => {
  const { t, give, start, press, wins } = await world();
  const g = await start({ host: USERS.troll[0], duration: '1d' });
  assert.match(text(t.discord.channel[0]), new RegExp(`"Hosted by","value":"<@${USERS.troll[0]}>"`));
  assert.match(text(await press('troll', g)), /hosting this giveaway/);
  assert.match(text(await press('boss', g)), /You’re in/);
  assert.match(text(await give('boss', 'end')), /someone else on staff/);
  await t.client.execute({ sql: 'INSERT INTO alt_links VALUES (?,?,0)', args: [USERS.boss[0], USERS.other[0]] });
  t.advance(2 * 86400); await t.cron();
  assert.match(wins()[0].content, new RegExp(`<@${USERS.boss[0]}>! You won.*\\n<@${USERS.troll[0]}> will contact you`));
  assert.match(text(await give('boss', 'reroll')), /someone else on staff/);
  assert.match(text(await give('owner', 'reroll')), /Giveaways are for|Nobody else can win/);
});
