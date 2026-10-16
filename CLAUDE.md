# Life Office

A personal, single-user app where agents grouped into departments manage parts
of my life. I see it as a building, but the look is swappable, so the core
knows nothing about how it is drawn.

The full spec is `docs/SPEC.md`. Read the section you are about to change
before you change behaviour. If this file and the spec disagree, stop and ask
me.

## Rules that never change

- **The core is headless.** Core code never uses words for how things look:
  room, floor, elevator, robot, building, coordinates. Its nouns are unit,
  agent, place, location, mail, tray, carrier, record, setting, memory, job,
  streak, event. Supporting terms such as form, action, badge, XP, level,
  provider and schedule are fine.
- **Departments are folders.** Each one lives in `departments/<id>/`. Core
  code never names or imports a specific department. A department never
  imports another department; it reads another's shared records only through
  the core. Adding or deleting a folder needs no change to other code.
- **Themes are clients.** A theme reads state and events and sends my actions
  through the API. Inside a theme, keep the scene, the data client and the
  panels separate, and never call the API from the scene.
- **Mail travels only by carriers,** and the trip is real with a short delay.
  Mail waits in the sender's tray, and is in the destination tray only when
  the carrier arrives.
- **Agents are working or resting,** nothing else. An agent with nothing to do
  goes to a rest place (the lounge or the gym) at once, unless its "Rests when
  idle" setting is off (the chief's is, by default); then it rests at its desk
  and starts new jobs there. Whenever a job is created for an agent away from
  its desk (delivered mail, a schedule, a new input), it is called over the
  announcement system, walks back, and starts only on arrival.
- **Waits use queue delays or alarms,** never a sleeping request.
- **Models are per agent.** Never hardcode a provider or model in the core.
  Claude agents default to my PC first, then the API.
- **The local runner can only use the core's tools.** Never let a job run
  commands or touch files on my PC.
- **Demo mode is a separate sandbox,** always labelled DEMO. It never reads or
  writes live data.
- **Every change emits an event.**
- **Two kinds of access.** The web app sits behind the login. The phone
  bridge, slip upload, runner and MCP endpoint use their own tokens.
- **My personal values are never typed into code.** Budgets, goals and
  targets come from settings.
- **Time is Asia/Bangkok** for anything daily, weekly or monthly. Text may be
  Thai.
- **Cost rule:** everything is free except the Cloudflare paid plan and model
  API calls. Ask me before adding anything else that costs money.
- **Tests use the fake provider** and make no paid calls.
- **Secrets are never committed.**
- **Never reuse code from `life-office-sketch.html`.** It is a visual
  reference only.

## How to work with me

- Plan first for anything bigger than a small fix. Show me schema or API
  changes before you write them.
- When I ask to change a department, touch only that department's folder,
  apart from regenerating the registry and adding its own migration. If the
  change needs any other edit, stop and tell me why.
- Dependencies are approved in the plan. Ask before adding one later.
- Stop at the end of each phase for my check. In the theme phase, stop after
  each step.
- Check an unverified assumption before building on it (the spec lists them),
  and tell me what you found.
- Do not build anything listed under "Undecided".

## Keeping these notes useful

- Keep this file under 200 lines. It loads in every session.
- Each department folder has its own `CLAUDE.md` with that department's job,
  inputs, records, settings, streaks, how to test it, and what is decided or
  undecided. Put
  department detail there, not here. Update it whenever the department
  changes.
- `runner/`, `bridge/` and each theme folder have their own `CLAUDE.md` too.

## Layout

- `core/src/` headless core: `engine.ts` (only writer of carriers, trips,
  agents, mail status), `jobs/`, `providers/`, `mail.ts`, `data.ts` (records,
  memory, files), `settings.ts`, `streaks.ts`, `notify.ts`, `cron.ts`,
  `demo.ts`, `auth.ts`, `buckets.ts` (upload buckets), `services.ts`
  (outside services, GET only), `agent-settings.ts` (settings an agent may
  change, with undo), `engine-do.ts` (the
  engine's single writer and its timers), `local.ts` (model calls parked for
  my PC's runner), `mcp.ts` (the MCP endpoint), `api/` (web and machine
  routes), `contract.ts` (what a unit folder implements, imported as
  `@life/core`).
- `core/migrations/` core schema. `core/test/` tests, harness and the
  test-only `fixtures/departments/sample` unit.
- `hq/` chief of staff. `departments/<id>/` units; `_template` is copied for
  new ones. `health` is a parent only; `fitness` and `nutrition` sit under it.
- `config/places.yaml` rest places; `config/models.yaml` starting model list.
- `scripts/gen-registry.ts` builds `generated/` (registry, migrations).
- `clients/` plain client, admin panel, PWA (in progress). `docs/` spec, plan,
  sketch and admin mockup (design references only).
- `themes/office3d/` the 3D office at `/office/` (`manifest.json`, `data/`,
  `layout/`, `scene/`, `panels/`; its own `CLAUDE.md`).
- Two Workers from one codebase: `wrangler.jsonc` (web, behind Access) and
  `wrangler.machine.jsonc` (machine tokens).

## Commands

- `npm run gen` regenerate the registry after changing a unit folder.
- `npm test` all tests (fake provider, no paid calls).
- `npm run typecheck`.
- `npm run dev` build, migrate locally and run both Workers.
- `npm run migrate:local` / `npm run migrate:remote`.
- `npm run deploy` (needs the Cloudflare account; see README).

## Status

- Phase 1 (core) **approved 10 Oct 2026.** Plan: `docs/PLAN.md` (agreed spec
  changes in its §14 win over the spec).
- Built: core, HQ (routing, brief), `_template`, Education and
  Extracurricular shells, plain client (`/`), admin panel (`/admin/`),
  installable app and push, README.
- Phase 2 (Finance) **built and live; I moved on to phase 3 on 11 Oct 2026.**
  Design and decisions: `docs/PLAN.md` §15 and `departments/finance/CLAUDE.md`.
  Core change: upload buckets (`core/src/buckets.ts`, queue `lo-uploads`). A
  real K PLUS slip was read correctly on 11 Oct. Still open: I label it in the
  21:00 batch (the last part of the done condition); tune the slip prompt if
  real slips misread.
- Phase 3 (Health) **built and live; I moved on to phase 4 on 11 Oct 2026.**
  Design, Lyfta findings and decisions: `docs/PLAN.md` §16 and the
  `fitness`, `nutrition` and `health` `CLAUDE.md` files. Core changes:
  outside services, agent-editable settings with undo, mail urgency as a
  setting, schedule day from a setting. My Lyfta history (47 workouts) was
  imported on 11 Oct. Still open: both weekly reviews run on Monday 12 Oct
  (06:00 and 06:15), once I have chosen the two agents' models.
- Phase 4 (phone bridge for sleep) **approved 13 Oct 2026.** Bridge = HC Webhook app posting hourly to `/ingest/health`
  (`bridge/CLAUDE.md`). Core change: an ingest body without `items` is one
  item. 12 Oct's night arrived on its own, times correct, but without stages.
- Phase 5 (local runner and MCP endpoint) **done 13 Oct 2026.** Design:
  `docs/PLAN.md` §17 and `runner/CLAUDE.md`. Core change: `local_calls` (a
  job's model call parked for the PC, then replayed). Checked: a `can_wait`
  review ran on my PC (11 Oct, Sonnet, $0); Monday's two reviews waited for
  the PC while it was off and ran on the API at their deadlines (12 Oct).
  The runner starts at login (Task Scheduler task "Life Office runner").
- Phase 6 (3D office theme) **started 11 Oct 2026.** Plan: `docs/PLAN.md` §18
  and `themes/office3d/CLAUDE.md`. Built locally against demo mode, not
  deployed (no deploy before Monday 12 Oct's fallback check). Step (a)
  (building, stations, top bar, minimap, camera) built. Then I asked for the
  sketch's look: HQ restyled (perspective camera, 20×14 m HQ, glass curtain
  walls), approved 12 Oct. Office floor rebuilt 12 Oct (themed rooms, the
  supply room as the brain) approved, Education redone and approved. Health
  rebuilt and approved 12 Oct. Step (b) built 12 Oct (big-head chibi agents,
  tall delivery-pod robots, placed from live state, idle motion, name tags).
  Step (c) built 12 Oct (walks and lift rides timed to trips, desk work, rest
  at props, beacon markers, the announcement, roaming robots and helper
  carts), approved 12 Oct. Two agreed spec changes: plan §18. Step (d) built
  13 Oct (click-to-focus card and panel, stepping inside, memory browser, real
  HQ screens, the sketch's fonts, first-person screen view), approved 13 Oct.
  Step (e) built 13 Oct (mail in robot lockers, writing and answering mail,
  activity ticker and log, streak moments, retro sounds), approved 13 Oct.
  A split-level try was reverted on 11 Oct.
  Step (f) built and approved 13 Oct (phase 6 done; polish findings left for
  later): engine trim (arrivals 0.3 s
  early, registry checked once a minute), reduced motion and quality settings,
  the installed app opens `/office/`, phone top bar, calls wait for the robot's
  delivery on screen; core change "Rests when idle" per agent (the chief stays
  at its desk; plan §18). Done check passed locally (live mode matches the plain
  client; a throwaway unit appeared on the Annex and was removed). Deployed
  17 Oct 2026.
- Deployed 11 Oct 2026: `life-office.poom-t07.workers.dev` (Access) and
  `life-office-machine.poom-t07.workers.dev`. Deploy with `npm run deploy`.
  Waits use the Engine Durable Object's alarms (`core/src/engine-do.ts`);
  trip trim deployed 17 Oct. 163 tests pass.
- Gotchas: run `wrangler d1 create` / `queues create` from a scratch folder
  (wrangler offers to rewrite `wrangler.jsonc`); secrets are set by me in my
  own terminal; models go on an agent's **Anthropic API** row, or its
  **Your PC** row once the runner is set up. Mail with several actions is handled only when all
  are answered, so "undo" for an agent's setting change is a reply, not a
  button. Windows: long paths break local R2 state, so keep
  wrangler state under the project's `.wrangler/`.
- Finance mail fixed 17 Oct (it ignored instructions and logged corrections
  as duplicates; see `departments/finance/CLAUDE.md`).
- Later: admin panel needs a visual pass; option to make slips wait for my PC.
- GitHub: `PoomPuwadon/life-office`; push at milestones.
- Undecided, do not build:
  - Whether the fitness coach plans workouts itself, and whether it writes
    them into Lyfta. Read-only until I decide.
  - Everything Education does beyond storing mail, including whether it
    schedules study time.
  - Everything Extracurricular does beyond storing mail.
