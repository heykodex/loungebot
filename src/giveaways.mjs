/** Giveaways: a message with an Enter button, and winners drawn by the every-minute job. */
import { UserError, randomId } from './util.mjs';
import { parseDuration } from './duration.mjs';
import { RANKS, inEventTeam } from './permissions.mjs';
import { COLORS, clip, escapeMd, simple } from './embeds.mjs';
import { explainDiscord } from './discord.mjs';

const MAX_LENGTH = 60 * 86400, MAX_ACTIVE = 10, KEEP_ENTRIES = 30 * 86400;
const CHECKS_PER_DRAW = 30; // each check is a request to Discord, and a Worker may only make so many
const CHECKS_WITH_SERVER = 12; // two requests each
const mention = id => `<@${id}>`;
const messageUrl = (ctx, g) => `https://discord.com/channels/${ctx.config.guildId}/${g.channel_id}/${g.message_id}`;
const audit = (actor, action, g, detail, now) => ['INSERT INTO audit_log (actor_discord_id, action, subject_id, detail, created_at) VALUES (?,?,?,?,?)', [actor, `giveaway.${action}`, g.id, detail, now]];

/** Unbiased shuffle from the platform CSPRNG. */
export function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const limit = Math.floor(2 ** 32 / (i + 1)) * (i + 1);
    let n;
    do [n] = crypto.getRandomValues(new Uint32Array(1)); while (n >= limit);
    const j = n % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const serverName = g => escapeMd(g.server_name);
const joinButton = g => ({ type: 2, style: 5, label: clip(`Join ${g.server_name}`, 80), url: g.server_invite });

/** Is this person in the other server? null when the DevLounge bot isn't in that server, so it can't tell. */
async function inServer(ctx, server, user) {
  try { return !!(await ctx.discord.getMember(server, user)); } catch (e) {
    if (e.code === 50001 || e.code === 10004) return null;
    throw e;
  }
}

const winnersOf = async (ctx, g) =>
  (await ctx.db.all('SELECT discord_id FROM giveaway_winners WHERE giveaway_id=? AND replaced_at IS NULL ORDER BY created_at, rowid', [g.id])).map(r => r.discord_id);

function message(g, entries, winners) {
  const active = g.status === 'active';
  const field = (name, value, inline = true) => ({ name, value, inline });
  const fields = [
    field(active ? 'Ends' : 'Ended', `<t:${active ? g.ends_at : g.closed_at}:${active ? 'R' : 'f'}>`),
    ...(active ? [field('Winners', String(g.winner_count))] : []),
    field('Entries', String(entries)),
    field('Hosted by', mention(g.host_discord_id)),
  ];
  const who = [g.required_role_id && `Members with <@&${g.required_role_id}>`, g.server_id && `Members of [${serverName(g)}](${g.server_invite})`].filter(Boolean);
  if (who.length) fields.push(field('Who can enter', who.join('\n'), false));
  if (g.status === 'ended') fields.push(field(winners.length === 1 ? 'Winner' : 'Winners', winners.map(mention).join(', ') || 'Nobody could be drawn.', false));
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: clip(`🎉 ${escapeMd(g.prize)}`, 256),
      description: [g.details && escapeMd(g.details), active ? 'Press **Enter** to join. One entry per person.' : g.status === 'cancelled' ? '**This giveaway was cancelled.**' : null].filter(Boolean).join('\n\n') || undefined,
      color: { active: COLORS.info, ended: COLORS.ok, cancelled: COLORS.note }[g.status],
      fields,
      footer: { text: 'DevLounge | Staff never ask for your password or a login code' },
    }],
    components: active ? [{ type: 1, components: [{ type: 2, style: 1, label: 'Enter', emoji: { name: '🎉' }, custom_id: `gw:enter:${g.id}` }, ...(g.server_id ? [joinButton(g)] : [])] }] : [],
  };
}

/** Brings the posted message up to date. A temporary failure is tried again by the next run. */
async function refresh(ctx, id) {
  await ctx.db.exec('UPDATE giveaways SET stale=0 WHERE id=?', [id]); // first, so an entry during the update marks it again
  const g = await ctx.db.one('SELECT * FROM giveaways WHERE id=?', [id]);
  const { n } = await ctx.db.one('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id=?', [id]);
  try {
    await ctx.discord.editMessage(g.channel_id, g.message_id, message(g, Number(n), await winnersOf(ctx, g)));
  } catch (e) {
    if (e.status >= 400 && e.status < 500 && e.status !== 429) return console.error('giveaway message', e.message); // deleted, or we lost access
    await ctx.db.exec('UPDATE giveaways SET stale=1 WHERE id=?', [id]);
    throw e;
  }
}

/** Entrants in random order, without second accounts of someone who is already in `taken`. */
async function candidates(ctx, g) {
  return shuffle(await ctx.db.all(
    `SELECT e.discord_id AS id, COALESCE(l.main_discord_id, e.discord_id) AS person FROM giveaway_entries e
       LEFT JOIN alt_links l ON l.alt_discord_id=e.discord_id WHERE e.giveaway_id=?`, [g.id]));
}

/** Picks up to `need` people who are still here and still allowed. `done` is false if there are more to check. */
async function pick(ctx, g, need, taken = new Set()) {
  const winners = [], gone = [];
  // Never so many that there is no room left to save and post the result.
  const most = Math.max(1, Math.min(g.server_id ? CHECKS_WITH_SERVER : CHECKS_PER_DRAW, Math.floor((ctx.requestLimit - 12 - ctx.requests()) / (g.server_id ? 2 : 1))));
  let checks = 0, done = true, unsure = false;
  for (const { id, person } of await candidates(ctx, g)) {
    if (winners.length === need) break;
    if (taken.has(person)) continue;
    if (checks++ === most) { done = false; break; }
    const member = await ctx.discord.getMember(ctx.config.guildId, id);
    if (!member || (g.required_role_id && !member.roles.includes(g.required_role_id))) { gone.push(id); continue; }
    if (g.server_id) {
      const joined = await inServer(ctx, g.server_id, id);
      if (joined === false) { gone.push(id); continue; }
      if (joined === null) unsure = true; // they were in it when they entered
    }
    taken.add(person);
    winners.push(id);
  }
  if (unsure && done) await ctx.staffLog(`⚠️ The DevLounge bot is no longer in **${serverName(g)}**, so it couldn’t check if the winner of the giveaway for **${escapeMd(g.prize)}** is still there. Check it before the prize is paid.`);
  return { winners, gone, done };
}
const drop = (ctx, g, ids) => ctx.db.exec('DELETE FROM giveaway_entries WHERE giveaway_id=? AND discord_id IN (SELECT value FROM json_each(?))', [g.id, JSON.stringify(ids)]);

/** Draws the winners. Returns false when it needs another run to finish. */
async function draw(ctx, g, actor) {
  const { winners, gone, done } = await pick(ctx, g, g.winner_count);
  if (!done) { await drop(ctx, g, gone); return false; } // people who left aren't checked twice
  const now = ctx.clock(), drawId = randomId();
  await ctx.db.batch([
    ["UPDATE giveaways SET status='ended', closed_at=?, draw_id=?, stale=1 WHERE id=? AND status='active'", [now, drawId, g.id]],
    ['INSERT INTO giveaway_winners (giveaway_id, discord_id, created_at) SELECT g.id, w.value, ? FROM giveaways g, json_each(?) w WHERE g.id=? AND g.draw_id=?', [now, JSON.stringify(winners), g.id, drawId]],
    audit(actor, 'draw', g, `${winners.length} of ${g.winner_count}`, now),
  ]);
  return true;
}

const congratulate = (g, winners) => ({
  content: winners.length
    ? `🎉 Congratulations ${winners.map(mention).join(', ')}! You won **${escapeMd(g.prize)}**.\n${mention(g.host_discord_id)} will contact you about your prize. Staff never ask for your password or a login code.`
    : `The giveaway for **${escapeMd(g.prize)}** has ended, but nobody could be drawn.`,
  allowed_mentions: { users: winners },
  message_reference: { message_id: g.message_id, fail_if_not_exists: false },
});

async function announce(ctx, id) {
  const g = await ctx.db.one('SELECT * FROM giveaways WHERE id=?', [id]);
  try {
    // The nonce makes Discord return the first message instead of posting a second one.
    await ctx.discord.send(g.channel_id, { ...congratulate(g, await winnersOf(ctx, g)), nonce: `${id.slice(0, 24)}w`, enforce_nonce: true });
    await ctx.db.exec('UPDATE giveaways SET announced_at=? WHERE id=?', [ctx.now(), id]);
  } catch (e) {
    await ctx.db.exec('UPDATE giveaways SET announce_attempts=announce_attempts+1 WHERE id=?', [id]);
    if (g.announce_attempts === 0) await ctx.staffLog(`⚠️ Couldn’t announce the winners of a giveaway in <#${g.channel_id}>. The DevLounge bot will try again a few times. The winners are saved.`);
    throw e;
  }
}

/** The every-minute job. One giveaway failing never holds up another. Returns the next one that ends before the job runs again. */
export async function runGiveaways(ctx) {
  const now = ctx.now();
  const each = async (sql, args, work) => {
    for (const { id } of await ctx.db.all(sql, args)) await work(id).catch(e => console.error('giveaway', id, e.message));
  };
  await each("SELECT id FROM giveaways WHERE status='active' AND message_id IS NOT NULL AND ends_at<=? ORDER BY ends_at LIMIT 1", [now],
    async id => draw(ctx, await ctx.db.one('SELECT * FROM giveaways WHERE id=?', [id]), 'system'));
  await each("SELECT id FROM giveaways WHERE status='ended' AND announced_at IS NULL AND announce_attempts<5 ORDER BY closed_at LIMIT 2", [], id => announce(ctx, id));
  await each('SELECT id FROM giveaways WHERE stale=1 AND message_id IS NOT NULL LIMIT 3', [], id => refresh(ctx, id));
  await ctx.db.batch([
    ['DELETE FROM giveaway_entries WHERE giveaway_id IN (SELECT id FROM giveaways WHERE closed_at<?)', [now - KEEP_ENTRIES]],
    ['DELETE FROM giveaways WHERE message_id IS NULL AND created_at<?', [now - 600]], // never got posted
  ]);
  return ctx.db.one("SELECT id, ends_at FROM giveaways WHERE status='active' AND message_id IS NOT NULL AND ends_at>? AND ends_at<=? ORDER BY ends_at LIMIT 1", [now, now + 60]);
}

/** Waits for a giveaway that ends within the minute, so the winners are drawn on time. If this fails, the next run does it. */
export async function drawOnTime(ctx, { id, ends_at }) {
  await ctx.sleep(Math.max(0, ends_at - ctx.clock()) * 1000);
  const g = await ctx.db.one("SELECT * FROM giveaways WHERE id=? AND status='active' AND ends_at<=?", [id, ctx.clock()]);
  if (!g || !(await draw(ctx, g, 'system'))) return;
  await announce(ctx, id);
  await refresh(ctx, id);
}

const mayRun = async (ctx, actor, interaction) => actor.rank >= RANKS.head || inEventTeam(ctx.db, ctx.config, interaction.member);

/** The giveaway a command is about: the given message, or the newest one in this channel. */
async function find(ctx, interaction, input, status) {
  if (input) {
    const id = String(input).trim().replace(/[<>]/g, '').match(/(?:^|[/-])(\d{17,20})\/?$/)?.[1];
    if (!id) throw new UserError('Paste the link of the giveaway message. Right-click it and choose **Copy Message Link**.');
    const g = await ctx.db.one('SELECT * FROM giveaways WHERE message_id=?', [id]);
    if (!g) throw new UserError('That message isn’t a giveaway.');
    if (g.status !== status) throw new UserError(status === 'active' ? 'That giveaway is already over.' : g.status === 'active' ? 'That giveaway hasn’t ended yet.' : 'That giveaway was cancelled.');
    return g;
  }
  const g = await ctx.db.one(`SELECT * FROM giveaways WHERE channel_id=? AND status=? AND message_id IS NOT NULL ORDER BY ${status === 'active' ? 'created_at' : 'closed_at'} DESC LIMIT 1`, [interaction.channel_id, status]);
  if (!g) throw new UserError(`There is no ${status === 'active' ? 'running' : 'finished'} giveaway in this channel. Add the link of the giveaway message.`);
  return g;
}

/** The server behind an invite link, once it is certain that the DevLounge bot can see who is in it. */
async function findServer(ctx, actor, input, endsAt) {
  const code = String(input).trim().match(/^<?(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([\w-]{2,100})\/?(?:\?\S*)?>?$/i)?.[1];
  if (!code) throw new UserError('For `server`, paste an invite link, such as `https://discord.gg/example`.');
  const invite = await ctx.discord.getInvite(code).catch(e => { throw e.status ? new UserError(explainDiscord(e)) : e; });
  if (!invite?.guild) throw new UserError('That invite doesn’t work. Ask for a new one that never expires.');
  const { id, name } = invite.guild;
  if (id === ctx.config.guildId) throw new UserError('That invite is for DevLounge. People are already here, so leave `server` empty.');
  if (invite.expires_at && Date.parse(invite.expires_at) / 1000 < endsAt) throw new UserError('That invite stops working before the giveaway ends. Ask for one that never expires.');
  if ((await inServer(ctx, id, actor.id)) === null)
    throw new UserError(`The DevLounge bot can’t see who is in **${escapeMd(name)}** yet. Someone who manages that server has to [add it there](https://discord.com/oauth2/authorize?client_id=${ctx.config.appId}&scope=bot&permissions=0&guild_id=${id}). It needs no permissions. Then run this command again.`);
  return { server_id: id, server_name: name, server_invite: `https://discord.gg/${code}` };
}

async function start(ctx, actor, interaction, o) {
  const prize = String(o.prize).trim();
  if (!prize) throw new UserError('Say what the prize is.');
  if (/^perm/i.test(String(o.duration).trim())) throw new UserError('Giveaways need an end, such as `3d`.');
  const seconds = parseDuration(o.duration, 'giveaway');
  if (seconds > MAX_LENGTH) throw new UserError('Giveaways can run for up to 60 days.');
  const { n } = await ctx.db.one("SELECT COUNT(*) AS n FROM giveaways WHERE status='active'");
  if (Number(n) >= MAX_ACTIVE) throw new UserError(`There are already ${MAX_ACTIVE} giveaways running. End one first.`);
  if (interaction.data.resolved?.users?.[o.host]?.bot) throw new UserError('A bot can’t host a giveaway.');
  const now = ctx.now();
  const g = {
    id: randomId(), channel_id: o.channel ?? interaction.channel_id, host_discord_id: o.host ?? actor.id, prize, details: o.details?.trim() || null,
    winner_count: o.winners ?? 1, required_role_id: o.role && o.role !== ctx.config.guildId ? o.role : null, status: 'active', created_at: now, ends_at: now + seconds,
    ...(o.server && await findServer(ctx, actor, o.server, now + seconds)),
  };
  const columns = Object.keys(g);
  await ctx.db.exec(`INSERT INTO giveaways (${columns}) VALUES (${columns.map(() => '?')})`, Object.values(g));
  try {
    g.message_id = (await ctx.discord.send(g.channel_id, { ...message(g, 0, []), nonce: `${g.id.slice(0, 24)}s`, enforce_nonce: true })).id;
  } catch (e) {
    await ctx.db.exec('DELETE FROM giveaways WHERE id=?', [g.id]);
    if ([50001, 50013].includes(e.code)) throw new UserError(`I can’t post in <#${g.channel_id}>. Give the DevLounge bot **View Channel**, **Send Messages** and **Embed Links** there.`);
    throw e.status ? new UserError(explainDiscord(e)) : e;
  }
  await ctx.db.batch([['UPDATE giveaways SET message_id=? WHERE id=?', [g.message_id, g.id]], audit(actor.id, 'start', g, clip(`${g.host_discord_id === actor.id ? '' : `for ${g.host_discord_id}: `}${prize}`, 200), now)]);
  return simple('🎉 Giveaway started', `[Open it](${messageUrl(ctx, g)}). It ends <t:${g.ends_at}:F>, and I’ll draw the winners.`, COLORS.ok);
}

/** Staff can enter a giveaway someone else hosts, but then they have no say in who wins it. */
async function mustNotHaveEntered(ctx, actor, g) {
  const entered = await ctx.db.one(
    `SELECT 1 AS found FROM giveaway_entries e LEFT JOIN alt_links l ON l.alt_discord_id=e.discord_id
      WHERE e.giveaway_id=?1 AND COALESCE(l.main_discord_id, e.discord_id)=COALESCE((SELECT main_discord_id FROM alt_links WHERE alt_discord_id=?2), ?2)`, [g.id, actor.id]);
  if (entered) throw new UserError('You entered this giveaway, so someone else on staff has to do that. It ends by itself when the time is up.');
}

async function endNow(ctx, actor, g) {
  if (g.ends_at > ctx.now()) await mustNotHaveEntered(ctx, actor, g);
  await ctx.db.exec("UPDATE giveaways SET ends_at=? WHERE id=? AND status='active' AND ends_at>?", [ctx.now(), g.id, ctx.now()]);
  if (!(await draw(ctx, g, actor.id))) return simple('Ending the giveaway', 'A lot of people who entered have left, so checking takes a little longer. The winners are posted within a few minutes.');
  const posted = await announce(ctx, g.id).then(() => true, e => (console.error('giveaway', g.id, e.message), false));
  await refresh(ctx, g.id).catch(e => console.error('giveaway', g.id, e.message));
  const winners = await winnersOf(ctx, g);
  return simple('Giveaway ended', `${winners.length ? `Winners: ${winners.map(mention).join(', ')}` : 'Nobody could be drawn.'}${posted ? '' : '\nI couldn’t post the result yet and will try again.'}`, posted ? COLORS.ok : COLORS.warn);
}

async function reroll(ctx, actor, g, replace) {
  await mustNotHaveEntered(ctx, actor, g);
  const current = await winnersOf(ctx, g);
  if (replace && !current.includes(replace)) throw new UserError('That person isn’t a winner of this giveaway.');
  if (!replace && current.length > 1) throw new UserError('This giveaway has several winners. Choose which one to replace with `user`.');
  const old = replace ?? current[0] ?? null, now = ctx.now();
  if (g.closed_at < now - KEEP_ENTRIES) throw new UserError('The entries of that giveaway were already deleted, so nobody new can be drawn.');
  const before = await ctx.db.all('SELECT w.discord_id AS id, COALESCE(l.main_discord_id, w.discord_id) AS person FROM giveaway_winners w LEFT JOIN alt_links l ON l.alt_discord_id=w.discord_id WHERE w.giveaway_id=?', [g.id]);
  const { winners: [winner], gone, done } = await pick(ctx, g, 1, new Set(before.map(w => w.person)));
  if (!winner) {
    if (done) throw new UserError('Nobody else can win. Everyone else who entered has left, can’t enter any more or already won.');
    await drop(ctx, g, gone);
    throw new UserError('Many people who entered have left. Run the command again to keep looking.');
  }
  // Only counts if the old winner is still the winner, so two rerolls at once can't both replace them.
  const [changed] = await ctx.db.batch([
    old
      ? ['INSERT INTO giveaway_winners (giveaway_id, discord_id, created_at) SELECT giveaway_id, ?, created_at FROM giveaway_winners WHERE giveaway_id=? AND discord_id=? AND replaced_at IS NULL', [winner, g.id, old]]
      : ['INSERT INTO giveaway_winners (giveaway_id, discord_id, created_at) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM giveaway_winners WHERE giveaway_id=?1)', [g.id, winner, now]],
    ['UPDATE giveaway_winners SET replaced_at=? WHERE giveaway_id=? AND discord_id=? AND replaced_at IS NULL', [now, g.id, old]],
    ['UPDATE giveaways SET stale=1 WHERE id=?', [g.id]],
    audit(actor.id, 'reroll', g, `${old ?? 'nobody'} -> ${winner}`, now),
  ]);
  if (!changed.rowsAffected) throw new UserError('Someone else just rerolled this giveaway.');
  const posted = await ctx.discord.send(g.channel_id, congratulate(g, [winner])).then(() => true, e => (console.error('giveaway', g.id, e.message), false));
  await refresh(ctx, g.id).catch(e => console.error('giveaway', g.id, e.message));
  return simple('🎉 New winner', `${mention(winner)} won${old ? ` instead of ${mention(old)}` : ''}.${posted ? '' : ' I couldn’t post it in the channel, so please tell them.'}`, posted ? COLORS.ok : COLORS.warn);
}

export async function giveawayCommand(ctx, actor, interaction, sub, o) {
  if (!(await mayRun(ctx, actor, interaction))) throw new UserError('Giveaways are for Head Staff, Management and the Event Team.');
  if (sub === 'start') return start(ctx, actor, interaction, o);
  const g = await find(ctx, interaction, o.message, sub === 'reroll' ? 'ended' : 'active');
  if (sub === 'end') return endNow(ctx, actor, g);
  if (sub === 'reroll') return reroll(ctx, actor, g, o.user);
  const now = ctx.now();
  const [changed] = await ctx.db.batch([
    ["UPDATE giveaways SET status='cancelled', closed_at=?, stale=1 WHERE id=? AND status='active'", [now, g.id]],
    audit(actor.id, 'cancel', g, null, now),
  ]);
  if (!changed.rowsAffected) throw new UserError('That giveaway is already over.');
  await refresh(ctx, g.id).catch(e => console.error('giveaway', g.id, e.message));
  return simple('Giveaway cancelled', 'Nobody wins, and the message now says so.', COLORS.ok);
}

/** The Enter button, and the Leave button in its private reply. */
export async function giveawayButton(ctx, interaction, action, id) {
  const user = interaction.member.user.id, now = ctx.now();
  const g = await ctx.db.one('SELECT * FROM giveaways WHERE id=?', [id]);
  if (!g || g.status !== 'active' || g.ends_at <= now) throw new UserError('This giveaway is over.');
  if (action === 'leave') {
    const left = await ctx.db.exec('DELETE FROM giveaway_entries WHERE giveaway_id=? AND discord_id=?', [id, user]);
    if (left.rowsAffected) await ctx.db.exec('UPDATE giveaways SET stale=1 WHERE id=?', [id]);
    return simple('You left the giveaway', 'You can enter again until it ends.');
  }
  if (user === g.host_discord_id) throw new UserError('You’re hosting this giveaway, so you can’t enter it.');
  if (g.required_role_id && !(interaction.member.roles ?? []).includes(g.required_role_id)) throw new UserError(`You need the <@&${g.required_role_id}> role to enter.`);
  if (g.server_id) {
    const joined = await inServer(ctx, g.server_id, user);
    if (joined === null) throw new UserError(`I can’t check who is in **${serverName(g)}** right now, so nobody can enter. Please tell <@${g.host_discord_id}>.`);
    if (!joined) return { ...simple('One more step', `Join **${serverName(g)}** first, then press **Enter** again.`, COLORS.warn), components: [{ type: 1, components: [joinButton(g)] }] };
  }
  const other = await ctx.db.one(
    `SELECT 1 AS found FROM giveaway_entries e LEFT JOIN alt_links l ON l.alt_discord_id=e.discord_id
      WHERE e.giveaway_id=?1 AND e.discord_id<>?2 AND COALESCE(l.main_discord_id, e.discord_id)=COALESCE((SELECT main_discord_id FROM alt_links WHERE alt_discord_id=?2), ?2)`, [id, user]);
  if (other) throw new UserError('An account linked to yours is already in, and it’s one entry per person. If that’s a mistake, ask staff.');
  // Checked again here, so nobody gets in while the winners are being drawn.
  const joined = await ctx.db.exec("INSERT OR IGNORE INTO giveaway_entries (giveaway_id, discord_id, created_at) SELECT id, ?, ? FROM giveaways WHERE id=? AND status='active'", [user, now, id]);
  if (joined.rowsAffected) await ctx.db.exec('UPDATE giveaways SET stale=1 WHERE id=?', [id]);
  return {
    ...simple(joined.rowsAffected ? '🎉 You’re in!' : 'You’re already in', `Good luck! The winner is drawn <t:${g.ends_at}:R>. Stay in ${g.server_id ? `DevLounge and **${serverName(g)}**` : 'the server'} until then.`, COLORS.ok),
    components: [{ type: 1, components: [{ type: 2, style: 2, label: 'Leave the giveaway', custom_id: `gw:leave:${id}` }] }],
  };
}
