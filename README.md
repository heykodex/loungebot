# LoungeBot

DevLounge's Discord moderation bot. It runs as a single [Cloudflare Worker](https://developers.cloudflare.com/workers/) on the free plan and stores everything in a free [Turso](https://turso.tech) database. There is no server to keep alive and nothing to host elsewhere.

The website that shows modlogs, handles Discord sign-in and runs the staff portal lives in [`heykodex/devlounge-web`](https://github.com/heykodex/devlounge-web). The two share one database.

## What it does

`/warn` `/mute` `/ban` `/note` `/edit <warn|mute|ban|note>` `/modlogs` and `/staff`, for DevLounge staff only.

- Every warning, mute and ban needs evidence (an image or a link) and gets a **Modlog** with a private link. The member receives a DM with that link. Staff notes never reach the member.
- Mutes and bans expire on their own; a job runs every minute and retries failed unbans.
- Permissions are by rank and checked on every command and every button press.

See [docs/SETUP.md](docs/SETUP.md) to deploy it from this repository, step by step, without a custom domain.

## How moderation behaves

- **Evidence:** at least one item per action. PNG, JPEG, GIF or WebP up to 4 MB, checked by content and stored as BLOBs in Turso. Images must be uploaded through Discord. Links are stored, never fetched.
- **Bans:** the DM is sent before the ban, because Discord blocks it afterwards. If the ban then fails, a correction follows.
- **Edits:** a new duration counts from when the action was issued. Previous values are always kept.
- **Ranks:** see the table in [docs/SETUP.md](docs/SETUP.md#ranks). The rules live in `src/permissions.mjs`.

## Develop

Needs Node 22 or newer.

```sh
npm ci
npm test              # real bot code and a real libSQL database; Discord is simulated
npm run check:worker  # bundles the Worker without deploying it
```

| Path | Contents |
| --- | --- |
| `src/` | The Worker: `app.mjs` (routing), `interactions.mjs`, `commands.mjs`, `moderation.mjs`, `evidence.mjs`, `embeds.mjs`, `permissions.mjs` |
| `migrations/` | Database schema, shared with the website |
| `scripts/` | `migrate.mjs`, `register-commands.mjs` |
| `tests/` | End-to-end tests |

### Shared database, shared files

The website and the bot use the same Turso database. `migrations/` is identical in both repositories and each migration is applied once, whichever repository runs `npm run db:migrate`. When you add a migration, copy it to the other repository. `src/util.mjs`, `src/db.mjs`, `src/duration.mjs`, `src/discord.mjs` and `src/permissions.mjs` are also kept identical in both.

## Not verified yet

- The tests run the real code against a real libSQL database in Node, with Discord simulated. It has **not** been run in the Workers runtime against Turso, or against live Discord. Do the last step of `docs/SETUP.md` before relying on it.
- The DM layout follows the written description; no reference screenshot was available.

## Known limits

- LoungeBot shows as offline in the member list: HTTP-only bots have no gateway connection.
- Changes made directly in Discord (a manual unban or unmute) don't update records. Use `/edit ... revoke`.
- Storing large images may exceed the CPU limit of the Workers free plan.
- Foreign keys are declared, but the app doesn't rely on the database enforcing them.
