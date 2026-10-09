# Life Office

A personal, single-user app where agents grouped into departments look after
parts of my life. The core is a database and an API on Cloudflare Workers; how
it looks is up to each client. The plan is `docs/PLAN.md` and the spec is
`docs/SPEC.md`.

- **Plain client** at `/`: an unstyled page of lists, forms and buttons.
- **Admin panel** at `/admin/`: the one place to enter settings, choose each
  agent's models, manage models and machine tokens.
- **Demo mode** (switch in either client): a separate sandbox labelled DEMO,
  with its own database and only the fake model provider.

## How it is laid out

| Path | What it is |
|---|---|
| `core/src/` | the headless core: engine, jobs, providers, mail, settings, streaks, API |
| `core/migrations/` | the core schema |
| `hq/` | the chief of staff (routing and the daily brief) |
| `departments/<id>/` | one folder per unit; copy `_template` to add one |
| `config/places.yaml` | rest places; `config/models.yaml` is the starting list of models |
| `clients/` | the plain client, the admin panel and the installable app (service worker, manifest) |
| `scripts/` | registry generator, client build, migrations, backup, push keys |
| `wrangler.jsonc` | the web Worker (behind Cloudflare Access) |
| `wrangler.machine.jsonc` | the machine Worker (runner, phone bridge, MCP: tokens, no login) |

`npm run gen` turns the folder list into `generated/` (the registry and the
combined migrations). Adding or deleting a unit folder needs no other change.

## Local development

Needs Node 24 or later. No Cloudflare account is needed to run locally.

```bash
npm ci
cp .dev.vars.example .dev.vars   # local only: skips the login, uses the fake provider
npm run dev                      # builds, migrates the local databases, serves http://localhost:8787
npm run dev:machine              # optional, in a second terminal: machine endpoints on :8788
```

With `FAKE_PROVIDER=1` every model call goes to the fake provider, so a local run
never costs money. Remove it from `.dev.vars` only if you want local runs to use
the real API keys you put there.

## Tests and checks

```bash
npm test          # all tests; they use the fake provider and make no paid calls
npm run typecheck
```

Tests run inside the Workers runtime with a fake clock, so trips, walks and
retries are checked without real waiting. `core/test/fixtures/departments/sample`
is a test-only unit that exercises forms, actions, settings, streaks and
shared records.

## First deploy

Everything here is free except the Workers Paid plan ($5 a month) and model API
calls, which stop at the daily spend cap you set in the admin panel.

1. **Account.** Turn on the Workers Paid plan. Create a Cloudflare Zero Trust
   team (free plan). Then run `npx wrangler login`.
2. **Resources.**
   ```bash
   npx wrangler d1 create life-office
   npx wrangler d1 create life-office-demo
   npx wrangler r2 bucket create life-office-files
   npx wrangler queues create lo-engine
   npx wrangler queues create lo-work
   ```
   Put the two database ids into `wrangler.jsonc` (both) and
   `wrangler.machine.jsonc` (`life-office` only).
3. **Deploy once** with `npm run deploy`. Note both `workers.dev` addresses.
4. **Login.** In the Cloudflare dashboard, open the `life-office` Worker,
   Settings, Domains and Routes, and turn on Cloudflare Access for its
   `workers.dev` address. Allow only your own email. Set the session to the
   longest length offered. Copy the application's audience (AUD) tag. Do
   **not** turn Access on for `life-office-machine`: machines use tokens.
5. **Settings in `wrangler.jsonc` `vars`:** `ACCESS_TEAM_DOMAIN` (e.g.
   `yourteam.cloudflareaccess.com`), `ACCESS_AUD`, and `MACHINE_URL` (the
   machine Worker's address). Deploy again.
6. **Secrets** (never committed; each command asks for the value):
   ```bash
   npx wrangler secret put ANTHROPIC_API_KEY -c wrangler.jsonc
   node scripts/vapid-keys.ts        # prints the three push-key commands to run
   ```
   Other providers (`OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`,
   `OPENROUTER_API_KEY`) only if you use them. The admin panel shows which are
   set, never their values.
7. **Admin panel.** Open `/admin/` and work through Setup: the daily spend cap,
   a model for each agent, and a device for pushes.

Later deploys: `npm run deploy` (it builds, applies new migrations, and deploys
both Workers).

### Before relying on it

Two checks from the plan happen on your account after the first deploy:

- Open the web address in a private window: you should get the Access login.
  Open `<machine address>/health`: it should answer without a login.
- Send mail in the plain client and compare when it was scheduled to arrive with
  when it did (Admin, Setup, "Trips"). Locally it is within about 0.1 s.

## Push notifications on your phone

1. Open the web address in Chrome on Android and sign in.
2. Chrome menu, **Install app** (or Add to home screen).
3. Open the installed app, go to **Admin, Notifications**, press **Add this
   device**, and allow notifications. **Send a test push** to check.

Urgent mail pushes at once; normal mail only in the two routine pushes a day
(the morning brief and, from phase 2, the evening batch); low never.

## Slip sync from your phone (phase 2)

Slips go straight from the phone to their own R2 bucket, `life-office-slips`,
with a token that can only touch that bucket. The full steps come with phase 2:
create the bucket and an R2 API token for it, then point a free folder-sync app
(Round Sync, or FolderSync's free tier, checked in phase 2) at the K PLUS slip
folder using the bucket's S3 address.

## Backup

```bash
npm run export     # SQL dump of the live database into backups/ (git-ignored)
```

The admin panel's **Data, Export** downloads every table as one file too. For
the file buckets, copy them with rclone (free), using an R2 API token with
read access:

```bash
rclone copy r2:life-office-files ./backups/files
```

## Adding a unit

Copy `departments/_template` to `departments/<id>`, set `id` in its
`department.yaml`, describe what it handles, and run `npm test`. It appears in
routing, the brief, the admin panel and every client on the next deploy. Its
own `CLAUDE.md` holds its notes.
