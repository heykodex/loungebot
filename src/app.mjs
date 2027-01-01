/** The bot Worker. Discord calls POST /interactions; a cron trigger expires mutes and bans, ends giveaways, and gives XP, welcomes and raid protection. */
import { wrap } from './db.mjs';
import { createDiscord } from './discord.mjs';
import { runGiveaways, drawOnTime } from './giveaways.mjs';
import { handleInteraction } from './interactions.mjs';
import { handleStaffAction } from './internal.mjs';
import { housekeeping } from './moderation.mjs';
import { feedLog } from './site-log.mjs';
import { watch } from './watch.mjs';
import { readWatchSettings } from './watch-settings.mjs';

const REQUIRED = ['DISCORD_APP_ID', 'DISCORD_PUBLIC_KEY', 'DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID', 'TURSO_DATABASE_URL', 'SITE_URL'];
const TEXT = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

/** Dependencies are injected so the same code runs in Workers and in tests. */
export function createApp({ createClient, fetcher = (...a) => fetch(...a), now = () => Math.floor(Date.now() / 1000), clock = now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  function context(env) {
    const missing = REQUIRED.filter(k => !env[k]);
    if (missing.length) return { missing };
    // One client per request: Workers don't allow I/O objects to be shared between requests.
    // Outgoing requests are counted, because Cloudflare limits them. The database client uses one or two extra to connect.
    let requests = 2;
    const counted = (...a) => { requests++; return fetcher(...a); };
    const client = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
    const db = wrap({ execute: q => { requests++; return client.execute(q); }, batch: (...a) => { requests++; return client.batch(...a); } });
    const config = {
      siteUrl: env.SITE_URL.replace(/\/$/, ''), appId: env.DISCORD_APP_ID, publicKey: env.DISCORD_PUBLIC_KEY, guildId: env.DISCORD_GUILD_ID,
      logChannelId: env.STAFF_LOG_CHANNEL_ID || null, staffApiSecret: env.STAFF_API_SECRET || null,
      staffUrl: env.STAFF_URL?.replace(/\/$/, '') || `https://staff.${new URL(env.SITE_URL).hostname}`,
      verifyUrl: env.VERIFY_URL ?? `https://verify.${new URL(env.SITE_URL).hostname}`,
      panelImages: /^https:\/\/\S+$/.test(env.PANEL_IMAGES_URL ?? '') ? env.PANEL_IMAGES_URL.replace(/\/$/, '') : null,
      eventTeamRoleIds: String(env.EVENT_TEAM_ROLE_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean),
      levelCards: /^https:\/\/\S+$/.test(env.LEVEL_CARDS_URL ?? '') ? env.LEVEL_CARDS_URL.replace(/\/$/, '') : null,
      managementUserIds: String(env.MANAGEMENT_USER_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean),
    };
    const discord = createDiscord({ token: env.DISCORD_BOT_TOKEN, fetcher: counted, sleep });
    return {
      live: env.LOG ? () => env.LOG.get(env.LOG.idFromName('main')) : null, // the connection that stays open
      config, discord, db, fetch: counted, now, clock, sleep, requests: () => requests, requestLimit: Math.max(50, Number(env.REQUEST_LIMIT) || 0),
      staffLog: async text => {
        console.warn(text);
        if (config.logChannelId) await discord.send(config.logChannelId, { content: text, allowed_mentions: { parse: [] } }).catch(e => console.error('staff log failed', e.message));
      },
    };
  }

  return {
    async fetch(request, env, execution) {
      const path = new URL(request.url).pathname.replace(/(.)\/$/, '$1');
      if (path === '/') return new Response('The DevLounge bot is running.', { headers: TEXT });
      if (path !== '/interactions' && path !== '/internal/staff-action') return new Response('Not found', { status: 404, headers: TEXT });
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: TEXT });
      const ctx = context(env);
      if (ctx.missing) {
        console.error('Not configured:', ctx.missing.join(', '));
        return new Response('The DevLounge bot isn’t set up yet.', { status: 503, headers: TEXT });
      }
      if (path === '/internal/staff-action') {
        // The dashboard's door into moderation. Off until a shared secret is set.
        if (!env.STAFF_API_SECRET) return new Response('The staff API isn’t set up yet.', { status: 503, headers: TEXT });
        try { return await handleStaffAction(ctx, request, env.STAFF_API_SECRET); }
        catch (e) { console.error('staff action', e.stack ?? e.message); return new Response('Something went wrong.', { status: 500, headers: TEXT }); }
      }
      try {
        return await handleInteraction(ctx, request, promise => execution.waitUntil(promise));
      } catch (e) {
        console.error('interactions', e.stack ?? e.message);
        return new Response('Something went wrong.', { status: 500, headers: TEXT });
      }
    },
    async scheduled(_event, env, execution) {
      const ctx = context(env);
      if (ctx.missing) return;
      // In order of importance: if one fails or runs out of room, the ones before it are already done.
      const run = (name, job) => job().catch(e => console.error(name, e.stack ?? e.message));
      const work = (async () => {
        await run('housekeeping', () => housekeeping(ctx));
        const next = await run('giveaways', () => runGiveaways(ctx));
        const watching = readWatchSettings(env);
        if (env.LOG) { await run('log', () => feedLog(ctx, env)); watching.settings.requestLimit -= 2; } // the calls to the live connection
        if (next) watching.settings.requestLimit -= 20; // kept for drawing the winners
        await run('watch', () => watch(ctx, watching));
        if (next) await run('giveaway', () => drawOnTime(ctx, next));
      })();
      execution.waitUntil(work);
      await work;
    },
  };
}
