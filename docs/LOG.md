# The server log

The DevLounge bot writes everything that happens in the server to one private channel, the way Dyno does:

- **Members:** joins (with the age of the account), leaves (with the roles they had), kicks, bans, unbans, timeouts, roles, nicknames, names, pictures and boosts.
- **Messages:** edited, deleted (with who deleted them, when a moderator did) and deleted in bulk.
- **Voice:** joined, moved and left, and what moderators do there.
- **Server:** channels, permissions, roles, invites, webhooks, emojis, stickers, sounds, threads, forum posts, events, AutoMod and settings, with who changed them.
- **DevLounge:** tickets, appeals, listings, skill applications, portfolios, warnings, mutes, bans, notes, giveaways, raid mode and the staff portal. These arrive within a minute.

Bots' own messages, private threads and **reports about staff** are left out, listings typed in the market channels too unless the check refuses one, and so is what people write in tickets and appeals.

## Setting it up
1. In the [Discord Developer Portal](https://discord.com/developers/applications) → the app → **Bot**, turn on **Server Members Intent** and **Message Content Intent**.
2. Give the DevLounge bot's role **View Audit Log**, and **View Channel**, **Send Messages** and **Embed Links** in the log channel. It only sees messages in channels it can view.
3. **Make the channel private.** The log repeats deleted messages, including ones from staff channels. While everyone can read the channel, the DevLounge bot asks for that and logs nothing.

| Name (in `wrangler.jsonc`) | Value |
| --- | --- |
| `LOG_CHANNEL_ID` | The channel. The log is off without it |
| `LOG_IGNORE_CHANNEL_IDS` | Optional. Channels or categories whose messages and threads aren't logged, separated by commas |

## How it works
`src/log-connection.mjs` is a Durable Object: one small program that Cloudflare keeps running, with one open connection to Discord. The every-minute job wakes it up if it stopped. It saves how far it got with every event, so after a restart Discord sends what was missed. After a longer break it compares the member list, so joins and leaves aren't lost. Edits, deletes and voice changes during such a break are.

- **Posting:** a few seconds after something happens, up to 10 cards a message. That is how long the audit log takes to say who did it. A change without a **By** line was made by the person themselves, or Discord didn't say.
- **Storage:** messages are kept for three days, only to show what was edited or deleted. Files aren't kept, only their names.
- **Cost:** running all day uses about 11,060 of the free plan's 13,000 GB-seconds a day, for the whole Cloudflare account. A second always-on object wouldn't fit. Over the limit, only the log stops, until midnight UTC.
- **Deploys** disconnect it for a moment. It continues where it stopped.
