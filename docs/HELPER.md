# The helper: levels and welcome messages

Discord only reports joins and messages over a connection that stays open, which a Worker can't keep. The helper is a small Node program that does just that. Commands, giveaways and moderation stay on Cloudflare and don't need it.

**Run one copy only.** Two copies would welcome everyone twice.

## 1. Discord
- **Developer Portal → LoungeBot → Bot:** turn on **Server Members Intent**. Message Content isn't needed.
- **Server Settings → Roles:** give LoungeBot **Manage Roles**, and drag its role above every level role.
- In the welcome channel, and wherever `/rank` and `/leaderboard` are used, it needs **View Channel**, **Send Messages**, **Embed Links** and **Attach Files**.
- For raid protection it also needs **Manage Server** (to pause invites), **Kick Members** and **Manage Messages** (to remove spam), and it must be able to post in the alert channel. Without one of them the rest still works, and it says what is missing.
- If Discord's own welcome message is on (Server Settings → Engagement), turn it off.

## 2. Database
Run `npm run db:migrate` once in the main folder. It adds `0007_levels.sql` and `0008_raids.sql`.

## 3. Install
Needs Node 22 or newer, on a computer that is always on.

```sh
git clone https://github.com/heykodex/loungebot /opt/loungebot
cd /opt/loungebot/helper
npm ci --omit=dev
cp .env.example .env
chmod 600 .env
```

Fill in `.env`; each line says what it is for. It holds the bot token, so never share it. If a value is wrong, the helper says which one and stops.

## 4. Keep it running
Create `/etc/systemd/system/loungebot-helper.service`:

```ini
[Unit]
Description=LoungeBot helper
After=network-online.target
Wants=network-online.target

[Service]
User=loungebot
WorkingDirectory=/opt/loungebot/helper
ExecStart=/usr/bin/env node --env-file=.env index.mjs
Restart=always
RestartSec=15
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```sh
sudo useradd --system --home /opt/loungebot --shell /usr/sbin/nologin loungebot
sudo chown -R loungebot: /opt/loungebot
sudo systemctl enable --now loungebot-helper
journalctl -u loungebot-helper -f
```

It should say `Connected as LoungeBot. Ready.`

## Updating
```sh
cd /opt/loungebot && sudo -u loungebot git pull
cd helper && sudo -u loungebot npm ci --omit=dev
sudo systemctl restart loungebot-helper
```

## Busy moments
Drawing a picture takes a few seconds, so they are made one at a time. With too many waiting, `/rank` and `/leaderboard` keep their text. When more than three are waiting, the next welcomes get the GIF without an avatar. In a raid it stops posting and tells the staff log channel.
