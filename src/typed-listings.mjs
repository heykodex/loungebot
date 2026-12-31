/**
 * Listings typed in a market channel. The live connection hands every message there to this. It keeps the message, sends it to the
 * website, which checks and posts it, and deletes the original. If the website is down it tries again, so nothing gets lost.
 *
 * The website tells people about listings it saved. Anything it didn't take comes back here, and goes to the person in a private
 * message with their own text, so they can fix it and send it again.
 */
import { web } from './marketplace.mjs';
import { clip } from './embeds.mjs';
import { person, quote } from './log-cards.mjs';

const TRIES = 5, A_DAY = 10, DAY = 86400_000, NOTE = 30_000, TIMEOUT = 25_000, ID = /^\d{17,20}$/;
const BLUE = 0x0a9bff, RED = 0xff5a6e;

/** `log` is the live connection: its storage, its Discord client and its clock. */
export function createTypedListings(log, { env, fetcher, now }) {
  const channels = new Set(String(env.TYPED_LISTING_CHANNEL_IDS ?? '').split(',').map(s => s.trim()).filter(c => ID.test(c)));
  const site = String(env.SITE_URL ?? '').replace(/\/$/, '');
  const ctx = { config: { siteUrl: site, staffApiSecret: env.STAFF_API_SECRET || null }, now: () => Math.floor(now() / 1000), fetch: (url, init) => fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) }) };
  const on = channels.size > 0 && !!site && !!ctx.config.staffApiSecret;
  const { sql } = log;
  // `at` is when to try next. A finished one stays for a day without its text, to count how many someone sent.
  sql.exec('CREATE TABLE IF NOT EXISTS typed (id TEXT PRIMARY KEY, user TEXT NOT NULL, sent INTEGER NOT NULL, at INTEGER, tries INTEGER NOT NULL DEFAULT 0, data TEXT) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS typed_notes (id TEXT PRIMARY KEY, channel TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID');

  const done = id => sql.exec('UPDATE typed SET at=NULL, data=NULL WHERE id=?', id);
  const remove = (channel, id) => log.discord.deleteMessages(channel, [id]).catch(e => { if (e.code !== 10008) throw e; }); // 10008: already gone

  /** Tells one person privately. With DMs closed, a short note in the channel says so and disappears. */
  async function tell(m, title, text, color) {
    const embeds = [{ title, description: text, color, ...(m.text && { fields: [{ name: 'What you wrote', value: `\`\`\`\n${clip(m.text.replaceAll('```', "'''"), 1000)}\n\`\`\`` }] }) }];
    const components = [{ type: 1, components: [{ type: 2, style: 5, label: 'Read the rules', url: `${site}/marketplace/rules` }, { type: 2, style: 5, label: 'Use the form instead', url: `${site}/marketplace/new` }] }];
    try { await log.discord.dm(m.user.id, { embeds, components, allowed_mentions: { parse: [] } }); } catch (e) {
      if (e.code !== 50007) return void console.error('typed listing DM', e.message);
      const note = await log.discord.send(m.channel, { content: `<@${m.user.id}>, your listing wasn’t posted, and I can’t message you to say why. Allow direct messages from this server and send it again, or use ${site}/marketplace/new`, flags: 4, allowed_mentions: { users: [m.user.id] } });
      sql.exec('INSERT OR REPLACE INTO typed_notes VALUES (?,?,?)', note.id, m.channel, now() + NOTE);
    }
  }

  async function handle(row) {
    const m = JSON.parse(row.data), today = Number(log.rows('SELECT COUNT(*) n FROM typed WHERE user=? AND sent>? AND sent<=?', m.user.id, now() - DAY, row.sent)[0].n);
    if (today > A_DAY) { // stops one person from using up the day's checks
      await remove(m.channel, m.id);
      if (today === A_DAY + 1) await tell(m, 'That’s enough listings for today', `You’ve sent ${A_DAY} in the last day. Try again tomorrow.`, BLUE);
      return done(m.id);
    }
    // Pictures are gone once the message is, so with pictures the website reads it first.
    if (!m.files.length) await remove(m.channel, m.id);
    const res = await web(ctx, { action: 'typed', userId: m.user.id, channelId: m.channel, messageId: m.id, text: m.text, files: m.files });
    if (m.files.length) await remove(m.channel, m.id);
    done(m.id);
    if (res.state === 'fix') await tell(m, 'Your listing isn’t posted yet', `${res.message}\n\nFix it, then send it again in <#${m.channel}>.`, BLUE);
    if (res.state === 'refused') {
      log.add({ title: 'Listing refused by the automatic check', tone: 'bad', user: m.user, text: `**In:** <#${m.channel}>\n**Why:** ${res.message}`, fields: [['Message', quote(m.text)]], at: ctx.now() });
      await tell(m, 'Your listing wasn’t posted', `${res.message}\n\nIf that’s wrong, [open a ticket](${site}/tickets/new/market).`, RED);
    }
  }

  let working = null;
  async function work() {
    for (const n of log.rows('SELECT id, channel FROM typed_notes WHERE at<=?', now())) {
      sql.exec('DELETE FROM typed_notes WHERE id=?', n.id);
      await remove(n.channel, n.id).catch(e => console.error('typed listing note', e.message));
    }
    sql.exec('DELETE FROM typed WHERE at IS NULL AND sent<?', now() - DAY);
    for (let row; (row = log.rows('SELECT * FROM typed WHERE at<=? ORDER BY sent, id LIMIT 1', now())[0]);) {
      const tries = Number(row.tries) + 1;
      // Written down first: if the program stops halfway, it comes back to this later.
      sql.exec('UPDATE typed SET tries=?, at=? WHERE id=?', tries, now() + Math.min(600_000, 15_000 * 2 ** tries), row.id);
      try { await handle(row); } catch (e) {
        console.error('typed listing', row.id, e.message);
        if (tries < TRIES) continue;
        const m = JSON.parse(row.data);
        done(row.id);
        await remove(m.channel, m.id).catch(() => {});
        log.add({ title: 'A listing couldn’t be checked', tone: 'warn', user: m.user, text: `**In:** <#${m.channel}>\nThe website didn’t answer, or the DevLounge bot can’t delete messages there.`, at: ctx.now() });
        await tell(m, 'Your listing couldn’t be checked', 'Something is wrong on our side. Try again later, or use the form.', BLUE).catch(() => {});
      }
    }
  }

  return {
    has: channel => on && channels.has(channel),
    /** Called while the event is being saved, so a listing is never half received. */
    take(d) {
      const m = { id: d.id, channel: d.channel_id, user: person(d.author), text: d.content ?? '', files: (d.attachments ?? []).slice(0, 10).map(a => ({ url: a.url, size: a.size })) };
      sql.exec('INSERT OR IGNORE INTO typed (id, user, sent, at, data) VALUES (?,?,?,?,?)', d.id, m.user.id, now(), now(), JSON.stringify(m));
    },
    /** When it next has something to do. */
    next() {
      const at = log.rows('SELECT MIN(at) at FROM (SELECT at FROM typed WHERE at IS NOT NULL UNION ALL SELECT at FROM typed_notes)')[0]?.at;
      return at == null || working ? Infinity : Number(at);
    },
    /** One run at a time. It never holds up the connection itself. */
    run() {
      if (this.next() > now()) return working;
      working = work().catch(e => console.error('typed listings', e.stack ?? e.message)).finally(() => { working = null; return log.plan(); });
      return working;
    },
  };
}
