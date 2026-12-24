/** Connects Discord's live events to levels and welcomes. */
import { Client, Events, GatewayIntentBits, MessageType, Options, Partials, PermissionFlagsBits } from 'discord.js';
import { createCards } from './cards.mjs';
import { createLevels } from './levels.mjs';
import { createRaids } from './raids.mjs';
import { plainName } from './text.mjs';
import { createWelcome } from './welcome.mjs';

const CHAT = new Set([MessageType.Default, MessageType.Reply]);

/** `art` draws the pictures and `avatar(url)` downloads one; tests pass their own. */
export function connect({ db, settings, art, avatar, rest, now = () => Math.floor(Date.now() / 1000) }) {
  const client = new Client({
    // Message Content is not asked for: levels only need to know that someone wrote something.
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages],
    partials: [Partials.GuildMember, Partials.User, Partials.Message], // so events about members and messages we haven't seen yet arrive
    makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 0 }),
    ...(rest && { rest }),
  });
  const ours = guild => guild?.id === settings.guildId;
  const guild = () => client.guilds.cache.get(settings.guildId);
  const actions = {
    send: async (channel, payload) => (await client.channels.fetch(channel)).send(payload),
    edit: async (channel, message, payload) => (await client.channels.fetch(channel)).messages.edit(message, payload),
    dm: (user, payload) => client.users.send(user, payload),
    roleName: role => guild().roles.cache.get(role)?.name ?? 'level',
    timeout: (user, until, reason) => guild().members.edit(user, { communicationDisabledUntil: until && until * 1000, reason }),
    timedOutUntil: async user => (await guild().members.fetch({ user, force: true })).communicationDisabledUntilTimestamp / 1000,
    kick: (user, reason) => guild().members.kick(user, reason),
    remove: async (channel, ids) => (await client.channels.fetch(channel)).bulkDelete(ids),
    pauseInvites: until => guild().setIncidentActions({ invitesDisabledUntil: until && new Date(until * 1000) }),
    addRole: (user, role) => guild().members.addRole({ user, role, reason: 'Level reward' }),
    removeRole: (user, role) => guild().members.removeRole({ user, role, reason: 'Replaced by a higher level' }),
  };
  const warn = async text => {
    console.warn(text);
    if (settings.logChannel) await actions.send(settings.logChannel, { content: text, allowedMentions: { parse: [] } }).catch(e => console.error('staff log', e.message));
  };
  const picture = who => who.displayAvatarURL({ extension: 'png', forceStatic: true, size: 256 });
  const person = async id => {
    const member = await guild().members.fetch(id).catch(() => null);
    const user = member?.user ?? await client.users.fetch(id);
    const blank = `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(id) >> 22n) % 6}.png`;
    return { name: plainName(member?.displayName ?? user.displayName, user.username), avatar: await avatar(picture(member ?? user)).catch(() => avatar(blank)) };
  };
  const levels = createLevels({ db, actions, settings, art, person, now, warn });
  const cards = createCards({ db, actions, art, person });
  const welcome = createWelcome({ actions, settings, now, render: async url => art.drawWelcome(await avatar(url)), plain: art.WELCOME, warn });
  const raids = createRaids({ db, actions, settings, now, warn });
  const on = (event, handler) => client.on(event, async value => { try { await handler(value); } catch (e) { console.error(event, e.message); } });

  // The bot's own answers to /rank and /leaderboard arrive as messages too, first empty and then filled in.
  const reply = m => { if (m.author?.id === client.user.id && ours(m.guild)) return cards.onReply({ messageId: m.id, channelId: m.channelId, message: { embeds: m.embeds, components: m.components } }); };
  client.on(Events.MessageUpdate, (_before, m) => Promise.resolve(reply(m)).catch(e => console.error('card', e.message)));

  on(Events.MessageCreate, async m => {
    if (m.author.id === client.user.id) return reply(m);
    if (!ours(m.guild) || m.author.bot || m.webhookId || !m.member || !CHAT.has(m.type)) return;
    const spam = await raids.onMessage({
      userId: m.author.id, channelId: m.channelId, messageId: m.id, joinedAt: m.member.joinedTimestamp / 1000, staff: m.member.permissions.has(PermissionFlagsBits.ModerateMembers),
    }).catch(e => console.error('raid', e.message));
    if (spam) return;
    const parent = m.channel?.parent;
    return levels.onMessage({
      userId: m.author.id, roleIds: [...m.member.roles.cache.keys()],
      channelIds: [m.channelId, parent?.id, parent?.parentId].filter(Boolean), // a thread's channel, and the category
    });
  });
  on(Events.GuildMemberAdd, async m => {
    if (!ours(m.guild) || m.user.bot) return;
    if (await raids.onJoin({ userId: m.id }).catch(e => console.error('raid', e.message))) return; // held, so not welcomed
    await Promise.allSettled([
      levels.onJoin(m.id).catch(e => console.error('level role on join', e.message)),
      welcome.onJoin({ userId: m.id, avatarUrl: picture(m) }),
    ]);
  });
  on(Events.GuildMemberRemove, m => { if (ours(m.guild)) return levels.onLeave(m.id); });
  on(Events.Error, e => console.error('connection', e.message));
  client.once(Events.ClientReady, () => console.log(`Connected as ${client.user.username}. ${guild() ? 'Ready.' : 'It isn’t in the server from DISCORD_GUILD_ID.'}`));
  return { client, tick: raids.tick, tidy: () => Promise.all([levels.tidy(), raids.tidy()]) };
}
