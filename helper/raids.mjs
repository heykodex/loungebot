/**
 * Notices raids and carries out raid mode. On its own it only does things that wear off or can be undone:
 * pausing invites and timing out people who just joined. Kicking needs a member of staff.
 */
import { startRaid } from '../src/raids.mjs';

const MINUTE = 60, DAY = 86400;
const JOINS = 10, YOUNG = 14 * DAY;                 // a raid: this many joins in a minute, at least half with new accounts
const HOLD = 3600, LOOK_BACK = 10 * MINUTE;         // how long new people are held; how far back /raid on looks
const NEW_HERE = 7 * DAY, BURST = 8, BURST_TIME = 6, SPREAD = 5, SPREAD_TIME = 15; // spam: 8 messages in 6 seconds, or 5 channels in 15
const SPAMMERS = 3;                                 // this many new spammers in a minute is a raid too
const CALM = 30 * MINUTE;                           // after staff undo a raid, only ask them instead of acting
const QUIET = 30 * MINUTE;                          // time between "lots of people are joining" notes
const born = id => Number((BigInt(id) >> 22n) + 1420070400000n) / 1000;

export function createRaids({ db, actions, settings, now, warn }) {
  let joins = [], spammers = [], current = null, noted = -Infinity, permissionNoted = -Infinity, calmUntil = -Infinity, busy = false, shown = '';
  const chat = new Map();

  const enabled = () => !!settings.alertChannel;
  async function problem(e, doing, needs) {
    if (e.code === 10007) return; // they left
    console.error('raid', doing, e.message);
    if (e.code !== 50013 || now() - permissionNoted < QUIET) return;
    permissionNoted = now();
    await warn(`⚠️ LoungeBot isn’t allowed to ${doing}. It needs **${needs}**, and its role has to be above theirs.`);
  }

  async function hold(raid, userId) {
    const until = now() + HOLD;
    // Only while the raid is still on: staff may have undone it a second ago, and then nobody would let this person go.
    const added = await db.exec("INSERT OR IGNORE INTO raid_members (raid_id, discord_id, held_at, held_until) SELECT id,?,?,? FROM raids WHERE id=? AND status='active'", [userId, now(), until, raid.id]);
    if (added.rowsAffected) await actions.timeout(userId, until, 'Raid mode').catch(e => problem(e, 'time out new people', 'Moderate Members'));
    else {
      const latest = await db.one('SELECT status, undo_by FROM raids WHERE id=?', [raid.id]);
      if (latest.status !== 'active') { over(latest); return false; }
    }
    return true;
  }
  /** A raid ended: its joins no longer count towards the next one. */
  function over(raid) {
    current = null; joins = []; spammers = [];
    if (raid.undo_by) calmUntil = now() + CALM;
  }

  async function start(reason, who) {
    const { raid } = await startRaid(db, { by: 'system', reason, now: now() });
    if (!raid) return;
    current = raid;
    for (const id of who) await hold(raid, id);
    await tick();
  }

  /** Returns true if this person is being held, so they aren't welcomed. */
  async function onJoin({ userId }) {
    if (!enabled()) return false;
    const at = now();
    joins = joins.filter(j => at - j.at <= LOOK_BACK);
    const known = await db.one('SELECT 1 AS found FROM member_levels WHERE discord_id=? AND xp>0', [userId]);
    if (known) return false; // someone who has chatted here before
    joins.push({ userId, at });
    if (current) {
      if (await hold(current, userId)) return true;
      joins.push({ userId, at });
    }
    const burst = joins.filter(j => at - j.at <= MINUTE), young = burst.filter(j => at - born(j.userId) < YOUNG).length;
    if (burst.length < JOINS) return false;
    if (young * 2 >= burst.length && at >= calmUntil) {
      await start(`${burst.length} people joined within a minute, and ${young} of them have accounts under 14 days old.`, burst.map(j => j.userId));
      return true;
    }
    if (at - noted >= QUIET) {
      noted = at;
      await actions.send(settings.alertChannel, {
        embeds: [{ title: 'Lots of people are joining', description: `${burst.length} people joined within a minute. ${at < calmUntil ? 'You just undid raid mode, so I did nothing this time.' : 'Their accounts are mostly older, so I did nothing. It could be a shoutout.'}`, color: 0xf5b82e }],
        components: [{ type: 1, components: [{ type: 2, style: 4, label: 'It’s a raid', custom_id: 'raid:on' }] }], allowedMentions: { parse: [] },
      });
    }
    return false;
  }

  /** Someone new writing far too fast. Only looks at when and where, not at what they write. */
  async function onMessage({ userId, channelId, messageId, joinedAt, staff }) {
    const at = now();
    if (!enabled() || staff || !joinedAt || at - joinedAt > NEW_HERE) return false;
    if (chat.size > 2000) for (const [id, list] of chat) if (at - list.at(-1).at > MINUTE) chat.delete(id);
    const list = (chat.get(userId) ?? []).filter(m => at - m.at <= MINUTE);
    list.push({ at, channelId, messageId });
    chat.set(userId, list);
    const fast = list.filter(m => at - m.at <= BURST_TIME).length >= BURST;
    const spread = new Set(list.filter(m => at - m.at <= SPREAD_TIME).map(m => m.channelId)).size >= SPREAD;
    if (!fast && !spread) return false;
    chat.delete(userId);
    spammers = [...spammers.filter(s => at - s.at <= MINUTE && s.userId !== userId), { userId, at }];
    if (!current || !(await hold(current, userId))) await actions.timeout(userId, at + HOLD, 'Spam from a new member').catch(e => problem(e, 'time out a spammer', 'Moderate Members'));
    for (const [channel, ids] of Map.groupBy(list, m => m.channelId)) await actions.remove(channel, ids.map(m => m.messageId)).catch(e => problem(e, 'delete spam', 'Manage Messages'));
    if (current) return true;
    if (spammers.length >= SPAMMERS && at >= calmUntil) await start(`${spammers.length} new members started spamming at the same time.`, [...new Set([...spammers, ...joins].map(p => p.userId))]);
    else await actions.send(settings.alertChannel, { embeds: [{ title: 'Spam stopped', description: `<@${userId}> joined <t:${Math.floor(joinedAt)}:R> and sent ${list.length} messages ${fast ? 'within seconds' : 'across several channels'}. I timed them out for an hour and removed those messages.`, color: 0xf5b82e }], allowedMentions: { parse: [] } });
    return true;
  }

  async function counts(raid) {
    const rows = await db.all('SELECT state, COUNT(*) AS n FROM raid_members WHERE raid_id=? GROUP BY state', [raid.id]);
    return { held: 0, released: 0, kicked: 0, ...Object.fromEntries(rows.map(r => [r.state, Number(r.n)])) };
  }
  function alert(raid, n, paused) {
    const active = raid.status === 'active', lines = [raid.reason, ''];
    if (active) lines.push(paused ? `• Invites are paused until <t:${raid.ends_at}:t>` : '• ⚠️ I couldn’t pause invites. Do it in Server Settings → Invites');
    if (n.held) lines.push(`• **${n.held}** new ${n.held === 1 ? 'person' : 'people'} can’t talk, for up to an hour`);
    if (n.kicked) lines.push(`• **${n.kicked}** kicked${raid.kick_by ? ` by <@${raid.kick_by}>` : ''}`);
    if (raid.undo_by) lines.push(`• Undone by <@${raid.undo_by}>${n.released ? `, and **${n.released}** can talk again` : ''}`);
    const buttons = raid.undo_by ? [] : [
      ...(n.held ? [{ type: 2, style: 4, label: 'Kick them', custom_id: `raid:kick:${raid.id}` }] : []),
      ...(active || n.held ? [{ type: 2, style: 2, label: n.kicked ? 'Turn off' : 'False alarm, undo', custom_id: `raid:undo:${raid.id}` }] : []),
    ];
    return { embeds: [{ title: active ? '🚨 Raid mode is on' : 'Raid mode is off', description: lines.join('\n'), color: active ? 0xff4d6a : 0x8b95a7 }], components: buttons.length ? [{ type: 1, components: buttons }] : [] };
  }

  async function release(raid) {
    if (!(await db.one("SELECT 1 AS found FROM raids WHERE status='active'"))) await actions.pauseInvites(null).catch(e => problem(e, 'turn invites back on', 'Manage Server'));
    for (const p of await db.all("SELECT * FROM raid_members WHERE raid_id=? AND state='held'", [raid.id])) {
      // A mute that staff gave in the meantime stays.
      const muted = await db.one("SELECT 1 AS found FROM moderation_records WHERE target_discord_id=? AND action='mute' AND status='active' AND expires_at>?", [p.discord_id, now()]);
      const until = muted ? null : await actions.timedOutUntil(p.discord_id).catch(() => null);
      if (until && until <= p.held_until + 5) await actions.timeout(p.discord_id, null, 'Raid mode undone').catch(e => problem(e, 'let people talk again', 'Moderate Members'));
      await db.exec("UPDATE raid_members SET state='released' WHERE raid_id=? AND discord_id=?", [raid.id, p.discord_id]);
    }
    await db.exec('UPDATE raids SET undo_done=1 WHERE id=?', [raid.id]);
  }
  async function kick(raid) {
    for (const p of await db.all("SELECT discord_id FROM raid_members WHERE raid_id=? AND state='held' AND held_at<=?", [raid.id, raid.kick_before])) {
      if ((await db.one('SELECT undo_by FROM raids WHERE id=?', [raid.id])).undo_by) break; // undone halfway
      try { await actions.kick(p.discord_id, 'Raid'); } catch (e) {
        if (e.code !== 10007) { await problem(e, 'kick people', 'Kick Members'); if (e.code === 50013) break; continue; }
      }
      await db.exec("UPDATE raid_members SET state='kicked' WHERE raid_id=? AND discord_id=? AND state='held'", [raid.id, p.discord_id]);
    }
    await db.exec('UPDATE raids SET kick_done=1 WHERE id=?', [raid.id]);
  }

  const paused = new Map();
  async function look(raid) {
    if (raid.status === 'active' && !raid.message_id) {
      paused.set(raid.id, await actions.pauseInvites(raid.ends_at).then(() => true, e => problem(e, 'pause invites', 'Manage Server').then(() => false)));
      if (raid.started_by !== 'system') for (const j of joins.filter(x => now() - x.at <= LOOK_BACK)) await hold(raid, j.userId);
    }
    if (raid.undo_by && !raid.undo_done) await release(raid);
    else if (raid.kick_by && !raid.kick_done) await kick(raid);
    const fresh = await db.one('SELECT * FROM raids WHERE id=?', [raid.id]), n = await counts(raid), body = alert(fresh, n, paused.get(raid.id) ?? true);
    if (!fresh.message_id) {
      const role = settings.alertRole;
      const sent = await actions.send(settings.alertChannel, { ...body, ...(role && { content: `<@&${role}>` }), allowedMentions: { roles: role ? [role] : [] } });
      await db.exec('UPDATE raids SET channel_id=?, message_id=? WHERE id=?', [settings.alertChannel, sent.id, raid.id]);
    } else if (shown !== JSON.stringify(body)) await actions.edit(fresh.channel_id, fresh.message_id, { ...body, allowedMentions: { parse: [] } });
    shown = JSON.stringify(body);
  }

  /** Every few seconds: catches up with what staff decided. */
  async function tick() {
    if (!enabled() || busy) return;
    busy = true;
    try {
      const ending = await db.all("UPDATE raids SET status='ended' WHERE status='active' AND ends_at<=? RETURNING *", [now()]);
      const open = await db.all("SELECT * FROM raids WHERE status='active' OR (undo_by IS NOT NULL AND undo_done=0) OR (kick_by IS NOT NULL AND kick_done=0)");
      const active = open.find(r => r.status === 'active') ?? null, was = current;
      if (was && active?.id !== was.id) over(open.find(r => r.id === was.id) ?? was);
      current = active;
      for (const raid of [...open, ...ending.filter(r => r.message_id && !open.some(o => o.id === r.id))]) await look(raid).catch(e => console.error('raid', raid.id, e.message));
    } finally { busy = false; }
  }

  return { onJoin, onMessage, tick, tidy: () => db.exec('DELETE FROM raid_members WHERE held_at<?', [now() - 30 * DAY]) };
}
