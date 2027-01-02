# DevLounge bot

The website that shows modlogs, handles Discord sign-in and runs the staff portal lives in [`heykodex/devlounge-web`](https://github.com/heykodex/devlounge-web). The two share one database.

## What it does

`/warn` `/mute` `/ban` `/note` `/edit <warn|mute|ban|note>` `/modlogs` and `/staff`, for DevLounge staff only.

- Every warning, mute and ban needs evidence (an image or a link) and gets a **Modlog** with a private link. The member receives a DM with that link. Staff notes never reach the member.
- Mutes and bans expire on their own; a job runs every minute and retries failed unbans.
- `/giveaway start|end|reroll|cancel`, for Head Staff, Management and the Event Team. Members press **Enter**, and the same job draws the winners.
- `/rank` and `/leaderboard`, for everyone. XP, welcome messages and raid protection come from the same every-minute job; see [docs/LEVELS.md](docs/LEVELS.md) to turn them on.
- `/raid on|off`, for staff. The DevLounge bot also notices raids by itself, within a minute; see [How raid mode behaves](#how-raid-mode-behaves).
- `/panel`, for administrators: posts one of the server's fixed messages (info, scam awareness, partner info, Ceazy, RoSchool, tickets or the market rules). RoSchool's has a menu with their beginner guides, kept in `src/guides.mjs`. Ceazy and RoSchool need `invite`, the link to their server. Keep those links out of this repository. Tickets are opened with a form in Discord and answered on the website, through its signed `/internal/tickets` API. `STAFF_API_SECRET` must match the website's.
- `/goal`, for administrators: posts a live banner with the number of members and how far the goal is, or changes the goal. It updates within seconds when someone joins or leaves (at most every 10 seconds), and picks the next goal by itself. It runs in the server log's connection, so it needs that one and **Server Members Intent**. `GOAL_CHAT_CHANNEL_ID` is where a reached goal is celebrated.
- New banners: put them in a **new folder** in `assets` (Discord remembers old pictures), point the addresses in `wrangler.jsonc` there and change `LOOK` in `src/util.mjs`. The bot then updates its posted panels and member goal by itself (`src/refresh.mjs`). Background pictures in `assets/wall` and `assets/wall-2` and the bot's picture and banner: Roblox Creator Docs (CC BY 4.0), edited.
- `assets/wall-2/rules`: the pictures in the #rules message, which a webhook posted. The message links to them, so don't move or delete them.
- The bot's picture, banner and About Me: `assets/bot-avatar.png`, `assets/bot-banner.gif` and `scripts/profile.mjs`. Changing one on main updates Discord.
- The server log: joins, leaves, voice, roles, edited and deleted messages, tickets, listings and more in one private channel. See [docs/LOG.md](docs/LOG.md).
- Permissions are by rank and checked on every command and every button press.

See [docs/SETUP.md](docs/SETUP.md) to deploy it from this repository, step by step, without a custom domain.

## How moderation behaves

- **Evidence:** at least one item per action. PNG, JPEG, GIF or WebP up to 4 MB, checked by content and stored as BLOBs in Turso. Images must be uploaded through Discord. Links are stored, never fetched.
- **Bans:** the DM is sent before the ban, because Discord blocks it afterwards. If the ban then fails, a correction follows.
- **Edits:** a new duration counts from when the action was issued. Previous values are always kept.
- **Ranks:** see the table in [docs/SETUP.md](docs/SETUP.md#ranks). The rules live in `src/permissions.mjs`.

## How giveaways behave

- **One entry per person:** linked alt accounts count as one, on entry and again at the draw. The host can't enter. With `host`, someone else is the host, and staff who enter can't end that giveaway early or reroll it.
- **The end:** the winners are drawn when the time is up, without a command.
- **The draw** uses the platform's secure random numbers and skips anyone who left or no longer has the required role. If Discord is down, it waits and tries again.
- **Another server:** with `server`, people have to join that server before they can enter, and still be in it at the draw. The DevLounge bot has to be in it too, without any permissions. Its commands don't work there.
- **Entries** are deleted 30 days after a giveaway ends. The giveaway and its winners stay.
- The bot doesn't hand out prizes.

## How levels behave

- **XP:** 15 to 25 for a message, at most once a minute. Only the amount is stored, never what someone wrote; the DevLounge bot doesn't ask Discord for message content.
- **Level roles** are set in `LEVEL_ROLES`. Members have one at a time. Every new level is announced in a DM, together with the role if there is one.
- **The leaderboard** shows ten people a page. Only the person who opened it can turn the pages.
- **Leaving** hides someone from the leaderboard, once the DevLounge bot notices. Coming back restores their level; after 90 days it is deleted.

## How raid mode behaves

- **Turns on by itself** when ten people join within a minute and at least half have accounts under 14 days old, or when three new members start spamming at once. If the accounts are older it only tells staff, with a button.
- **While on:** invites are paused and new people are timed out for up to an hour, about 15 people a minute on the free Cloudflare plan. It ends after an hour.
- **Undo** opens invites and lets everyone talk again, except people staff muted themselves. For half an hour after that, it only asks.
- **Kicking** is never automatic. It needs a Senior Moderator, who confirms it.
- **Spam:** a member of less than a week who sends 8 messages in 6 seconds, or writes in 5 channels in 15 seconds, is timed out for an hour and those messages are removed.
- People who have chatted here before are never held for joining.

## Develop

Needs Node 22 or newer.

```sh
npm ci
npm test              # real bot code and a real libSQL database; Discord is simulated
npm run check:worker  # bundles the Worker without deploying it
```

| Path | Contents |
| --- | --- |
| `src/` | The Worker: `app.mjs` (routing), `interactions.mjs`, `commands.mjs`, `moderation.mjs`, `giveaways.mjs`, `evidence.mjs`, `embeds.mjs`, `permissions.mjs`; every minute: `watch.mjs`, `level-watch.mjs`, `raid-watch.mjs` |
| `migrations/` | Database schema, shared with the website |
| `scripts/` | `migrate.mjs`, `register-commands.mjs` |
| `tests/` | End-to-end tests |

### Shared database, shared files

The website and the bot use the same Turso database. `migrations/` is identical in both repositories and each migration is applied once, whichever repository runs `npm run db:migrate`. When you add a migration, copy it to the other repository. `src/util.mjs`, `src/db.mjs`, `src/duration.mjs`, `src/discord.mjs` and `src/permissions.mjs` are also kept identical in both.

## Not verified yet

- The tests run the real code against a real libSQL database in Node, with Discord simulated. It has **not** been run in the Workers runtime against Turso, or against live Discord. Do the last step of `docs/SETUP.md` before relying on it.
- The DM layout follows the written description; no reference screenshot was available.

## Known limits

- Changes made directly in Discord (a manual unban or unmute) don't update records. Use `/edit ... revoke`.
- Storing large images may exceed the CPU limit of the Workers free plan.
- Foreign keys are declared, but the app doesn't rely on the database enforcing them.
