/** The bot Worker. Discord calls POST /interactions; a cron trigger expires mutes and bans, and ends giveaways. */
import { wrap } from './db.mjs';
import { createDiscord } from './discord.mjs';
import { runGiveaways } from './giveaways.mjs';
import { handleInteraction } from './interactions.mjs';
import { handleStaffAction } from './internal.mjs';
import { housekeeping } from './moderation.mjs';

const REQUIRED = ['DISCORD_APP_ID', 'DISCORD_PUBLIC_KEY', 'DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID', 'TURSO_DATABASE_URL', 'SITE_URL'];
const TEXT = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

/** Dependencies are injected so the same code runs in Workers and in tests. */
export function createApp({ createClient, fetcher = (...a) => fetch(...a), now = () => Math.floor(Date.now() / 1000), sleep }) {
  function context(env) {
    const missing = REQUIRED.filter(k => !env[k]);
    if (missing.length) return { missing };
    // One client per request: Workers don't allow I/O objects to be shared between requests.
    const db = wrap(createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN }));
    const config = {
      siteUrl: env.SITE_URL.replace(/\/$/, ''), appId: env.DISCORD_APP_ID, publicKey: env.DISCORD_PUBLIC_KEY, guildId: env.DISCORD_GUILD_ID,
      logChannelId: env.STAFF_LOG_CHANNEL_ID || null, staffApiSecret: env.STAFF_API_SECRET || null,
      verifyUrl: env.VERIFY_URL ?? `https://verify.${new URL(env.SITE_URL).hostname}`,
      eventTeamRoleIds: String(env.EVENT_TEAM_ROLE_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean),
      managementUserIds: String(env.MANAGEMENT_USER_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean),
    };
    const discord = createDiscord({ token: env.DISCORD_BOT_TOKEN, fetcher, sleep });
    return {
      config, discord, db, fetch: fetcher, now,
      staffLog: async text => {
        console.warn(text);
        if (config.logChannelId) await discord.send(config.logChannelId, { content: text, allowed_mentions: { parse: [] } }).catch(e => console.error('staff log failed', e.message));
      },
    };
  }

  return {
    async fetch(request, env, execution) {
      const path = new URL(request.url).pathname.replace(/(.)\/$/, '$1');
      if (path === '/') return new Response('LoungeBot is running.', { headers: TEXT });
      if (path !== '/interactions' && path !== '/internal/staff-action') return new Response('Not found', { status: 404, headers: TEXT });
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: TEXT });
      const ctx = context(env);
      if (ctx.missing) {
        console.error('Not configured:', ctx.missing.join(', '));
        return new Response('LoungeBot isn’t set up yet.', { status: 503, headers: TEXT });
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
      execution.waitUntil(housekeeping(ctx).finally(() => runGiveaways(ctx).catch(e => console.error('giveaways', e.message))));
    },
  };
}
