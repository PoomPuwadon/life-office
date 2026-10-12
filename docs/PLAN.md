# Life Office: build plan

Status: **approved 10 Oct 2026.** Phase 1 approved 10 Oct 2026; phase 2 (Finance) built, waiting for your check (§15). The spec is
`docs/SPEC.md`; section numbers below (§) refer to it.

Contents: 1 shape of the system, 2 what I checked already, 3 folder layout,
4 database schema, 5 API, 6 the department contract, 7 how the moving parts
work, 8 dependencies, 9 expected monthly cost, 10 phases, 11 your answers,
12 how I read some unclear points, 13 the admin panel, 14 changes to the
spec, 15 phase 2 (Finance), 16 phase 3, 17 phase 5, 18 phase 6.

---

## 1. Shape of the system

```
 phone/PC browser ──(Cloudflare Access login)──► Worker "life-office"      (web)
   plain client, admin panel, later the 3D office    /api/*  /demo/api/*  static clients
                                                     cron (every minute), queue consumers
 runner on my PC ─┐
 phone bridge ────┼──(own bearer tokens)─────────► Worker "life-office-machine"
 MCP clients ─────┘                                  /ingest/*  /runner/*  /mcp  /files/*
 folder-sync app ──(R2 token, this bucket only)──► R2 "life-office-slips" ─► event ─► Queue

 both Workers: one codebase, same bindings
   D1  life-office        live data
   D1  life-office-demo   demo sandbox, same schema, never touches live
   R2  life-office-files  attachments and uploads
   R2  life-office-slips  slip images from the phone (phase 2)
   Queues  lo-engine (timers and state changes)  lo-work (agent jobs)  lo-uploads (R2 events)
```

- **Core** (`core/`) is a database plus an API. It imports only the
  generated registry, never a department.
- **Departments** (`departments/<id>/`) and **HQ** (`hq/`) are folders. A
  build step turns the folder list into `generated/registry.ts`.
- **Clients** (`clients/plain/`, `clients/admin/`, later `themes/office3d/`)
  use only the API.
- **One writer for the world.** Agents, carriers, trips and mail status change
  only inside the `lo-engine` queue consumer (max concurrency 1). The API, the
  cron and finished jobs ask the engine for changes by enqueuing a message.
  Every handler also checks the current state before acting, so a message
  delivered twice does nothing the second time.

## 2. What I checked already (desk check, before phase 1)

| Assumption | What I found | What I propose |
|---|---|---|
| Login and machine clients | Access can protect a Worker's `workers.dev` URL with one switch. I found no documented way to exempt some paths on a `workers.dev` host. Path rules are documented only for a custom domain. | **Two Workers** from one codebase: web behind Access, machine endpoints on a second `workers.dev` URL with tokens. No custom domain needed. At the start of phase 1, I confirm this on your account. I also test the installed app with an expired session. |
| Expired Access session vs the installed app and push | Push messages go from the Worker to Google's push service, not through Access, so delivery is unaffected. What can break: opening the app (login redirect) and renewing a push subscription. | Set the Access session to its longest length. The client spots the login redirect and shows "Sign in again". Push renewal goes to the machine Worker with a device token issued when you subscribe. Tested on your phone in phase 1. |
| Timed waits | Queue delays are whole seconds, up to 24 hours. The batch timeout can be 0 (no waiting for a batch to fill). Delivery is at least once. Delays work in local dev (wrangler 3.38 or later). | Use queue delays behind one `timers` module. In phase 1, I measure the real lateness against the scheduled time on your account. If it is more than about 1 s, I swap that module to a Durable Object alarm. No other code changes. Each trip arrival is checked, so a duplicate does nothing. A once-a-minute sweep finishes any trip whose message was lost. |
| Model capabilities | Anthropic's current table (cached 6 Oct 2026): Haiku 5.5 $0.10/$0.50 per M tokens (prompts up to 100K), Sonnet 5.5 $2/$10, Opus 5.5 $4/$20, Fable 5.1 $10/$50. All take images and tools. Opus 5.5, Sonnet 5.5 and Fable 5.1 reject forced tool choice. | The model table lives in the database. You add, edit and retire models on the admin panel's Models page (§13, your decision of 10 Oct). `config/models.yaml` holds only the starting rows. The adapter only ever uses automatic tool choice. |
| Memory search (not on the list) | D1 export refuses databases that have virtual tables (FTS5). FTS5's default tokenizer also cannot split Thai, which has no spaces. | Memory search uses plain `LIKE` on a small table: Thai-safe, and backups keep working. |
| Test tooling (not on the list) | `@cloudflare/vitest-pool-workers` needs vitest 4, not the current 5. | Pin vitest 4. |

Your Cloudflare account is not set up yet. Phase 1 is built and tested
locally, which needs no account. The two on-account checks above (Access in
front of the web Worker only, and real queue lateness) happen before the first
deploy, once you have the Workers Paid plan and a Zero Trust team.

These are checked later, at the start of their phase: slip events in local dev
(2), Lyfta (3), Mi Fitness sleep stages in Health Connect (4), and Claude Code
non-interactive mode on your subscription (5).

## 3. Folder layout

```
life-office/
├─ CLAUDE.md  README.md  package.json  tsconfig.json  vitest.config.ts
├─ wrangler.jsonc              web Worker: clients, /api, /demo/api, cron, queue consumers
├─ wrangler.machine.jsonc      machine Worker: /ingest, /runner, /mcp, /files
├─ docs/  SPEC.md  PLAN.md  life-office-sketch.html (visual reference only)
├─ config/
│  ├─ places.yaml              hq, archive, lounge, gym (add a rest place = one line)
│  └─ models.yaml              starting list of models; the admin panel manages them after that
├─ core/
│  ├─ migrations/0001_core.sql …
│  ├─ src/
│  │  ├─ web.ts  machine.ts    Worker entry points
│  │  ├─ ctx.ts                live or demo context: db, files, source, clock, providers
│  │  ├─ contract.ts           the types a department folder implements
│  │  ├─ api/                  routes (state, events, mail, forms, records, settings, …)
│  │  ├─ engine/               carriers, trips, working/resting, announcement, timers
│  │  ├─ mail/  jobs/  providers/  records/  settings/  memory/  streaks/
│  │  ├─ brief/  notify/  problems/  auth/  demo/  tools/
│  │  └─ time.ts               Asia/Bangkok days, Monday weeks, months
│  └─ test/
├─ departments/
│  ├─ _template/               copy this to make a unit (has its own CLAUDE.md)
│  ├─ education/  extracurricular/        shells (phase 1)
│  ├─ finance/                            phase 2
│  └─ health/  fitness/  nutrition/       phase 3 (health = parent only: yaml + CLAUDE.md)
├─ hq/                         chief of staff, same files as a department
├─ clients/
│  ├─ plain/                   unstyled page of lists, forms and buttons (phase 1)
│  ├─ admin/                   admin panel, replaces the setup page (phase 1, see §13)
│  └─ pwa/                     manifest, service worker, push
├─ themes/office3d/            phase 6: CLAUDE.md, manifest.json, scene/, data/, panels/
├─ runner/                     phase 5: CLAUDE.md, small Node program
├─ bridge/                     phase 4: CLAUDE.md + whichever bridge we choose
├─ scripts/  gen-registry.ts  build-clients.ts  migrate.ts  export.ts
└─ generated/                  (git-ignored) registry.ts, migrations/
```

A department folder (`_template` shown):

```
departments/_template/
├─ CLAUDE.md          job, inputs, records, settings, streaks, decided/undecided, how to test
├─ department.yaml
├─ agents/clerk.md    front matter (kind, providers, needs, tools) + role prompt
├─ handlers/*.ts      job types and input handlers
├─ forms.ts  actions.ts  settings.ts  streaks.ts  board.ts
├─ tools.ts           optional
├─ schema.sql         optional: the unit's first migration
└─ migrations/*.sql   optional: later changes to the unit's own tables
```

The build step copies `core/migrations/` and every `departments/<id>/schema.sql`
and `migrations/` (prefixed with the unit id) into `generated/migrations/`. The
normal `npm run migrate` applies them. Deleting a folder leaves its tables
unused but harmless.

## 4. Database schema (D1 / SQLite)

The same schema is used by the live database and the demo database. Times are
stored as epoch milliseconds. A `day` column is the Asia/Bangkok date
(`YYYY-MM-DD`). Ids are random UUIDs unless noted.

```sql
-- Mirrors of the registry, synced on deploy. Runtime state lives here.
CREATE TABLE units (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, description TEXT,
  parent_id TEXT, has_tray INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1            -- 0 once its folder is deleted
);
CREATE TABLE agents (
  id TEXT PRIMARY KEY,                         -- '<unit>.<agent>', e.g. 'hq.chief'
  unit_id TEXT NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('llm','script')),
  state TEXT NOT NULL CHECK (state IN ('working','resting')),
  place_id TEXT,                               -- set when standing in a place
  trip_id TEXT,                                -- set while walking
  attention TEXT NOT NULL DEFAULT 'none' CHECK (attention IN ('none','needs_you','error')),
  current_job_id TEXT, last_rest_place TEXT,
  active INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE carriers (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('idle','collecting','carrying')),
  place_id TEXT, trip_id TEXT,
  active INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE trips (                           -- a location that is a trip
  id TEXT PRIMARY KEY,
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('agent','carrier')),
  subject_id TEXT NOT NULL,
  from_place TEXT NOT NULL, to_place TEXT NOT NULL,
  start_at INTEGER NOT NULL, arrive_at INTEGER NOT NULL,
  purpose TEXT NOT NULL,                       -- to_rest, to_home, collect, deliver, return
  turned_from TEXT, turned_at REAL,            -- turning back mid-walk: old trip + fraction done
  status TEXT NOT NULL CHECK (status IN ('active','arrived','cancelled'))
);
CREATE INDEX trips_active ON trips(status, arrive_at);

CREATE TABLE mail (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, reply_to TEXT,
  from_tray TEXT NOT NULL, to_tray TEXT NOT NULL,  -- 'hq:me', 'hq:chief', 'unit:<id>'
  kind TEXT NOT NULL CHECK (kind IN ('message','request','report','action_request')),
  subject TEXT NOT NULL, body TEXT NOT NULL,
  actions TEXT,                                -- JSON [{id, label, input_schema}]
  urgency TEXT NOT NULL CHECK (urgency IN ('low','normal','urgent')),
  push TEXT NOT NULL DEFAULT 'none',           -- none | now | routine
  meta TEXT,                                   -- JSON, e.g. {"purpose":"brief_line","day":"2026-10-11"}
  status TEXT NOT NULL CHECK (status IN ('waiting','in_transit','delivered','handled')),
  carrier_id TEXT, trip_id TEXT,
  answer TEXT,                                 -- JSON: my action answers, or {"dismissed":true}
  created_by_job TEXT, idem_key TEXT UNIQUE,
  created_at INTEGER NOT NULL, picked_up_at INTEGER, delivered_at INTEGER, handled_at INTEGER
);
CREATE INDEX mail_out ON mail(from_tray, status, created_at);
CREATE INDEX mail_in  ON mail(to_tray, status, delivered_at);
CREATE INDEX mail_thread ON mail(thread_id, created_at);

CREATE TABLE files (                           -- uploads and attachments (bytes live in R2)
  id TEXT PRIMARY KEY, r2_key TEXT NOT NULL, name TEXT, content_type TEXT,
  size INTEGER, sha256 TEXT, source TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX files_hash ON files(sha256);
CREATE TABLE mail_files (mail_id TEXT, file_id TEXT, PRIMARY KEY (mail_id, file_id));

CREATE TABLE jobs (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, unit_id TEXT NOT NULL,
  type TEXT NOT NULL, label TEXT,              -- label: short text, e.g. "Reading a slip"
  uses_model INTEGER NOT NULL,
  patience TEXT NOT NULL CHECK (patience IN ('now','can_wait')),
  deadline_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','deferred','ready','running','done','failed')),
  wait_reason TEXT,                            -- no_model | provider_offline | spend_cap | backoff | runner
  input TEXT, result TEXT, error TEXT, progress REAL,
  origin_mail_id TEXT, provider TEXT, model TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, lease_until INTEGER,
  idem_key TEXT UNIQUE,
  created_at INTEGER NOT NULL, ready_at INTEGER, started_at INTEGER, finished_at INTEGER
);
CREATE INDEX jobs_agent ON jobs(agent_id, status, created_at);
CREATE TABLE job_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL,
  at INTEGER NOT NULL, tool TEXT, label TEXT NOT NULL, detail TEXT
);
CREATE TABLE usage (                           -- one row per paid model call
  id TEXT PRIMARY KEY, job_id TEXT, provider TEXT, model TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
  cost_usd REAL NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL
);

CREATE TABLE records (                         -- one generic table: type + JSON
  id TEXT PRIMARY KEY, unit_id TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL,
  occurred_at INTEGER NOT NULL, day TEXT NOT NULL,  -- when the fact happened (slip date, not upload date)
  source TEXT, idem_key TEXT UNIQUE,
  created_at INTEGER NOT NULL, updated_at INTEGER, deleted_at INTEGER
);
CREATE INDEX records_q ON records(unit_id, type, day);

CREATE TABLE settings (                        -- effective-dated; never overwritten
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,                         -- 'global' | unit id | 'agent:<id>'
  key TEXT NOT NULL, value TEXT NOT NULL,      -- JSON
  effective_from TEXT NOT NULL,                -- Bangkok date; holds until the next row
  period TEXT,                                 -- e.g. '2026-10' for values that apply to that month only
  created_at INTEGER NOT NULL,
  UNIQUE (scope, key, effective_from, period)
);

CREATE TABLE memory (                          -- shared knowledge and history
  id TEXT PRIMARY KEY, unit_id TEXT,           -- owning unit, or NULL for shared
  kind TEXT NOT NULL,                          -- daily_brief | weekly_review | month_close | mail | note | …
  title TEXT NOT NULL, body TEXT NOT NULL, data TEXT,
  period TEXT, tags TEXT, ref_kind TEXT, ref_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER
);
CREATE INDEX memory_q ON memory(kind, unit_id, created_at);

CREATE TABLE events (                          -- append-only; id is the polling cursor
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
  type TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('live','demo')),
  unit_id TEXT, agent_id TEXT, subject_id TEXT, data TEXT NOT NULL
);

-- Streaks: everything below is rebuilt from records and settings, never counted up.
CREATE TABLE streak_periods (                  -- last evaluation of each period: 1 kept, 0 missed, NULL skipped
  unit_id TEXT, streak_id TEXT, period TEXT, kept INTEGER, evaluated_at INTEGER,
  PRIMARY KEY (unit_id, streak_id, period)
);
CREATE TABLE streak_runs (unit_id TEXT, streak_id TEXT, current_run INTEGER, best_run INTEGER,
  PRIMARY KEY (unit_id, streak_id));
CREATE TABLE xp_awards (                       -- never taken back
  unit_id TEXT, streak_id TEXT, period TEXT, xp INTEGER NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (unit_id, streak_id, period)
);
CREATE TABLE badges (unit_id TEXT, badge_id TEXT, at INTEGER NOT NULL, PRIMARY KEY (unit_id, badge_id));
CREATE TABLE levels (scope TEXT PRIMARY KEY, level INTEGER NOT NULL);  -- 'overall' or unit id

CREATE TABLE problems (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,     -- job_failed | mail_stuck | stuck | push_failed | …
  ref_kind TEXT, ref_id TEXT, unit_id TEXT, message TEXT NOT NULL,
  created_at INTEGER NOT NULL, resolved_at INTEGER
);
CREATE TABLE notices (                         -- system notices: not mail, shown and pushed at once
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, message TEXT NOT NULL, data TEXT,
  created_at INTEGER NOT NULL, cleared_at INTEGER
);
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY, endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  device_token_hash TEXT NOT NULL, created_at INTEGER NOT NULL, last_ok_at INTEGER, failures INTEGER DEFAULT 0
);
CREATE TABLE push_log (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, day TEXT, at INTEGER);
CREATE TABLE runners (id TEXT PRIMARY KEY, last_heartbeat_at INTEGER, limited_until INTEGER, version TEXT);
CREATE TABLE briefs (day TEXT PRIMARY KEY, status TEXT, requested_at INTEGER, compiled_at INTEGER, mail_id TEXT);
CREATE TABLE once (key TEXT PRIMARY KEY, at INTEGER NOT NULL);  -- "already done" keys for queue messages, schedules, ingest
```

Places and trays are not tables. Places come from `config/places.yaml` plus
one `unit:<id>` home for each unit that has an agent. Trays are `hq:me`,
`hq:chief` and `unit:<id>`, with their piles worked out from `mail`.

The admin panel adds two tables and one column; see §13.

## 5. API

The web API lives under `/api`. The demo copy has the same shapes under
`/demo/api`. Every event carries `source`. The machine Worker has its own
paths. JSON throughout, with times as ISO strings in responses.

### Main types

```ts
type PlaceId = string;   // 'hq' | 'archive' | 'lounge' | 'gym' | `unit:${string}` | …
type Trip = { id: string; from: PlaceId; to: PlaceId; start: string; arrival: string;
              turned_back?: { from_trip: string; at_fraction: number } };
type Location = { place: PlaceId } | { trip: Trip };
type Agent = { id: string; unit: string; name: string; kind: 'llm' | 'script';
               state: 'working' | 'resting'; location: Location;
               attention: 'none' | 'needs_you' | 'error';
               job?: { id: string; type: string; label: string; progress: number | null } };
type Carrier = { id: string; state: 'idle' | 'collecting' | 'carrying'; location: Location;
                 load?: { from_tray: string; to_tray: string; mail: string[] } };
type Unit = { id: string; name: string; color: string; description: string; parent?: string;
              has_tray: boolean; agents: string[]; board: 'widgets' | 'panel' };
type Place = { id: PlaceId; label: string; kind: 'unit_home' | 'hq' | 'rest' | 'archive'; unit?: string };
type Tray = { id: string; place: PlaceId; incoming: number; outgoing: number };
type Mail = { id; thread; reply_to?; from_tray; to_tray; kind; subject; body;
              attachments: FileRef[]; actions: Action[]; urgency; status;
              created_at; picked_up_at?; delivered_at?; handled_at?; answer? };
type Action = { id: string; label: string; input_schema: JsonSchema };
type Event = { id: number; at: string; type: string; source: 'live' | 'demo';
               unit?: string; agent?: string; data: object };
```

### Web endpoints (behind the login)

| Method and path | Request | Response |
|---|---|---|
| `GET /api/state` | | `{now, source, cursor, units, places, agents, carriers, trays, notices, problems_open, spend: {today_usd, cap_usd, capped}}` |
| `GET /api/events?since=<cursor>&limit=` | | `{events: Event[], cursor}` (poll every 1–2 s) |
| `GET /api/agents/:id` | | `{agent, job: {…, steps[], tools[], progress}, queue[], history[]}` |
| `GET /api/activity?since=&agent=&unit=` | | `{steps: [{at, agent, job, tool, label}], cursor}` |
| `GET /api/trays/:id?pile=incoming\|outgoing` | | `{mail: Mail[]}` |
| `GET /api/mail?tray=&status=&cursor=` · `GET /api/mail/:id` · `GET /api/threads/:id` | | mail, or a thread's mail in order |
| `POST /api/mail` | `{to: 'office' \| 'unit:<id>', kind?, subject, body, attachments?: fileId[], urgency?}` | `{mail}`, waiting in my outgoing pile |
| `POST /api/mail/:id/actions` | `{action, input}` or `{dismiss: true}` | `{mail}` |
| `POST /api/files` | raw body, `content-type`, `x-filename` | `{id, name, content_type, size}` |
| `GET /api/buckets` · `POST /api/buckets/:input/scan` | | declared upload buckets; the scan reads anything not read yet, `{listed, queued}` (§15) |
| `GET /api/files/:id` | | the file |
| `GET /api/forms` | | `[{unit, id, title, schema}]` |
| `POST /api/forms/:unit/:form` | form values | `{record}` (no carrier, no model) |
| `GET /api/records?unit=&type=&from=&to=&cursor=` | | `{records, cursor}` |
| `PATCH /api/records/:id` · `DELETE /api/records/:id` | `{data}` | `{record}` (each one an event) |
| `GET /api/units` · `GET /api/units/:id/board` | | units; board = `{widgets: Widget[]}` or `{panel: {url}}` |
| `GET\|PUT /api/units/:id/settings` | PUT `{key, value, effective_from?, period?}` | `{defs, values}` |
| `GET\|PUT /api/settings` | global: carriers, travel and walk times, quiet hours, spend cap, brief time, … | same shape |
| `GET /api/setup` | | the admin panel's setup checklist: every setting marked `setup`, each LLM agent's provider list, and what is still missing |
| `PUT /api/agents/:id/providers` | `{providers: [{provider: 'claude-local', model: 'sonnet'}, {provider: 'anthropic-api', model: 'claude-sonnet-5-5'}]}` | the saved list, or 422 naming each model that lacks something the agent needs |
| `GET /api/brief/today` | | `{day, status, lines: [{unit, text \| null}], at_risk: Streak[], mail_id}` |
| `GET /api/streaks` | | `{units: [{unit, xp, level, badges, streaks: [{id, name, period, current, best, at_risk}]}], overall: {xp, level}}` |
| `GET /api/memory?q=&unit=&kind=&cursor=` · `GET /api/memory/:id` | | browse and search |
| `GET /api/problems` · `POST /api/problems/:id/retry` · `POST /api/problems/:id/resolve` | | |
| `GET /api/notices` | | open system notices |
| `GET /api/push/key` · `POST /api/push/subscriptions` · `DELETE /api/push/subscriptions/:id` · `POST /api/push/test` | subscription | `{id, device_token}` |
| `GET /api/export` | | NDJSON of every table (backup) |
| `POST /demo/api/scenario/start` · `POST /demo/api/scenario/reset` | | demo only |

The admin panel adds a few more endpoints; see §13.

### Machine endpoints (own tokens, no login)

| Method and path | Auth | Purpose |
|---|---|---|
| `POST /ingest/:source` | bridge token | `{items: [...]}` → the department that declared that source. Replies `{accepted, duplicates}` |
| `POST /runner/heartbeat` | runner token | `{runner_id, version, limited_until?}` → `{local_enabled}`, every 30 s |
| `POST /runner/claim` | runner token | a job ready for `claude-local`: prompt, role, model alias, attachment links, job-scoped MCP token, lease. Short request, no long-poll |
| `POST /runner/jobs/:id/steps` · `/finish` · `/fail` · `/release` | runner token | steps, result, failure, or limit reached |
| `POST /mcp` | MCP token (job-scoped for the runner) | MCP over streamable HTTP. Only the core's shared tools |
| `GET /files/:id?exp=&sig=` | signed link | short-lived attachment link, for the runner |
| `POST /push/renew` | device token | re-subscribe when the browser rotates the subscription |

Slip images never pass through a Worker on the way in. The phone writes to the
slips bucket with an R2 token scoped to that bucket. The bucket's
object-created event goes to `lo-uploads` (§15).

## 6. The department contract

`department.yaml`:

```yaml
id: education                  # must match the folder name
name: Education
color: "#5B9BFF"
description: Courses, grades, exams, deadlines and study.   # the chief routes by this
parent: null
mail_agent: clerk              # which agent takes tray mail
shares: []                     # record types other units may read through the core
inputs: []                     # e.g. [{source: health}] or [{bucket: slips}]
schedule: []                   # e.g. [{job: evening_batch, at: "21:00"}] (Bangkok time)
mail_kinds:                    # urgency and push for each kind of mail this unit sends
  brief_line: {urgency: low}
  default:    {urgency: normal}
```

`agents/clerk.md`:

```md
---
id: clerk
name: Education clerk
kind: script                  # or llm
providers: []                 # llm only: the order to try, e.g. [claude-local, anthropic-api]
                              # no models here: you choose each one in the admin panel
needs: []                     # e.g. [images, tools]; a model lacking one can't be saved
tools: []                     # shared or unit tools this agent may call
---
Role prompt (unused for script agents).
```

The TypeScript side, in `core/src/contract.ts`:

```ts
export interface JobHandler { type: string; agent?: string; usesModel: boolean;
  patience: 'now' | 'can_wait'; label: string;
  run(ctx: JobCtx, input: unknown): Promise<unknown> }
export interface InputHandler { source: string;                 // 'health', 'bucket:slips', …
  handle(ctx: InputCtx, item: unknown): Promise<void> }         // saves records, creates jobs
export interface FormDef { id: string; title: string; schema: ZodObject;
  save(ctx: FormCtx, values: unknown): Promise<RecordInput> }
export interface ActionDef { id: string; label: string; input: ZodType;
  apply(ctx: ActionCtx, mail: Mail, input: unknown): Promise<void> }
export interface SettingDef { key: string; label: string; help?: string;
  type: 'number' | 'money' | 'text' | 'select' | 'time' | 'time_range' | 'toggle' | 'list' | 'table';
  unit?: string;                 // shown after the value, e.g. 'kg a week'
  columns?: { key: string; label: string; type: 'text' | 'number'; unit?: string }[];  // for 'table', e.g. target lifts
  setup?: boolean;               // listed on the admin panel's setup checklist
  perPeriod?: 'month'; options?: string[] }
export interface StreakDef { id: string; name: string; period: 'day' | 'week' | 'month';
  inputs: { records?: string[]; shared?: { owner: string; type: string }[]; settings?: string[] };
  kept(p: PeriodView): boolean | null;        // null = no goal set, skipped
  atRisk?(p: PeriodView): boolean; xp?: number }
export interface BadgeDef { id: string; name: string; streak: string; run: number }
export type Widget = { kind: 'number' | 'progress' | 'bars' | 'line' | 'list'; title: string; data: unknown };

// The only door from a department into the core:
export interface JobCtx {
  unit: string; agent: string; job: JobInfo; now(): Date;
  setting<T>(key: string, at?: string): Promise<T | null>;
  records: { add; update; remove; list };               // this unit's own records
  shared(owner: string, type: string, filter?): Promise<Rec[]>;  // [] if owner gone or not shared
  mail: { send(m: { to: 'me' | 'office' | `unit:${string}`; kind; subject; body; actions?; files? }) };
  memory: { read(q); write(m) }; files: { get(id) };
  step(label: string, tool?: string): Promise<void>; progress(p: number): Promise<void>;
  model: { generate(opts) };   // provider order, fallbacks, spend cap, usage: all handled by the core
}
```

`hq/` has the same files. The chief's job types are `route`, `brief_compile`
and `handle_mail`. Shell units get `handle_mail` (store the mail and its
attachments in memory) and `brief_line` (reply "nothing to report"), both
script jobs.

## 7. How the moving parts work

**Mail trip.**
1. `send` inserts mail as `waiting` in the sender's outgoing pile and asks the
   engine to dispatch.
2. The engine picks the most urgent, then oldest, group of mail (one tray to
   one destination tray) and an idle carrier at HQ. It emits
   `carrier.alerted`, sets the carrier to `collecting` and starts a trip to
   the source tray.
3. On arrival it takes everything waiting there for that destination and
   emits `mail.picked_up`. The mail becomes `in_transit` and the carrier
   `carrying`, on a trip to the destination.
4. On arrival the mail is `delivered` (`mail.delivered`). The carrier goes
   straight to the next waiting pickup, or back to HQ as `idle` on a trip.
5. If every carrier is busy, mail waits. Mail waiting longer than
   `mail.max_wait_minutes` goes on the problem list.

Leg times are settings: `travel.leg_seconds` (default 12) and
`travel.hq_leg_seconds` (default 4) for a leg with both ends inside HQ. So my
tray to the chief's tray is two short legs.

**Delivery effects.**
- To a unit's tray: a job for the unit's mail agent (`brief_line` if the mail
  is a brief request, else `handle_mail`).
- To the chief's tray: a `route` job.
- To my tray: push rules (below) and the attention flag.

**Working and resting.**
- When a job is created, the core decides if it can run now (see providers).
  If yes, and the agent is resting or walking to rest, the agent is called:
  `agent.called {agent, place}`, then `agent.moved` with a trip home.
- An agent caught mid-walk turns back. Its new trip lasts as long as it had
  already walked, recorded as a fraction so no coordinates are needed.
- On arrival: `agent.arrived`, then `job.started`. Jobs run one at a time:
  `now` jobs first, then oldest first.
- With nothing left, the agent picks the rest place with the fewest agents at
  or heading to it, avoiding its last one when tied, and walks there.
- The walk time is `travel.walk_seconds` (default 10).

**Jobs and providers.**
- A job runs in the `lo-work` consumer, with the agent at home.
- Script jobs just run.
- LLM jobs try the agent's provider list in order:
  - `claude-local` is used only if the local switch is on, the runner's
    heartbeat is fresh and it has not hit its limit.
  - A `can_wait` job whose first provider is offline is `deferred`. The agent
    stays resting. The job becomes ready when the runner comes online or at
    its deadline (default 12 h; brief lines: brief time minus 30 min), then
    falls through.
  - Paid calls check the spend cap first. If the cap is reached, the job
    waits for the runner or the next Bangkok day, never the problem list.
  - Retries use queue delays (10 s, then 60 s), then the next provider, then
    the problem list. The agent's flag becomes `error` until its next success.
- No model is chosen for you. An LLM agent whose list has no model it can
  use right now (no model picked, key not set, or only your PC while the local
  switch is off) gets its jobs held with reason `no_model`. A system notice
  names the agent, and the jobs start once you choose a model in the admin
  panel. These jobs never go on the problem list.
- Each paid call is priced from the models table at that moment, and the cost
  is stored with the call, so a later price change never rewrites past spend.
- Until phase 5, the local switch is off.

**Memory is open-ended.**
- A memory entry's `kind` is free text, not a fixed list. A unit can start
  writing a new kind without a schema change.
- Every client shows any kind with one generic view (title, body, date, unit,
  tags, attachments), so a new kind appears in the supply room with no
  client change.
- A kind may also get its own nicer view later.
- Agents write through the `write_memory` tool. Telling an agent by mail to
  remember something is enough.

**Safe to repeat.** Every job, mail and record that comes from a message has
an idempotency key. Every engine message checks state first. The `once` table
marks schedules and ingested items as done.

**Brief.**
1. At `brief.time` minus `brief.request_lead_minutes` (default 07:00 minus
   60), the chief mails a request to every unit with an agent, all in one
   thread.
2. Each unit's line is a `can_wait` job with its deadline 30 minutes before
   the brief.
3. At brief time the chief's `brief_compile` job (script, no model) lists the
   replies, marks missing ones "no reply", adds streaks at risk, mails the
   brief to me (routine push) and stores it in memory.

**Streaks.**
- A record or setting change that a streak lists as input re-evaluates that
  streak from its first period to today.
- The core loads the inputs once and calls the unit's pure `kept()` for each
  period.
- Differences from `streak_periods` produce `streak.extended`, `.broken` or
  `.recalculated`. XP is inserted once per kept period. Badges fire at their
  run length. Levels come from total XP.
- A cron step just after midnight Bangkok closes the day, the Monday week and
  the month.

**Notifications.**
- Urgent mail pushes as soon as it is delivered to my tray.
- Mail whose kind is marked `push: routine` (the brief, the evening batch)
  sends one push listing everything waiting, at most 2 a day.
- Low never pushes. System notices push at once.
- Quiet hours delay a push to their end, except urgent pushes and notices if
  `quiet.urgent_breaks` is on.

**Demo.**
- Same code, other database: `/demo/api` uses `life-office-demo`, the `demo/`
  prefix in the files bucket, and the fake provider only. Push is off.
- A scripted scenario (mail, trips, breaks, jobs with steps, one failure, one
  streak event) runs while a demo client is polling and stops when nobody
  watches. Reset wipes the demo database.

**Login.**
- The web Worker also checks Access's signed header itself, using Hono's JWK
  middleware.
- Machine tokens are created in the admin panel and stored only as a SHA-256
  hash (§13). The runner's per-job MCP token is a short-lived signed token.
- Local dev skips Access only through a flag in `.dev.vars`, which is never
  committed.

## 8. Dependencies

Every one needs your approval here. I will ask before adding any other.

| Package | Where | Why |
|---|---|---|
| `hono` | Workers | small router built for Workers; JWK middleware for the Access check |
| `ai`, `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google`, `@openrouter/ai-sdk-provider` | Workers | the single provider adapter the spec asks for (§8). Its gateway feature is never used. |
| `zod` | Workers, clients | schemas for forms, actions, tools and settings; JSON Schema for clients. Already required by `ai`. |
| `@block65/webcrypto-web-push` | Workers | Web Push encryption and VAPID using Web Crypto, works on Workers |
| `wrangler` | dev | dev server, migrations, deploy |
| `typescript` | dev | types |
| `vitest@4`, `@cloudflare/vitest-plugin` (renamed from `@cloudflare/vitest-pool-workers`, switch approved 10 Oct 2026) | dev | tests inside the Workers runtime with real D1, R2 and Queues bindings |
| `esbuild` | dev | bundles the clients |
| `yaml` | dev | reads `department.yaml`, `places.yaml` and the starting model list at build time only |
| `@modelcontextprotocol/sdk` | Workers, phase 5 | the MCP endpoint. I'll confirm in phase 5 that it runs statelessly on Workers; if not, I'll write the small JSON-RPC part myself. |
| `three` | theme, phase 6 | the 3D office |

The admin panel and the plain client need nothing extra: plain TypeScript,
bundled by `esbuild`. The runner (phase 5) plans no npm packages: Node
built-ins plus the `claude` CLI you already have. The bridge (phase 4) is decided at phase 4. Tests use
the AI SDK's built-in mock model as the fake provider.

## 9. Expected monthly cost

| Item | Cost | Notes |
|---|---|---|
| Cloudflare Workers Paid | **$5.00** | includes 10M requests, 30M CPU ms, D1 (25B reads, 50M writes, 5 GB), 1M queue operations, Durable Objects. Our use is a small fraction: a client polling every 2 s 24/7 is about 1.3M requests a month; queues about 0.1–0.3M operations. |
| R2 | $0 | free tier: 10 GB stored, 1M writes, 10M reads; no egress fee. Slips and attachments are well under. |
| Cloudflare Access (Zero Trust Free, up to 50 users) | $0 | sign-up may ask for a payment method; nothing is charged on the free plan |
| `workers.dev` URLs, cron, Web Push | $0 | no custom domain needed |
| Model API calls | variable, **capped daily by your spend cap** | rough guide: slip reading about $0.0004 each on Haiku 5.5 or $0.01 on Sonnet 5.5; a weekly review about $0.04 on Sonnet 5.5. A month is likely $1–5 depending on the models you pick, and less once the runner takes `can_wait` jobs on your subscription. |
| **Total fixed** | **$5.00 a month** | plus model calls, within the cap |

To check later, and I'll tell you before anything costs money:
- Phase 2: a free folder-sync app that writes to R2's S3 API (Round Sync is
  free and open source; FolderSync's free tier may also work). Tasker costs
  about $3.50 one-off and is only the fallback; MacroDroid's free tier is the
  other fallback.
- Phase 3: whether Lyfta's API needs a paid Lyfta plan.
- Phase 4: a side-loaded Android app costs nothing; no Play Store account.

## 10. Phases

I stop for your check at the end of each phase.

**Phase 1: core.** Built and tested locally first.
1. `git init` (local only, no remote), scaffold, registry generator,
   migrations, `_template`, `config/`.
2. Engine: places, trips, carriers, trays, mail, working and resting, the
   announcement, timers, events.
3. Jobs, provider adapter (API path and fake), spend cap, problem list,
   retries.
4. HQ routing and brief, the two shells, memory, settings, streaks,
   notifications, demo mode.
5. Plain client, admin panel (§13), installable app, README.
6. Once your Cloudflare account is ready: confirm Access covers only the web
   Worker, measure real queue lateness, then the first deploy.

Done when:
- I can do everything from the plain client, and configure everything from
  the admin panel.
- I can watch mail make its real trip, and an agent go on break, get called
  and walk back before starting.
- A throwaway third unit copied from `_template` shows up everywhere with no
  other change.

Tests cover each of these, plus double delivery, the spend cap, provider
fallthrough, late records recalculating a streak, Bangkok period edges and
demo isolation.

**Phase 2: Finance.** Check R2 events to a queue (and the direct test entry
point), then slips, the spending form, mail parsing, the evening batch,
budgets and warnings, month close and the board. Done when a sample slip
uploaded to the bucket becomes a transaction, shows in the evening batch, and
moves the budget.

**Phase 3: Health.** Check Lyfta's API, then the fitness coach (read-only),
the nutritionist and shared weight. Done when your Lyfta history is imported
and both weekly reviews run.

**Phase 4: phone bridge.** Check that Mi Fitness writes sleep stages to
Health Connect, then propose the simplest bridge before building it. Done when
a night's sleep arrives on its own.

**Phase 5: local runner and MCP endpoint.** Check Claude Code non-interactive
mode on your subscription first. Done when a `can_wait` job runs on your PC,
and falls back to the API when the PC is off.

**Phase 6: 3D office theme,** steps (a) to (f), stopping after each. Built
against demo mode. Done when, in live mode, it and the plain client show the
same state, and a new unit folder appears without theme changes.

## 11. Your answers (10 Oct 2026)

1. **Project location:** stays where it is. OneDrive sync is off. If the `#`
   in the path breaks a tool, I'll tell you rather than work around it
   silently.
2. **Cloudflare account:** not set up yet. Phase 1 is built and tested
   locally. Before the first deploy you'll need the Workers Paid plan
   ($5 a month), a Zero Trust team (free), and to run `npx wrangler login`
   yourself.
3. **Models:** no defaults. Agent files list only the order of providers. You
   choose every model in the admin panel (§13), and an agent with none has its
   jobs held with a notice (§7).
4. **Language:** agents write to you in English. Thai text in your data, such
   as recipient names on slips, stays as it is.
5. **GitHub:** the repository is on GitHub (`PoomPuwadon/life-office`). From
   phase 2, commits are pushed at milestones. `.gitignore` keeps secrets out.

The gain rate (spec §12) is entered in the admin panel in phase 3, so I'll
ask for it then.

## 12. How I read some unclear points

Tell me if any of these is wrong.

- **Paths.** The spec's `GET /state` and others are served as `/api/state`,
  and the demo copies as `/demo/api/state`, so they don't collide with the
  client pages.
- **Carrier states.** A carrier going back to HQ is `idle` with a trip as its
  location, so it has only the three states in the spec. A returning carrier
  is not sent off mid-trip; it takes new work when it reaches HQ.
- **Unit migrations.** `schema.sql` is a unit's first migration. Later changes
  go in its `migrations/` folder. Both are that unit's own migration in
  CLAUDE.md's sense.
- **Routing reply.** The chief's routing sends no "forwarded" mail back to
  you. The thread shows where your mail went, and the unit replies itself.
  If the chief can't tell, it asks you with an action listing the units.
- **Extra events.** Besides the events the spec names, I'll add:
  `agent.arrived`, `carrier.moved`, `carrier.arrived`, `job.created`,
  `job.deferred`, `record.*`, `setting.changed`, `memory.written`,
  `problem.*`, `notice.*`, `spend.updated`, `provider.online` and
  `provider.offline`. This follows "every change emits an event".
- **No cap set.** An unset spend cap counts as $0. Paid calls stay off, with a
  notice, until you set it in the admin panel. This keeps personal values out
  of code and avoids surprise spend.
- **Monthly limits.** Monthly budget limits are per-month settings (the
  `period` column). They don't carry into the next month, so a month with no
  limits entered gets no warnings and says so (spec §11).

## 13. The admin panel

Mockup: `docs/admin-panel-mockup.html`, also published at
https://claude.ai/artifact/AiKZT82AUPqDBtTXbMBJVZ (private to you). Like the
sketch, it is a design reference with sample data. The real panel will be
written from scratch against the API and won't reuse the mockup's code.

### What it is

- **Its own client.** It lives in `clients/admin/` (with its own CLAUDE.md)
  and is served at `/admin` by the web Worker, behind the same login. Like any
  client, it talks to the core only through the API.
- **It replaces the setup page.** The spec puts a setup page in the plain
  client (spec §15). The admin panel takes over that job: its first page is
  the setup checklist, and the plain client links to it.
- **Phone and PC.** It works on both. It has the same live/demo switch and
  DEMO label as the other clients; in demo it changes only the demo sandbox.
- **Built from definitions.** Each unit's page comes from that folder's
  `settings.ts`. The checklist comes from every setting marked `setup`, plus
  agents without a model. A new unit folder appears with no change to the
  panel.
- **Folder-owned things are read-only.** Unit descriptions, mail urgency,
  streaks, role prompts and rest places live in files. The panel shows them
  read-only, with the file to edit.
- **No secrets shown.** API keys stay Worker secrets. The panel shows only
  whether each one is set, plus the `wrangler` command to set it.

### Pages

| Page | What you do there |
|---|---|
| Setup | Status at a glance: your PC, spend today, open problems, how late trips run. Below it, a checklist of everything only you can enter, each item with a button that takes you to it. |
| Agents and models | Each LLM agent's provider order, and a model for each provider. A model that lacks something the agent needs (images, tools) can't be saved. One action gives every agent without a model the same model. |
| Models | Every model agents can choose: what it can do (images, tools), its prices, and which agents use it. Add a model, edit it, "Try it" with one tiny request, retire or restore it. |
| Units | Each unit's settings, with history and scheduled changes you can cancel. Per-month values, such as budget limits, have a month stepper and "start from last month". Mail urgency and streaks, read-only. |
| Office | Carriers, trip and walk times, the mail waiting limit, the longest a job that can wait will wait. Rest places, read-only. |
| Spending | Today and this month; the last 14 days against the cap; cost by model. The daily cap. Your PC's status, the local switch and its time limit. Which API keys are set. |
| Notifications | The push rules (read-only), quiet hours, devices (add, test, remove), recent pushes. |
| Access | Who is signed in. Machine tokens: create (shown once) and revoke. The machine address. Slip upload steps. |
| Problems | The problem list (retry, resolve) and system notices. |
| Data | Every settings change, backup export, units found in folders, demo sandbox reset. |

### Changing a setting

Every setting has an effective date (spec §1). "Change" asks for the new value
and "Applies from", which defaults to today.

- A future date schedules the change. You can cancel it until it takes effect.
- A past date is allowed, with a warning: past periods are worked out again,
  and XP and badges already earned stay (spec §5).
- Nothing is overwritten. Earlier values stay listed under the setting.

### Schema additions

```sql
CREATE TABLE machine_tokens (                -- instead of keeping machine tokens as Worker secrets
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('runner','bridge','mcp')),
  token_hash TEXT NOT NULL UNIQUE,           -- SHA-256; the token is shown once and never stored
  created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER
);
CREATE TABLE system_state (                  -- last cron run, last registry sync, last export
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL
);
ALTER TABLE trips ADD COLUMN arrived_at INTEGER;   -- real arrival time, to measure lateness

CREATE TABLE models (                        -- managed on the Models page
  id TEXT PRIMARY KEY,                       -- '<provider>:<model>'
  provider TEXT NOT NULL,                    -- one of the providers the code supports
  model TEXT NOT NULL, name TEXT NOT NULL,   -- model: exactly as the provider names it
  images INTEGER NOT NULL, tools INTEGER NOT NULL,
  input_usd_per_m REAL, output_usd_per_m REAL,          -- NULL for your PC (subscription)
  long_prompt_tokens INTEGER,                -- optional higher price for long prompts,
  long_input_usd_per_m REAL, long_output_usd_per_m REAL, -- e.g. Haiku 5.5 above 100K tokens
  note TEXT, source TEXT NOT NULL,           -- 'starting list' | 'panel'
  created_at INTEGER NOT NULL, updated_at INTEGER, retired_at INTEGER,
  UNIQUE (provider, model)
);
```

How models work now:
- **Starting list.** On deploy, any model in `config/models.yaml` that the
  database doesn't have yet is added. Existing rows are never changed, and a
  retired model is never brought back. Everything after that is done in the
  panel.
- **Providers.** Providers come with the code: your PC, Anthropic, OpenAI,
  Google and OpenRouter. Models are yours to manage. A new provider still
  needs code.
- **Capability checks.**
  - An agent's list can't be saved with a model that lacks something the
    agent needs.
  - A model can't be edited to drop images or tools while an agent that needs
    them uses it.
  - A model can't be retired while any agent uses it.
- **Events.** Each change is an event: `model.added`, `model.changed`,
  `model.retired` and `model.restored`.

Each agent's provider choices are a setting (scope `agent:<id>`, key
`providers`), so they get effective dates and appear in the change log like
everything else. The change log is read from `setting.changed` events, so it
needs no table of its own.

### API additions

| Method and path | Request | Response |
|---|---|---|
| `GET /api/admin/status` | | `{runner: {online, last_heartbeat, limited_until}, spend: {today_usd, month_usd, cap_usd}, problems_open, trips: {late_ms_p95, late_ms_max, sample}, cron_last_run, registry: {synced_at, units}, secrets: {NAME: true \| false}}` |
| `GET /api/models?retired=` | | `{models: [{…, used_by: agentId[]}]}` |
| `POST /api/models` | `{provider, model, name, images, tools, input_usd_per_m, output_usd_per_m, long_*?, note?}` | `{model}`, or 409 if it is already listed |
| `PATCH /api/models/:id` | any of name, images, tools, prices, note | `{model}`, or 422 naming the agents that need what it would drop |
| `POST /api/models/:id/retire` · `POST /api/models/:id/restore` | | retire is refused while an agent uses it |
| `POST /api/models/:id/try` | | `{ok, latency_ms, cost_usd, error?}`: one tiny request, counted in today's spend, refused once the cap is reached |
| `GET /api/usage?from=&to=&by=day\|model` | | `{rows: [{key, calls, input_tokens, output_tokens, cost_usd}]}` |
| `GET /api/settings/history?scope=&key=` | | `{values: [{id, value, effective_from, period}], scheduled: [...]}` (also part of the settings responses) |
| `DELETE /api/settings/entries/:id` | | cancels a scheduled value; refused once it has taken effect |
| `GET /api/changes?cursor=` | | settings changes, newest first |
| `GET /api/admin/tokens` · `POST /api/admin/tokens` · `DELETE /api/admin/tokens/:id` | POST `{name, kind}` | POST returns `{token, record}`; this is the only response that ever contains the token |
| `GET /api/push/devices` · `DELETE /api/push/devices/:id` | | the push devices, by the name you see |

For `secrets`, the Worker checks only whether each named secret exists, and
returns true or false.

### Decisions

Decided on 10 Oct 2026:
- **Models:** the panel can add, edit and retire models (above).
- **Look:** the mockup's look stays: the sketch's dark heads-up style, with a
  light version for daylight.

- **One place for settings:** the admin panel is the only place you enter
  settings. The plain client has no setup page and links to the panel.
- **Machine tokens:** made on the panel's Access page, shown once, kept only
  as a hash, and revocable there.

## 14. Changes to the spec

The spec (`docs/SPEC.md`) stays as you wrote it. Where this list differs from
it, this list wins.

| Date | Spec | Change |
|---|---|---|
| 10 Oct 2026 | §8 "The default for Claude agents is `claude-local, anthropic-api`" | The provider order stays as the default, but no model is chosen for you. You pick each model in the admin panel; until then the agent's jobs are held with a notice. |
| 10 Oct 2026 | "Model capabilities: keep a small hand-written table"; §8 "Fail at build time…" | The table lives in the database and is managed on the admin panel's Models page. `config/models.yaml` only seeds it. The capability check happens when you save, not at build time. |
| 10 Oct 2026 | §15 "A setup page in the plain client" | There is no setup page in the plain client. Everything you enter yourself is entered in the admin panel (`clients/admin/`, at `/admin`). |

## 15. Phase 2 (Finance)

Agreed 10 Oct 2026. Finance's own notes are `departments/finance/CLAUDE.md`.

**Checked first: R2 events in local dev.** They do not reach a queue (wrangler
4.149.0: a local bucket write produced no queue message, while a message sent by
hand was consumed; the local R2 code has no event emitter, and notification
rules live on the account, not in `wrangler.jsonc`). So the core has a direct
entry point (`handleBucketEvent`, used by tests) and a scan.

**Core change: upload buckets** (generic; the core never names a department).
- A unit declares `inputs: [{bucket: <name>}]` and handles the source
  `bucket:<name>`. The binding is `BUCKET_<NAME>` in `wrangler.jsonc`;
  `npm run gen` maps it to the bucket's name and fails if it is missing.
- Events go to one queue, `lo-uploads` (the plan's `lo-slips`, renamed because
  it serves any declared bucket). The core copies each new object into its
  files (deduped by SHA-256), hands the unit a `BucketItem`, and marks the
  object done, so a repeat delivery does nothing. Deletions are only logged.
- `POST /api/buckets/:input/scan` lists a bucket and queues events for
  anything not read yet: local dev, missed events, slips from before the rule.
  The admin panel's Data page has a **Check now** button for it.
- Events: `bucket.received`, `bucket.ignored`, `bucket.scanned`.
- No schema change.

**Other agreed changes outside Finance's folder.**
- Mail action args may carry `defaults` (pre-fill) and per-field `choices`;
  the shared form renderer draws them.
- A plain `Error` thrown by a unit's form `save` or action `apply` is shown as
  a 400 with its message, not a server error.
- `departments/*/test/` runs with `npm test`, so a unit's tests go with it.
- Core tests that listed departments by hand now read the registry.
- Plain client: the tray kept being redrawn under me while I typed an answer;
  it now keeps edited fields and focus.

**Decisions.** Every batch mail stays until each line is answered or the mail
is dismissed. Queue name `lo-uploads`; slips copied into the files bucket;
pace warnings from day 8; THB only; warnings for the current month only.

**Left for the end of phase 2.** Tuning the reading prompt on the sample slips
(with a real model, after asking about cost), and the on-account part: the
bucket, the queue, the notification rule, the phone's folder sync, and one
real slip end to end.

**First deploy (10–11 Oct 2026).** Live at `life-office.poom-t07.workers.dev`
(behind Access, team `small-frog-e067`) and `life-office-machine.poom-t07.workers.dev`
(tokens, `/health` open). Checked: Access sends a stranger to the login on
every web path; the machine Worker answers without one; the installed app needed
`crossorigin="use-credentials"` on its manifest link; push works. Slip sync
works through Round Sync (an Alias remote pointing at `slips:life-office-slips`,
because a bucket-only token can't list buckets); the 592 old slips the first
sync uploaded were removed from the app before any model was chosen, and are
remembered so they are never read. Models must be chosen on each agent's
**Anthropic API** row; the "your PC" row stays unavailable until phase 5.

**Trip lateness, measured on the account.** Queue delays: 2.4 s late on
average (18 trips, worst 7.7 s), over the ~1 s line, so waits moved to the
Engine Durable Object's alarms (§2's fallback): 0.95 s on average (12 trips,
worst 3.4 s). The rest is the engine's own database calls while messages wait
their turn. Left as is for now; trim the engine's reads in phase 6, when the
3D office animates trips.

## 16. Phase 3 (Health)

Agreed 11 Oct 2026. The units' own notes are `departments/health/CLAUDE.md`,
`departments/fitness/CLAUDE.md` and `departments/nutrition/CLAUDE.md`.

**Checked first: Lyfta** (my.lyfta.app/developers and its `openapi.json`, then
calls with the real key on 11 Oct).
- Personal API keys are free; Premium is not needed. 60 calls a minute, 5,000 a
  day, `Authorization: Bearer <key>`, base `https://my.lyfta.app/api/v1`.
- Read endpoints: `workouts` (full sets, 100 a page, `from`/`to` by UTC day),
  `workouts/summary`, `exercises`, `exercises/progress`, `collections`
  (programs, `?view=full` for their workouts), `templates`, `schedule`. The same
  key can also create programs and templates, so the core allows GET only.
- Found with the real key: 47 workouts of history. `schedule` is **empty**:
  following a program does not make dated sessions, so Lyfta cannot say what
  was planned for a day. Every workout is titled "Evening Workout" (no link to
  the program day). Times are UTC with no zone (`2026-10-08 10:34:47` was 17:34
  in Bangkok, confirmed). Every set has `is_completed: false`, `body_weight` is
  0, `exercises/progress` is empty: all ignored. The program ("My Program #1",
  3 days) is readable with each exercise's stable id.
- So: planned sessions come from Life Office (a flexible week, below), lift
  progress is worked out from the sets, and each workout is matched to the
  closest program day by its exercises.

**Core changes** (generic; the core never names a unit or Lyfta).
1. *Outside services.* `department.yaml` `services: [{id, base, secret,
   per_minute, per_day}]`; `ctx.services.get(id, path, query)` and
   `.status(id)`. GET only, paths may not leave `base`, the key is a Worker
   secret the unit never sees, limits counted in `system_state`, no calls in
   demo mode, `setFakeService` for tests. The admin panel lists each service's
   secret. `LYFTA_API_KEY` left the core's secret list.
2. *Settings an agent may change.* `SettingDef.agentEditable`;
   `ctx.settings.editable() / set(key, value) / revert(id)` on job and input
   contexts. Own unit only, from today, through the same writer as the admin
   panel (`setting.changed` gains `by`), streaks recalculated, Undo restores
   the value from before.
3. *Mail urgency as a setting.* Every named mail kind (not `default`,
   `brief_line`) gets a unit setting `mail.<kind>.urgency` (low, normal,
   urgent; default from `department.yaml`; agent-editable).
4. *Schedule day from a setting.* `on_setting` beside `at_setting`; no value
   means the schedule does not run.
- Also: a trigger that works again resolves its own `trigger_failed` problem.
- No schema change, no new dependency.

**Units.** `health` (parent only), `fitness` (agent `coach`), `nutrition`
(agent `nutritionist`), both llm, providers `claude-local, anthropic-api`.

**Decisions (11 Oct 2026).**
- Gain rate 0.5 kg a week (entered in the admin panel; about +550 kcal a day).
- Flexible week: minimum 2, target 3, maximum 4 sessions (entered in the admin
  panel). A session is a day with a workout. The 22:00 check mails only when the
  rest of the week can no longer fit what is expected; answers: train tomorrow,
  settle for fewer, skip this week, or my own words. The streak always counts
  against the target; a second streak (and badges) for never going below the
  minimum.
- Sleep: a night under 7 h is flagged (setting); the weekly review and board
  also show bedtime and wake time consistency.
- The evening heads-up is urgent (pushes), and I can change that by asking.
- Weekly reviews on Monday morning; day and time are settings the agents can
  change. The review covers the most recent Monday-to-Sunday week that has
  ended by the review day.
- Agents change their own unit's small settings when I ask, with Undo.
- TDEE is a setting: I enter the start; each weekly review writes the new
  estimate as a dated value (kept per week as a `tdee_week` record too).
- Considered and dropped: a "builders" department that writes code. Code
  changes stay with Claude Code (repo, tests, my review); the runner stays
  locked down.

## 17. Phase 5 (local runner and MCP endpoint)

**Check (11 Oct 2026, Claude Code 2.1.296):** `claude -p` runs on the claude.ai
login (Pro plan, `apiKeySource: none`). With `--tools ""` and
`--strict-mcp-config` only the core's MCP tools are visible; an HTTP MCP server
with a bearer header and plain JSON replies works; images go in through
`--input-format stream-json`; `--json-schema` returns `structured_output`
(draft-07 only, no 2020-12 `$schema`). `--bare` cannot use the login and
`--safe-mode` drops the MCP server. Usage arrives as `rate_limit_event`
(5-hour and 7-day windows). A reached limit is untested.

**Design:** park and replay. A job's model call on the PC is saved in
`local_calls`; the job stays `running` (wait reason `runner`); the runner
claims, runs and finishes it; the job runs again and gets the saved answer.
Details and the fall-through rules: `runner/CLAUDE.md`.

**Schema:** `core/migrations/0002_runner.sql` adds `local_calls` and
`runners.limits`.

**API (machine Worker):** `POST /runner/heartbeat` · `/runner/claim` ·
`/runner/calls/:id/steps|finish|fail|release` (runner token; §5 said
`/runner/jobs/:id/…`, changed because the unit is one model call) ·
`GET /files/:id?exp=&sig=` (signed, 10 min) · `POST /mcp` (JSON-RPC:
`initialize`, `ping`, `tools/list`, `tools/call`; per-call token signed with
`FILE_LINK_SECRET`; `GET` answers 405). Admin status adds `runner.limits`.

**Dependencies:** none. `@modelcontextprotocol/sdk` (§8) is not used: the
JSON-RPC part is small and Claude Code accepts it.

**Your decisions (11 Oct 2026):** `/mcp` takes only the runner's call tokens
for now; start-at-login is a Task Scheduler task you set up
(`runner/CLAUDE.md`); real small runs are fine for the live check.

**Done when** a `can_wait` job runs on the PC, and the same kind of job falls
back to the API when the PC is off. **Passed:** on 11 Oct 2026 a nutrition
review ran on the PC (Sonnet); on 12 Oct, with the runner stopped and
`jobs.deadline_hours` set to 1 for the check, both reviews waited and ran on
the API at 07:00 and 07:15 (Haiku). The wait was set back to 12 h on 13 Oct.

## 18. Phase 6 (3D office theme)

Approved 11 Oct 2026. Spec §16, §17, §19 phase 6.

**Layout:** `themes/office3d/`: `manifest.json`, `main.ts` (wiring only),
`data/` (the only part that calls the API; reuses `clients/shared/api.ts`),
`layout/` (pure: manifest + units/places → floors, rooms, spots; trip → path
and position at time t), `scene/` (three.js only; gets snapshots and events,
sends intents), `panels/` (DOM only), `audio.ts` (sounds made in code),
`test/` (`node --test`). Scene and panels never import `data/`.

**Served at** `/office/` (built by `scripts/build-clients.ts` into
`public/office/`). The plain client stays at `/`. The installed app opens the
office (your choice, 13 Oct), with links both ways between the two.

**Manifest:** floors (top to bottom, grid), elevator, places (`floor`,
`cells`, `props` from a code-built catalogue, `work` or `rest` animations),
trays (`hq:me` at the console, `hq:chief` in the glass office), agent looks
per unit, and `defaults` (room, rest, agent tinted with the unit's API
colour, overflow floor "Annex"). Unknown units and rest places go to the
overflow floor.

**Core changes:** none for (a)–(c). Possibly DEMO memory entries and more
scenario steps in `core/src/demo.ts` for (d)/(e), shown before writing. The
engine read trim (`core/src/engine-do.ts`) is done in (f) only after Monday
12 Oct's fallback check, and only after you confirm again.

**Dependencies:** `three` (approved §8), `@types/three` (dev, approved
11 Oct 2026). Controls and name tags come from `three/addons`.

**Look (your decisions, 11 Oct 2026):** the sketch's style in new code:
slight perspective, soft bright light, chunky props. HQ is one 20×14 m room
(manifest `row_depth`) with a curved wall of five screens (my mail plus four
boards sharing out every department), my console on a lit round platform, a
hologram for the brief, dense server racks, a couch corner and the chief's
warm corner office. The lift stays at the side. HQ then took the sketch's
glass curtain walls and tiled floor, with the couch corner on the right. HQ
first, then the office and Health floors together. (A split-level version,
HQ as a deck over the office floor, was tried on 11 Oct and reverted.) HQ
approved 12 Oct. Office floor (your answers, 12 Oct): 2×2 order kept, the hall
and west lift kept; 22 m wide with 9 m rows; Finance 8 m, supply room 14 m,
Education and Extracurricular 11 m; dark-capped walls, glass to the hall, a
name sign per room; each room its own theme and very busy: Finance a trading
desk plus vault, the supply room a high-tech data store (the brain: server
aisles, core, memory archive, data walls), Education a study hall,
Extracurricular a creative studio. Finance, the supply room and
Extracurricular approved; Education redone as a grand library plus exam war
room (deadline wall, buried study desk, reading table, Exams and Grades
boards with no made-up numbers). Only its look: what Education does stays
undecided. Education approved 12 Oct. Health (your answers, 12 Oct): same
arrangement with 9 m rows; light walls with dark caps, glass to the hall; a
modern bright gym (strength, cardio facing the mirrors, stretching), the
coach's glass office filled; the lounge a café plus a games corner with a nap
pod; the nutritionist a clinic-style office; rest spots add napping and
chatting (behaviour in step c). The gym was then redone from your reference
image: polished concrete, a turf centrepiece with markings and plyo boxes,
weights, a boxing corner, cardio under TVs, a red lane stripe (the dome
lights were then removed). Look pass approved 12 Oct.

**Step (b), your choices (12 Oct), from a lineup of options:** agents in the
"big-head mini" chibi style; Finance in a suit, tie and glasses; the fitness
coach a personal trainer (headband, tank top, shorts, whistle, clipboard,
stopwatch); carriers are tall delivery pods with a mail locker. Placed from
live state with idle motion and name tags; walking is step (c).

**Step (c), your choices (12 Oct):** one realistic lift: riders are served in
the order they reach it, and riders going the same way share the car. Rest
happens at real props (treadmill, bench, nap pod, café, arcade; chatting at
free spots). A finished, failed or called agent spends the first ~1 s of its
walk on a beat (a cheer, a slump, a hop under the announcement) and walks a
little faster to fit. Robots drive their trips through halls and the lift
now; mail handling stays in (e). From a lineup: status marker D (a light
beacon: green working, blue resting, amber needs me, red error), all three
announcement styles together (speaker rings with a "Calling <name>" banner,
the room's screens flashing the name, a spotlight on the agent), and helper
bot ii (a small caretaker cart with lilac lights). A call or a failure on
another floor puts a dot on that floor's button.

**Step (d), your choices (13 Oct), from a lineup:** sitting 2 (14 cm
forward, legs hanging down); an agent opens as a floating card beside it
(style C) with an expand button to the full right panel (style A); rooms open
in the right panel after the camera dives in and dims the rest of the floor;
memory i (the browser in the panel, memory cases glowing in the units'
colours, the terminal pulsing); HQ screens α (my tray, every department's
board widgets drawn small, the brief on the hologram); the sketch's fonts
(Chakra Petch and IBM Plex Sans Thai) everywhere, screens included. Also
fixed 13 Oct: agents no longer jump or snap (trips come from `agent.moved`
events; late trips start when learned; a figure out of place walks there).
No core change; DEMO memory entries of other kinds were offered and not taken.

**Step (e), your choices (13 Oct), from a lineup:** mail rides inside the
robot's locker (style B) with a lit count on the door and a blinking green
light on top while it carries mail; moments are a rosette on the room's sign
with a glow (style 3) plus confetti; sounds are the retro bleeps (set B).
Writing mail: a Write form, then a robot collects it from my tray. The mail
panel opens from the Mail card, HQ's mail screen or my console. The activity
log is a ticker plus a panel; the mute button and volume sit with the view
buttons. No core change.

**Step (f), engine trim (13 Oct, after Monday's fallback check):** the Engine
Durable Object handles an arrival 0.3 s before it is due (the most `arrive`
already accepted, so mail can show as delivered up to 0.3 s before the trip's
time and `late_ms` can be slightly negative), checks the registry at most once
a minute (a deploy restarts it; web requests still check every time), and each
engine message reads a travel time at most once. "Set the next alarm before
waiting" was dropped: Cloudflare runs one `alarm()` at a time per object, so it
would not help; messages still run one after another. The real gain is
measured on the account after a deploy.

**Agreed spec changes (12 Oct), theme only, core unchanged:**
- Spec §16 "a trip is drawn to last exactly as long as its event says": a
  rider who has to wait for the lift arrives late. Everything else still
  fits the trip's time. If the core has started the job, the agent starts on
  reaching the desk.
- Spec §2 "idle carriers wait at HQ" (still true in the core) and §16 "every
  visible action has a reason": idle carriers roam, one per floor where they
  can (HQ first, then floors with the most trays). A carrier's next trip is
  drawn from wherever it is, timed as the core says. A floor with no carrier
  gets a helper cart, which never carries mail.

- (13 Oct, your request) A call about delivered mail waits until the robot on
  screen has put the mail in the agent's tray (at most 20 s), so the agent
  then reaches its desk a little after the core's time, as with the lift.
  Robots that set off late drive up to 1.6× faster to catch up.

**Rests when idle (13 Oct, your request, core change):** a per-agent setting
(scope `agent:<id>`, key `rests_when_idle`, like the model list; no schema
change). Its default comes from the agent file (`rests_when_idle`, true unless
false; the chief's is false). Off: the agent rests at its desk (state
`resting`, place its home), starts new jobs there with no call, and walks back
if it was resting elsewhere; on: it goes to a rest place as before.
`PUT /api/agents/:id/rest {rests_when_idle}` changes it (`setting.changed`,
then the engine wakes the agent so it moves); `GET /api/agents/:id` returns
it; the admin panel's agent cards have the toggle. A deploy (registry sync)
wakes agents whose file says they don't rest, so the chief walks home.

**Steps:** (a) building, stations, top bar, minimap, camera; (b) characters,
robots, idle motion, name tags; (c) event-driven work, markers, walks via the
elevator, breaks and the announcement; (d) stepping inside, click-to-focus
with the side panel, memory in the supply room, HQ screens; (e) robots
carrying mail, writing mail, mail actions, activity log, streaks, sound;
(f) reduce motion, phone performance, polish, engine trim, done check.
Built and checked locally in demo mode; no deploy needed until the end.
