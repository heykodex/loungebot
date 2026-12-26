# Deploying LoungeBot from GitHub

No domain needed. The bot gets a free `workers.dev` address and Discord only needs that.

You need a Cloudflare account, a Turso account, a Discord server you manage and Node 22 on your computer (once, to create the tables and register the commands).

## 1. Database
Create the database and its tables. The website uses the same one, so do this once for both.

```sh
turso db create devlounge
turso db show devlounge --url          # TURSO_DATABASE_URL
turso db tokens create devlounge       # TURSO_AUTH_TOKEN
npm ci
TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... npm run db:migrate
```

## 2. Discord application
In the [Developer Portal](https://discord.com/developers/applications) create an application, then:
- **General Information:** copy the Application ID and Public Key.
- **Bot:** reset and copy the token. No privileged intents are needed.

## 3. Invite the bot
Open this with your Application ID. `1099511627780` is Ban Members plus Moderate Members.

`https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot+applications.commands&permissions=1099511627780`

In **Server Settings → Roles**, drag the LoungeBot role **above every role it needs to moderate**. If you use a staff log channel, let the bot view and post in it.

## 4. Deploy from this repository
In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, choose `heykodex/loungebot`. Keep the Worker name **`loungebot`** (it must match `name` in `wrangler.jsonc`) and the default deploy command `npx wrangler deploy`. Cloudflare builds and deploys on every push to `main`.

Your bot's address is `https://loungebot.<your-workers-subdomain>.workers.dev`.

## 5. Settings
Worker → **Settings → Variables and Secrets**. Add these as **Secrets**:

| Name | Value |
| --- | --- |
| `DISCORD_APP_ID` | Application ID |
| `DISCORD_PUBLIC_KEY` | Public key |
| `DISCORD_BOT_TOKEN` | Bot token |
| `DISCORD_GUILD_ID` | Your server ID |
| `TURSO_DATABASE_URL` | From step 1 |
| `TURSO_AUTH_TOKEN` | From step 1 |
| `EVENT_TEAM_ROLE_IDS` | Optional. Comma-separated Discord role IDs of the Event Team, who may use `/view alts` alongside moderators |
| `VERIFY_URL` | Optional. Where the verification button points. Defaults to `https://verify.` plus your `SITE_URL` host |
| `MANAGEMENT_USER_IDS` | Your Discord user ID (comma-separate several) |
| `STAFF_LOG_CHANNEL_ID` | Optional: channel for DM failures and stuck unbans |
| `STAFF_API_SECRET` | Optional: shared secret that lets the staff dashboard run moderation actions through `POST /internal/staff-action`. Use the same value on the website Worker. Without it the endpoint answers 503. |

`SITE_URL` is a plain variable set in `wrangler.jsonc`. It must be the address of the website Worker (modlog links in DMs point there). When you later buy a domain, change it to `https://your-domain` and push.

## 6. Connect Discord
Set **General Information → Interactions Endpoint URL** to `https://loungebot.<your-workers-subdomain>.workers.dev/interactions`. Discord tests it as you save, so steps 4 and 5 must be done. Then register the commands from your computer:

```sh
DISCORD_APP_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... npm run discord:register
```

## 7. Add staff and try it
Ranks already follow the DevLounge Discord roles (listed in `src/staff-roles.mjs`): Moderator roles are Moderator, Senior is Senior Moderator, Head is Head Staff, and Administrator and Founder roles are Management. Anyone with Discord's Administrator permission is Management too. Event Team roles may use `/view alts`. `/staff set` is only needed for extra people or roles:
```
/staff set rank:Moderator role:@Moderators
/staff set rank:Senior Moderator role:@Senior Mods
```
Then, with a test account: `/warn` it, check its DM, `/edit warn` it, and check that a `/note` never appears to it. Opening the modlog link needs the website deployed too (see `heykodex/devlounge-web`).

## Ranks
| Rank | Can |
| --- | --- |
| Moderator | warn, mute, note, view modlogs |
| Senior Moderator | also ban; edit, lift and re-time their own records and lower ranks' |
| Head Staff | also edit anyone's records |
| Management | also change ranks with `/staff set` and `/staff remove`. Administrators can run every command. `/staff list` is open to everyone |

Staff can't act on themselves, the server owner, bots, or anyone of their rank or higher.
