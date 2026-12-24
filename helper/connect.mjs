/** Connects Discord's live events to levels and welcomes. */
import { Client, Events, GatewayIntentBits, MessageType, Options, Partials } from 'discord.js';
import { createLevels } from './levels.mjs';
import { createWelcome } from './welcome.mjs';

const CHAT = new Set([MessageType.Default, MessageType.Reply]);

export function connect({ db, settings, render, plain, rest, now = () => Math.floor(Date.now() / 1000) }) {
  const client = new Client({
    // Message Content is not asked for: levels only need to know that someone wrote something.
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages],
    partials: [Partials.GuildMember, Partials.User], // so leaving is noticed for members we haven't seen yet
    makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 0 }),
    ...(rest && { rest }),
  });
  const ours = guild => guild?.id === settings.guildId;
  const guild = () => client.guilds.cache.get(settings.guildId);
  const actions = {
    send: async (channel, payload) => (await client.channels.fetch(channel)).send(payload),
    addRole: (user, role) => guild().members.addRole({ user, role, reason: 'Level reward' }),
    removeRole: (user, role) => guild().members.removeRole({ user, role, reason: 'Replaced by a higher level' }),
  };
  const warn = async text => {
    console.warn(text);
    if (settings.logChannel) await actions.send(settings.logChannel, { content: text, allowedMentions: { parse: [] } }).catch(e => console.error('staff log', e.message));
  };
  const levels = createLevels({ db, actions, settings, now, warn });
  const welcome = createWelcome({ actions, settings, now, render, plain, warn });
  const on = (event, handler) => client.on(event, async value => { try { await handler(value); } catch (e) { console.error(event, e.message); } });

  on(Events.MessageCreate, m => {
    if (!ours(m.guild) || m.author.bot || m.webhookId || !m.member || !CHAT.has(m.type)) return;
    const parent = m.channel?.parent;
    return levels.onMessage({
      userId: m.author.id, channelId: m.channelId, roleIds: [...m.member.roles.cache.keys()],
      channelIds: [m.channelId, parent?.id, parent?.parentId].filter(Boolean), // a thread's channel, and the category
    });
  });
  on(Events.GuildMemberAdd, async m => {
    if (!ours(m.guild) || m.user.bot) return;
    await Promise.allSettled([
      levels.onJoin(m.id).catch(e => console.error('level role on join', e.message)),
      welcome.onJoin({ userId: m.id, avatarUrl: m.displayAvatarURL({ extension: 'png', forceStatic: true, size: 256 }) }),
    ]);
  });
  on(Events.GuildMemberRemove, m => { if (ours(m.guild)) return levels.onLeave(m.id); });
  on(Events.Error, e => console.error('connection', e.message));
  client.once(Events.ClientReady, () => console.log(`Connected as ${client.user.username}. ${guild() ? 'Ready.' : 'It isn’t in the server from DISCORD_GUILD_ID.'}`));
  return { client, tidy: levels.tidy };
}
