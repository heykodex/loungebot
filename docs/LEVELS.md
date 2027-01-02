# Levels, welcome messages and raid protection

These run inside the Worker, in the job that already runs every minute. Nothing else has to be hosted. Each one is off without its settings, and works without the others.

## 1. Database
`0009_watch.sql` has to be applied first: `npm run db:migrate`, or the **Update database** action in `heykodex/devlounge-web`.

## 2. Discord
- **Server Settings → Engagement:** choose a **System Messages Channel** and turn on the message for when someone joins. That is how the DevLounge bot sees who joined. A staff-only channel is best. Discord posts boosts in the same channel, so with `BOOST_CHANNEL_ID` the DevLounge bot posts its own thank-you where members can see it. If the channel has to be one that members see, `DELETE_JOIN_MESSAGES` removes each join message after reading it. That needs **Manage Messages** there.
- The DevLounge bot needs **View Channel** and **Read Message History** in that channel, and in every channel that gives XP. This part doesn't need Message Content or Server Members Intent; the [server log](LOG.md) does.
- **Levels:** give it **Manage Roles**, and drag its role above every level role.
- **Welcome:** **Send Messages** and **Embed Links** in the welcome channel.
- **Raid protection:** **Manage Server** (to pause invites), **Moderate Members**, **Kick Members** and **Manage Messages**, and it has to be able to post in the alert channel.

If something is missing, the rest keeps working and the staff log channel says what to fix, at most once a day.

## 3. Settings
These are in `vars` in `wrangler.jsonc`, because none of them is secret. A change goes live when it is pushed to `main`, and overwrites a variable with the same name in the Cloudflare dashboard.

| Name | Value |
| --- | --- |
| `LEVELS` | `on` to give XP |
| `LEVEL_ROLES` | `level:role ID`, separated by commas |
| `LEVEL_CARDS_URL` | Optional. Where the pictures in `assets/wall/levels` can be downloaded. Without it, replies are text |
| `NO_XP_CHANNEL_IDS` | Optional. Channels or categories that give no XP, separated by commas |
| `WELCOME_CHANNEL_ID` | Where people are welcomed |
| `WELCOME_START_CHANNEL_ID` | The channel new people are pointed to |
| `WELCOME_IMAGE_URL` | Optional. The picture in the welcome: `https://raw.githubusercontent.com/heykodex/loungebot/main/assets/wall/welcome.gif` |
| `SHOWCASE_CHANNEL_ID` | Optional. The DevLounge bot reacts with ✨ to every new message there. Needs **Add Reactions** |
| `BOOST_CHANNEL_ID` | Optional. Where the DevLounge bot thanks people for boosting |
| `BOOST_IMAGE_URL` | Optional. The picture in that message: `https://raw.githubusercontent.com/heykodex/loungebot/main/assets/wall/boost.gif` |
| `DELETE_JOIN_MESSAGES` | Optional. `on` to delete Discord’s own join messages after reading them |
| `RAID_ALERT_CHANNEL_ID` | A staff channel for raid alerts. Raid protection is off without it |
| `RAID_ALERT_ROLE_ID` | Optional. A role to ping when raid mode turns on |
| `REQUEST_LIMIT` | Optional. Only on the paid Cloudflare plan: how many requests one run may use, up to 1000 |

The first run only notes where it starts. Older messages never give XP.

## Pictures
`assets/wall/levels` has a ready-made card for levels 0 to 100, a level-up card for each level that gives a role now, and the leaderboard banner and divider. Higher levels get text, and other levels that give a role use their normal card.

## Limits
- The DevLounge bot looks up which channel is the System Messages Channel every 10 minutes. Someone who joins in between, right after you change it, isn't welcomed.
- Everything happens up to a minute late, so also use Discord's own protection in **Server Settings → Safety Setup**.
- The free Cloudflare plan allows 50 requests a run. The DevLounge bot counts them and leaves the rest for the next minute. In a big raid it times out about 15 people a minute, but it pauses invites straight away.
- When many channels are busy, XP can come a few minutes later. After an outage, messages of the last hour still count.
- Discord doesn't tell a Worker when someone leaves. The DevLounge bot looks up two members a minute instead, so someone who left can stay on the leaderboard for a while.
