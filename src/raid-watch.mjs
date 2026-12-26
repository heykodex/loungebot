/**
 * Notices raids and carries out raid mode. Part of the every-minute check in watch.mjs. On its own it only does things that
 * wear off or can be undone: pausing invites and timing out people who just joined. Kicking needs a member of staff.
 */
import { rankOf } from './permissions.mjs';
import { startRaid } from './raids.mjs';
import { each, timeOf } from './watch.mjs';

const MINUTE = 60, DAY = 86400;
const JOINS = 10, YOUNG = 14 * DAY;                 // a raid: this many joins in a minute, at least half with new accounts
const HOLD = 3600, LOOK_BACK = 10 * MINUTE;         // how long new people are held; how far back /raid on looks
const BURST = 8, BURST_TIME = 6, SPREAD = 5, SPREAD_TIME = 15; // spam: 8 messages in 6 seconds, or 5 channels in 15
const SPAMMERS = 3;                                 // this many new spammers in a minute is a raid too
const CALM = 30 * MINUTE;                           // after staff undo a raid, only ask them instead of acting
const QUIET = 30 * MINUTE;                          // time between "lots of people are joining" notes
const isYoung = j => j.at - timeOf(j.id) / 1000 < YOUNG;
const ids = list => JSON.stringify([...new Set(list)]);

/** The first group of `size` things that happened within `seconds`, with everything after its start. */
function burst(list, size, seconds) {
  for (let i = 0; i + size <= list.length; i++) if (list[i + size - 1].at - list[i].at <= seconds) return list.filter(x => x.at >= list[i].at && x.at - list[i].at <= seconds);
  return null;
}

export function createRaidWatch({ ctx, settings, state, room, warn }) {
  const { db, discord, config } = ctx, now = ctx.now(), guild = config.guildId;
  state.joins = (state.joins ?? []).filter(j => now - j.at <= LOOK_BACK);
  state.spammers = (state.spammers ?? []).filter(s => now - s.at <= 2 * MINUTE);
  const calm = () => now < (state.calmUntil ?? 0);
  const post = payload => discord.send(settings.alertChannel, { allowed_mentions: { parse: [] }, ...payload });

  async function problem(e, doing, needs) {
    if (e.code === 10007) return; // they left
    console.error('raid', doing, e.message);
    if (e.code === 50013 || e.code === 50001) await warn(`raid:${needs}`, `The DevLounge bot isn’t allowed to ${doing}. It needs **${needs}**, and its role has to be above theirs.`);
  }
  const active = () => db.one("SELECT * FROM raids WHERE status='active'");
  /** Written down first, all at once. `act` then times them out as fast as it is allowed to. */
  const hold = who => db.exec(`INSERT OR IGNORE INTO raid_members (raid_id, discord_id, held_at, held_until) SELECT r.id, p.value, ?1, ?2 FROM raids r, json_each(?3) p WHERE r.status='active'`, [now, now + HOLD, ids(who)]);

  /** Looks at what is new. Returns everyone who is held, so they aren't welcomed. */
  async function look({ joins, messages, recent }) {
    const spam = await findSpam(messages, recent);
    if (joins.length) {
      // Someone who has chatted here before is never held for joining.
      const known = new Set((await db.all('SELECT discord_id FROM member_levels WHERE xp>0 AND discord_id IN (SELECT value FROM json_each(?))', [ids(joins.map(j => j.id))])).map(r => r.discord_id));
      joins = joins.filter(j => !known.has(j.id)).map(({ id, at }) => ({ id, at }));
      state.joins = [...state.joins, ...joins].slice(-500);
    }
    const raid = joins.length || spam.length ? await active() : null;
    if (raid) {
      const who = [...joins.map(j => j.id), ...spam.map(s => s.id)];
      await hold(who);
      return new Set(who);
    }
    const group = joins.length ? burst(state.joins, JOINS, MINUTE) : null, young = group?.filter(isYoung).length ?? 0;
    const many = state.spammers.length >= SPAMMERS && burst(state.spammers, SPAMMERS, MINUTE);
    if (!calm() && ((group && young * 2 >= group.length) || many)) {
      await startRaid(db, { by: 'system', now, reason: many ? `${state.spammers.length} new members started spamming at the same time.` : `${group.length} people joined within a minute, and ${young} of them have accounts under 14 days old.` });
      // Everyone since it began, not only the first minute of it.
      const from = Math.min(...[group?.[0].at, many && state.spammers[0].at - LOOK_BACK].filter(Boolean));
      const who = [...state.joins.filter(j => j.at >= from), ...state.spammers].map(p => p.id);
      await hold(who);
      return new Set(who);
    }
    for (const s of spam) await stopSpammer(s);
    if (group && now - (state.noted ?? -Infinity) >= QUIET) {
      state.noted = now;
      await post({
        embeds: [{ title: 'Lots of people are joining', description: `${group.length} people joined within a minute. ${calm() ? 'You just undid raid mode, so I did nothing this time.' : 'Their accounts are mostly older, so I did nothing. It could be a shoutout.'}`, color: 0xf5b82e }],
        components: [{ type: 1, components: [{ type: 2, style: 4, label: 'It’s a raid', custom_id: 'raid:on' }] }],
      }).catch(e => problem(e, 'post in the raid alert channel', 'Send Messages'));
    }
    return new Set(spam.map(s => s.id));
  }

  /** New members writing far too fast. Only looks at when and where, not at what they write. */
  async function findSpam(messages, recent) {
    const found = [];
    for (const [id, list] of Map.groupBy(messages.filter(m => recent[m.user]), m => m.user)) {
      const fast = !!burst(list, BURST, BURST_TIME);
      const spread = list.some((m, i) => new Set(list.slice(i).filter(x => x.at - m.at <= SPREAD_TIME).map(x => x.channel)).size >= SPREAD);
      if (!fast && !spread) continue;
      if (room() < 6) break;
      const member = await discord.getMember(guild, id).catch(() => null);
      if (member && await rankOf(db, config, id, member.roles)) continue; // new, but staff
      found.push({ id, at: list[0].at, joined: recent[id], fast, list });
    }
    state.spammers = [...state.spammers.filter(s => !found.some(f => f.id === s.id)), ...found.map(({ id, at }) => ({ id, at }))].sort((a, b) => a.at - b.at);
    for (const s of found) for (const [channel, list] of Map.groupBy(s.list, m => m.channel)) {
      if (room() < 4) break;
      await discord.deleteMessages(channel, list.slice(0, 100).map(m => m.id)).catch(e => problem(e, 'delete spam', 'Manage Messages'));
    }
    return found;
  }
  async function stopSpammer(s) {
    if (room() < 2) return;
    const stopped = await discord.timeout(guild, s.id, now + HOLD, 'Spam from a new member').then(() => true, async e => { await problem(e, 'time out a spammer', 'Moderate Members'); return false; });
    if (stopped) await post({ embeds: [{ title: 'Spam stopped', description: `<@${s.id}> joined <t:${s.joined}:R> and sent ${s.list.length} messages ${s.fast ? 'within seconds' : 'across several channels'}. I timed them out for an hour and removed those messages.`, color: 0xf5b82e }] }).catch(e => problem(e, 'post in the raid alert channel', 'Send Messages'));
  }

  async function counts(raid) {
    const n = { held: 0, waiting: 0, released: 0, kicked: 0 };
    for (const r of await db.all('SELECT state, applied, COUNT(*) AS n FROM raid_members WHERE raid_id=? GROUP BY state, applied', [raid.id])) n[r.state === 'held' && !Number(r.applied) ? 'waiting' : r.state] += Number(r.n);
    return n;
  }
  function alert(raid, n) {
    const on = raid.status === 'active', lines = [raid.reason, ''], all = n.held + n.waiting;
    if (on) lines.push(state.paused?.[raid.id] !== false ? `• Invites are paused until <t:${raid.ends_at}:t>` : '• ⚠️ I couldn’t pause invites. Do it in Server Settings → Invites');
    if (n.held) lines.push(`• **${n.held}** new ${n.held === 1 ? 'person' : 'people'} can’t talk, for up to an hour`);
    if (on && n.waiting) lines.push(`• **${n.waiting}** more are next. I can only do some every minute`);
    if (n.kicked) lines.push(`• **${n.kicked}** kicked${raid.kick_by ? ` by <@${raid.kick_by}>` : ''}`);
    if (raid.undo_by) lines.push(`• Undone by <@${raid.undo_by}>${n.released ? `, and **${n.released}** can talk again` : ''}`);
    const buttons = raid.undo_by ? [] : [
      ...(all ? [{ type: 2, style: 4, label: 'Kick them', custom_id: `raid:kick:${raid.id}` }] : []),
      ...(on || all ? [{ type: 2, style: 2, label: n.kicked ? 'Turn off' : 'False alarm, undo', custom_id: `raid:undo:${raid.id}` }] : []),
    ];
    return { embeds: [{ title: on ? '🚨 Raid mode is on' : 'Raid mode is off', description: lines.join('\n'), color: on ? 0xff4d6a : 0x8b95a7 }], components: buttons.length ? [{ type: 1, components: buttons }] : [] };
  }

  const mark = (raid, who, set) => (who.length ? db.exec(`UPDATE raid_members SET ${set} WHERE raid_id=? AND state='held' AND discord_id IN (SELECT value FROM json_each(?))`, [raid.id, ids(who)]) : null);
  const KEEP = 4; // requests kept for writing down the result and updating the alert

  async function timeOutPeople(raid) {
    const waiting = await db.all("SELECT discord_id, held_until FROM raid_members WHERE raid_id=? AND state='held' AND applied=0 ORDER BY held_at, discord_id LIMIT 200", [raid.id]), done = [];
    await each(waiting, 1, () => room() - KEEP, p => discord.timeout(guild, p.discord_id, Number(p.held_until), 'Raid mode').then(() => done.push(p.discord_id), async e => {
      if (e.status !== 429 && e.status < 500) done.push(p.discord_id); // they left, or the bot isn't allowed to: trying again won't help
      await problem(e, 'time out new people', 'Moderate Members');
    }));
    await mark(raid, done, 'applied=1');
  }
  async function release(raid) {
    // A mute that staff gave in the meantime stays, and so does a longer timeout.
    const people = await db.all(`SELECT m.discord_id, m.held_until, m.applied, EXISTS (SELECT 1 FROM moderation_records r WHERE r.target_discord_id=m.discord_id AND r.action='mute' AND r.status='active' AND r.expires_at>?) AS muted
      FROM raid_members m WHERE m.raid_id=? AND m.state='held' LIMIT 200`, [now, raid.id]);
    const skip = p => !Number(p.applied) || Number(p.muted), done = people.filter(skip).map(p => p.discord_id);
    await each(people.filter(p => !skip(p)), 2, () => room() - KEEP, async p => {
      try {
        const member = await discord.getMember(guild, p.discord_id), until = member?.communication_disabled_until && Date.parse(member.communication_disabled_until) / 1000;
        if (until && until > now && until <= Number(p.held_until) + 5) await discord.timeout(guild, p.discord_id, null, 'Raid mode undone');
        done.push(p.discord_id);
      } catch (e) {
        if (e.status !== 429 && e.status < 500) done.push(p.discord_id);
        await problem(e, 'let people talk again', 'Moderate Members');
      }
    });
    await mark(raid, done, "state='released'");
    if (done.length === people.length && people.length < 200) await db.exec('UPDATE raids SET undo_done=1 WHERE id=?', [raid.id]);
  }
  async function kick(raid) {
    const people = await db.all("SELECT discord_id FROM raid_members WHERE raid_id=? AND state='held' AND held_at<=? LIMIT 200", [raid.id, raid.kick_before]), done = [];
    let refused = false;
    await each(people, 1, () => (refused ? 0 : room() - KEEP), p => discord.kick(guild, p.discord_id, 'Raid').then(() => done.push(p.discord_id), async e => {
      if (e.code === 10007) return void done.push(p.discord_id);
      if (e.code === 50013) refused = true;
      await problem(e, 'kick people', 'Kick Members');
    }));
    await mark(raid, done, "state='kicked'");
    if (refused || (done.length === people.length && people.length < 200)) await db.exec('UPDATE raids SET kick_done=1 WHERE id=?', [raid.id]);
  }

  /** Catches up with what was noticed and what staff decided. */
  async function act() {
    if (room() < 8) return;
    const [, , found] = await db.batch([
      ["UPDATE raids SET status='ended' WHERE status='active' AND ends_at<=?", [now]],
      ['DELETE FROM raid_members WHERE held_at<?', [now - 30 * DAY]],
      ["SELECT * FROM raids WHERE status='active' OR (undo_by IS NOT NULL AND undo_done=0) OR (kick_by IS NOT NULL AND kick_done=0) OR id=? ORDER BY started_at", [state.current ?? '']],
    ]);
    for (const raid of found.rows) await one(raid).catch(e => console.error('raid', raid.id, e.message));
  }
  async function one(raid) {
    const on = raid.status === 'active';
    if (!on && (state.current === raid.id || (raid.undo_by && !Number(raid.undo_done)))) { // it just ended: its joins no longer count towards the next one
      state.current = null; state.joins = []; state.spammers = [];
      if (raid.undo_by) state.calmUntil = now + CALM;
    }
    if (on && state.current !== raid.id) {
      state.current = raid.id;
      state.paused = { [raid.id]: await discord.pauseInvites(guild, Number(raid.ends_at)).then(() => true, async e => { await problem(e, 'pause invites', 'Manage Server'); return false; }) };
      if (raid.started_by !== 'system') await hold(state.joins.map(j => j.id));
    }
    // Staff hear about it before the slow part, not after.
    if (!raid.message_id) raid = await announce(raid);
    if (raid.undo_by && !Number(raid.undo_done)) await release(raid);
    else if (raid.kick_by && !Number(raid.kick_done)) await kick(raid);
    else if (on) await timeOutPeople(raid);
    const fresh = await db.one('SELECT * FROM raids WHERE id=?', [raid.id]), body = alert(fresh, await counts(raid)), shown = JSON.stringify(body);
    if (!fresh.message_id || state.shown === shown) return;
    await discord.editMessage(fresh.channel_id, fresh.message_id, { ...body, allowed_mentions: { parse: [] } }).then(() => { state.shown = shown; }, e => problem(e, 'update the raid alert', 'View Channel'));
  }
  async function announce(raid) {
    const role = settings.alertRole;
    try {
      const sent = await post({ ...alert(raid, await counts(raid)), ...(role && raid.status === 'active' && { content: `<@&${role}>`, allowed_mentions: { roles: [role] } }) });
      await db.exec('UPDATE raids SET channel_id=?, message_id=? WHERE id=?', [settings.alertChannel, sent.id, raid.id]);
      return { ...raid, channel_id: settings.alertChannel, message_id: sent.id };
    } catch (e) { await problem(e, 'post in the raid alert channel', 'Send Messages'); return raid; }
  }
  return { look, act };
}
