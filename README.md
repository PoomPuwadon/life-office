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
| `core/src/` | the headless core: engine, jobs, providers, mail, upload buckets, settings, streaks, API |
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
is a test-only unit that exercises forms, actions, settings, streaks, shared
records and an upload bucket. Each department keeps its own tests in
`departments/<id>/test/`.

**Slips locally.** Local dev gets no R2 events, so after putting a file in the
local slips bucket, press **Check now** (admin panel, Data, Upload buckets):

```bash
npx wrangler r2 object put life-office-slips/KPlus/test.jpg --local -c wrangler.jsonc --file path/to/slip.jpg
```

With the fake provider a real image is not really read; see
`departments/finance/CLAUDE.md` for test slips with a canned reading.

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
   npx wrangler r2 bucket create life-office-slips
   npx wrangler queues create lo-engine
   npx wrangler queues create lo-work
   npx wrangler queues create lo-uploads
   # New slips in the slips bucket send an event to lo-uploads:
   npx wrangler r2 bucket notification create life-office-slips --event-type object-create --queue lo-uploads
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
   `OPENROUTER_API_KEY`) only if you use them. Keys for a unit's outside
   services are named in its `department.yaml` (`services:`), e.g.
   `LYFTA_API_KEY` for the fitness coach. The admin panel shows which are set,
   never their values.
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
(the morning brief and Finance's evening batch); low never.

## Slip sync from your phone

Slips go straight from the phone to their own R2 bucket, `life-office-slips`,
with a token that can only touch that bucket. They never pass through a Worker
on the way in. Each new slip sends an event to the `lo-uploads` queue (First
deploy, step 2), and Finance's bookkeeper reads it.

1. **A token for this bucket only.** Cloudflare dashboard, R2, **Manage API
   tokens**, **Create API token**: permission **Object Read & Write**, applied
   to **life-office-slips** only. Note the Access Key ID, the Secret Access Key
   and the S3 endpoint (`https://<account id>.r2.cloudflarestorage.com`). The
   secret is shown once; it goes only into the phone app.
2. **A free folder-sync app.** Round Sync (free, open source, built on rclone)
   is the first choice. Add a remote of type S3, provider Cloudflare R2, with
   the key, secret and endpoint above, and **no_check_bucket** on. A
   bucket-only token can't list buckets, so browsing that remote shows "Error
   retrieving directory contents": add a second remote of type **Alias** with
   target `slips:life-office-slips` (your remote's name, a colon, the bucket)
   and use that one. Then a copy task from the folder K PLUS
   saves slips to (find it in your gallery's folder list) to
   the Alias remote's top level, **copy / upload only** (never delete on the
   bucket side), run on a schedule or when files change. FolderSync's free
   tier is the second choice.
3. **Check it.** Make a small transfer in K PLUS and save the slip. Within a
   minute or two it should show in Finance's board as an unlabelled
   transaction, and in the evening batch.

Notes:

- Every slip already in that folder is uploaded on the first sync. To skip the
  history, let the first sync finish **before** choosing the bookkeeper's model:
  the jobs wait, they can be cleared, and the slips stay remembered as read.
  Otherwise each old slip is read with a paid model call (within the daily cap).
- Choose models on each agent's **Anthropic API** row; the "your PC" row is
  unavailable until phase 5.
- The same image uploaded twice is read once, and a slip whose reference number
  is already logged is not logged again.
- If an event is ever missed, admin panel, Data, Upload buckets, **Check now**
  reads anything in the bucket that has not been read yet.
- If folder sync proves unreliable, the fallback is an automation app on the
  phone (MacroDroid's free tier, or Tasker, about $3.50 one-off) that uploads
  each new slip.

## Health (fitness coach and nutritionist)

1. **Lyfta key.** Sign in at https://my.lyfta.app/community/api and generate a
   key (free; shown once; a new one revokes the old). Then:
   ```bash
   npx wrangler secret put LYFTA_API_KEY -c wrangler.jsonc
   ```
   Within a minute the coach imports your whole history and mails you
   "Imported N workouts from Lyfta". It only ever reads from Lyfta.
2. **Admin panel, Setup:** a model for the fitness coach and the nutritionist
   (their **Anthropic API** row), your sessions target, minimum and maximum,
   bodyweight target, sleep target, starting TDEE and gain rate.
3. Log weight, sleep (until the phone bridge) and meals with the forms in the
   plain client, or mail the units. Mail them to change their small settings
   too ("make it 4 sessions a week", "heads-up at 19:30"); answer "undo" to
   take a change back.

## Your PC (local runner)

Agents whose provider list starts with **Your PC** run their model calls
through Claude Code on your PC, on your Claude subscription. When the PC is
off, a job that can wait waits until its deadline, then uses the next provider;
anything you are waiting on goes to the next provider at once. Setup steps,
start-at-login steps and how it is locked down: `runner/CLAUDE.md`.

## Backup

```bash
npm run export     # SQL dump of the live database into backups/ (git-ignored)
```

The admin panel's **Data, Export** downloads every table as one file too. For
the file buckets, copy them with rclone (free), using an R2 API token with
read access:

```bash
rclone copy r2:life-office-files ./backups/files
rclone copy r2:life-office-slips ./backups/slips
```

## Adding a unit

Copy `departments/_template` to `departments/<id>`, set `id` in its
`department.yaml`, describe what it handles, and run `npm test`. It appears in
routing, the brief, the admin panel and every client on the next deploy. Its
own `CLAUDE.md` holds its notes.
