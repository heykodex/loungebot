# Listings typed in Discord

**Off since 1 January 2027.** The DevLounge Network bot does this now. To go back, turn off `/market` of that bot first, then move the two channel IDs in `wrangler.jsonc` from `LOG_IGNORE_CHANNEL_IDS` to `TYPED_LISTING_CHANNEL_IDS` and deploy.

Someone types a listing in the Hiring or For Hire channel, in their own words. The DevLounge bot deletes the message, the website checks it, and it comes back as a listing with **Contact**, **Delete** and **Report**.

| What happens | When |
| --- | --- |
| It goes live right away | The automatic check finds nothing wrong |
| Staff look first | The check isn't sure or isn't available, or there is a picture or a link outside roblox.com |
| The person is asked to fix it | No price, too short, or the wrong channel |
| It's refused | It clearly breaks a market rule. The server log gets a card |

People get the answer in a private message, with their own text to copy. With DMs closed, a note in the channel says so and disappears after 30 seconds.

## Setting it up
1. Deploy the website first (`docs/SETUP.md` there, "Listings typed in Discord").
2. `TYPED_LISTING_CHANNEL_IDS` in `wrangler.jsonc` lists the channels. It also needs `STAFF_API_SECRET` and the server log's connection (`docs/LOG.md`), which is what sees the messages.
3. In each channel, give the bot **View Channel**, **Send Messages**, **Embed Links** and **Manage Messages**, and let members **Send Messages** and **Attach Files**.

Every message from a person in those channels counts as a listing, also from staff. Threads and forum posts don't.

## How it works
`src/typed-listings.mjs` runs inside the live connection. Each message is saved before anything else happens, and tried up to five times if the website doesn't answer. The website gives the same message the same listing ID, so trying again never posts twice. Pictures disappear together with their message, so those messages are deleted after the website has read them. One person can send 10 a day.
