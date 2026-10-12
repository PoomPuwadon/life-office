# Life Office: build prompt

Build "Life Office": a personal, single-user app where agents grouped into
departments manage parts of my life. I interact with it as a building I can
look into, but the look must be swappable (a 3D office now, a forest village
later), so the core must know nothing about how it is drawn.

It is my own version of AgentSystemLabs/agent-office: much smaller, but fully
functional. Use that project as inspiration only.

I will modify and refine each department as I go. Treat the department
sections (11 to 13) as starting points, and keep every department easy to
change inside its own folder.

Cost rule: everything must be free except the Cloudflare paid plan (about $5 a
month) and model API calls. Tell me before using anything else that costs
money, including a custom domain.

Plan first. Show me the database schema, the API shapes, the folder layout and
the list of dependencies before writing code, and ask me about anything
unclear. Build in the phases at the end, and stop for my check at the end of
each one.

## Files I am giving you

- This prompt.
- `life-office-sketch.html`: a tappable 3D sketch with sample data. It is the
  visual reference for the 3D office only. Rebuild it: do not wire the backend
  into this file or reuse its code, where rooms are hardcoded and Finance is a
  special case. Where the sketch and this prompt differ, this prompt wins. The
  sketch's sample tasks and sample text are not requirements.
- `CLAUDE.md`: the rules that must hold in every future session.
- Reference images, if I attach them: an isometric management-sim office (the
  overall look I want) and a mission-control room (the style for HQ, not its
  exact contents).

## Project memory

- Put `CLAUDE.md` at the project root. Fill in its layout, commands and status
  sections as the project takes shape, update the status at the end of each
  phase, and keep it under 200 lines.
- Save this prompt as `docs/SPEC.md`. Refer to it from `CLAUDE.md` by path,
  not as an import, so it is not loaded in every session.
- Give every department folder, including `_template`, its own `CLAUDE.md`:
  the unit's job, inputs, records, settings, streaks, what is decided and
  undecided, and how to test it. Do the same for `runner/`, `bridge/` and
  each theme folder. Update the file whenever that part changes.
- If `CLAUDE.md` and the spec ever disagree, stop and ask me.

## Verify before you rely on it

Nobody has tested the assumptions below. At the start of the phase that
depends on one, check it, tell me what you found, and propose an alternative
inside the cost rule if it fails. Do not build on an unverified one.

- **Login and machine clients.** Cloudflare Access protects the web app. The
  phone bridge, the slip upload, the runner and the MCP endpoint use their own
  tokens and must not sit behind the Access login. This may need path rules, a
  separate Worker, or a custom domain. An expired Access session may also
  break the installed app and its push notifications.
- **Local Claude.** Claude Code in non-interactive mode currently draws on my
  subscription limits. This has changed before and may change again.
- **Sleep.** Mi Fitness is expected to write sleep, including stages, into
  Health Connect on my phone.
- **Lyfta.** The limits and endpoints in section 12 come from its API page
  and are untested. It is expected to show my planned sessions and whether
  each was completed. A daily snapshot may be needed to tell.
- **Slip events.** R2 object-created events to a Queue may not run in local
  dev. Give the slip handler a direct entry point for tests.
- **Timed waits.** Queue delays are whole seconds and delivery is at least
  once. Durable Object alarms are an option if queues are not enough.
- **Model capabilities.** There is no registry of which models support images
  or tools. Keep a small hand-written table.

## 1. The core is headless

The core is a database and an API. It never mentions rooms, floors, elevators,
robots, buildings or coordinates. Its nouns are:

- **Unit**: a department. id, name, colour, description of what it handles,
  optional parent unit.
- **Agent**: belongs to a unit or to HQ. Has a state, `working` or `resting`,
  a location, and an attention flag (`none`, `needs_you`, `error`; error wins).
- **Place**: a logical location, not a position. Kinds: `unit_home`, `hq`,
  `rest`, `archive`.
- **Location**: either a place, or a trip (from, to, start time, arrival
  time). Agents and carriers both have one.
- **Mail**: the only thing that moves between me and the units. Fields: from,
  to, kind (message, request, report, action_request), subject, body,
  attachments, actions (each with an input schema), urgency (low, normal,
  urgent), thread, status (`waiting`, `in_transit`, `delivered`, `handled`).
- **Tray**: an inbox tray with two piles, incoming and outgoing. Every unit
  that has an agent has one. HQ has two: mine and the chief of staff's.
- **Carrier**: carries mail between trays. Has a state (`idle`, `collecting`,
  `carrying`) and a location. In the 3D office carriers are robots.
- **Record**: a fact a unit keeps (a transaction, a workout, a meal).
- **Setting**: a goal, limit or option, each with an effective date. Some
  belong to a unit, some are global.
- **Memory**: shared knowledge and history that every agent can read.
- **Job**: one piece of agent work, with a patience of `now` or `can_wait`.
- **Streak**: a run of consecutive periods in which I met one of my own goals.
- **Event**: an append-only log entry for every change.

Supporting terms such as form, action, badge, XP, level, provider and schedule
are fine. The rule is about never using words for how things look.

A theme is a separate client. It reads state and events, and sends what I do
(mail, mail actions, forms, settings, corrections) through the API. It decides
how everything is drawn.

## 2. Mail, carriers and trays (core feature)

Carriers are the only way mail travels. I reach the units through them and the
units reach me through them.

- **From a unit to me:** the unit puts mail in its tray's outgoing pile. A
  carrier is alerted, travels to that unit, picks the mail up, carries it to
  HQ and delivers it to my tray.
- **From me to a unit:** I hand mail to a carrier at HQ, which means it goes
  in my tray's outgoing pile. A carrier takes it to that unit's tray.
- **To "the office":** when I do not know which unit, mail goes to the chief
  of staff's tray.
- **Between the chief of staff and units, and between the chief and me:**
  also by carrier. A trip inside HQ is one short leg.
- **System notices are not mail.** The spend cap and the problem list are
  shown directly in every client and pushed at once. They never wait for a
  carrier.
- **The trip is real, with a short real delay.** Mail has status `waiting`
  until picked up, `in_transit` on the way, and `delivered` only when the
  carrier arrives. Travel times are settings (defaults of a few seconds up to
  about 20). Each trip event carries its start time and scheduled arrival
  time, and the scheduled time is what every client shows. Use queue delays
  or alarms for the wait, never a sleeping request.
- **One trip:** a carrier takes everything waiting in one tray for one
  destination tray. Collecting is two timed legs: to the tray, then to the
  destination. After delivering it returns to HQ, also timed, unless another
  pickup is waiting. Idle carriers wait at HQ.
- **Order:** urgent mail first, then oldest first. If every carrier is busy,
  mail waits. The number of carriers is a setting. Mail that waits longer
  than a set limit goes on the problem list.
- **Arrival is what counts.** Mail to me can notify me only once it is
  delivered to my tray. Mail to a unit can start work only once it is
  delivered to that unit's tray.
- Emit `carrier.alerted`, `mail.picked_up`, `mail.delivered` and
  `mail.handled`.
- **Handled:** mail to a unit is handled when the job it started finishes.
  Mail to me is handled when I have answered its actions or dismissed it.
- **Forms are not mail.** A unit can define quick forms. A form saves a
  record directly, with no carrier and no model call. Clients render a form
  from its schema.

## 3. Breaks: working or resting (core feature)

Every agent is always in one of two states: `working` or `resting`. There is
no third state. While walking, an agent keeps the state it is walking towards
and its location is a trip.

- **Rest places are data.** `places.yaml` lists them, each with an id, a label
  and kind `rest`. There are two: `lounge` and `gym`. Another can be added
  with one line and no code change.
- **Going on break:** as soon as an agent has nothing to do, it picks a rest
  place and goes there. Vary the choice so agents do not all pick the same
  one. Emit `agent.moved`. (Changed 13 Oct 2026, plan §18:) an agent whose
  "Rests when idle" setting is off rests at its desk instead, and a job
  created for it there starts at once, with no announcement. The default
  comes from its agent file (`rests_when_idle`, true unless set false; the
  chief's is false); the admin panel changes it per agent.
- **The announcement:** whenever a job is created for a resting agent, the
  core alerts it over the announcement system in the rest place it is in.
  That covers mail delivered to its unit's incoming pile, a scheduled job
  coming due, and an input such as a new slip. Emit `agent.called` (naming
  the agent and the place), then `agent.moved` back to its unit home, then
  `job.started`. An agent called while still walking to a rest place turns
  back from where it is.
- **The walk is real, with a short real delay.** Work starts only when the
  agent has arrived. The walk time is a setting.
- Outgoing mail in a unit's own tray alerts a carrier, never the agent.
- The chief of staff's home is HQ. It takes breaks like everyone else.
- `GET /state` gives every agent's state and location, so any client can show
  who is on break and where.

## 4. Jobs and live activity

- **A job is any work an agent does:** reading a slip, answering mail,
  compiling the evening batch, writing a brief line, running a review. A job
  belongs to one agent. An agent does one job at a time, in order, and must
  be at its unit home before a job starts.
- **Not every job uses a model.** Each job type says whether it does. Jobs
  that only gather and format (the evening batch, the missed-session
  question, the calorie heads-up, a shell's replies) use no model and cost
  nothing, but the agent is still called, walks and does them.
- **Triggers are not jobs** and never call an agent by themselves: forms,
  polling Lyfta, duplicate checks, timers. A trigger that finds work creates
  a job.
- **Several agents in one unit:** `department.yaml` says which one takes tray
  mail.
- **Patience.** `now`: reading slips, parsing mail from me, routing, replies
  to me, and anything else I am waiting on. `can_wait`: weekly reviews, month
  close, and each unit's line for the daily brief.
- **Deadlines.** A `can_wait` job waits for an offline preferred provider
  until its deadline, then falls through to the next provider. The default
  deadline is 12 hours. A brief line's deadline is a set lead time before
  the brief time (default 30 minutes), so it can still fall through and
  travel in time.
- Until the local runner exists (phase 5) the local path is switched off, so
  `can_wait` jobs go straight to the API.
- **Safe to repeat.** Jobs and queue messages can be delivered twice. Running
  one again must not create a second record or a second mail.
- Emit `job.started`, `job.step` (with the tool used and a short label),
  `job.finished` and `job.failed`.
- `GET /agents/:id` returns the current task, its steps so far, tools used,
  progress and recent history. `GET /activity` is the full step-by-step log.
- Set an agent's attention flag to `needs_you` while its unit has action mail
  waiting on me, and to `error` after a failed job until the next success.

## 5. Streaks, levels and badges

These reward my own consistency, not the agents'.

- A unit declares its streaks in `streaks.ts`: a name, a period (day, week or
  month), a rule that says whether a period was kept, and optionally a rule
  that says whether the current period is at risk. Examples: weeks I hit my
  sessions target, days I hit my calorie target, months under budget, days
  with every slip labelled.
- **Streaks are worked out from records, never stored as counters.** When a
  record arrives late or is edited, the streak is recalculated.
- Periods use Asia/Bangkok time. Weeks start on Monday. A period with no goal
  set is skipped: it neither keeps nor breaks the streak.
- Keep the current run and the best run. Each kept period earns XP for that
  unit. XP gives a level per unit and an overall level. Badges are earned at
  milestones a unit declares.
- Emit `streak.extended`, `streak.broken`, `badge.earned` and `level.up`.
- A broken streak resets the current run only. Best run, XP and badges stay.
- When a recalculation changes a past period, correct the current and best
  runs and emit `streak.recalculated`. XP and badges already awarded are
  never taken back.
- The daily brief names any streak that is at risk today.
- Shell units declare none.

## 6. Demo mode

A sandbox for building and testing clients without paid model calls.

- It has the same API shapes under `/demo`, with its own simulated state and
  events. It never reads or writes live data, streaks, XP or badges.
- A scripted scenario drives it: mail arriving, trips, breaks, jobs with
  steps, a failure, a streak event. What I do in demo mode gets a canned
  response.
- A client is in live mode or demo mode, never both at once, and must label
  demo mode DEMO so it is never mistaken for real activity.
- Every event carries `source: live` or `source: demo`.

## 7. Departments are folders

Each unit lives in `departments/<id>/`:

- `department.yaml`: name, colour, description, parent, schedule, which agent
  takes tray mail, which record types it shares, and the urgency of each kind
  of mail it sends.
- `agents/*.md`: role prompt, with a header for kind, provider list and tools.
- `handlers/*.ts`: turn an input into records, jobs and mail.
- `forms.ts`, `actions.ts`, `settings.ts`: its forms, what each mail action
  does, and its settings.
- `streaks.ts`: its streaks and badge milestones.
- `board.ts`: its screen, as neutral widgets (number, progress, bars, line
  chart, list) or a custom panel of its own (a mounted page).
- optional `tools.ts` and `schema.sql`.

Rules:

- Include `departments/_template/`. A build step generates the registry from
  the folder list.
- Core code must never import or name a specific department, and a department
  must never import another one.
- **Sharing records:** a unit can mark a record type as shared. Another
  unit's agents, handlers and triggers read it through the core's query
  function, never by import. If the owner is deleted, readers get nothing
  back, not an error.
- **HQ uses the same layout.** The chief of staff lives in `hq/`, with the
  same files as a department.
- Use one generic records table (type plus JSON) by default. A unit that needs
  its own tables ships `schema.sql`, which the normal migrate command picks
  up.
- Adding or deleting a folder must need no change to any other code.

## 8. Agents and providers

- An agent is `kind: llm` or `kind: script`.
- **I choose the model.** Each LLM agent has an ordered provider list in its
  file, and I can override it from the setup page without a redeploy. The
  default for Claude agents is `claude-local, anthropic-api`: my PC when it
  is on, the API when it is off. The first available provider is used.
- Route API providers through one adapter (use the Vercel AI SDK) so
  Anthropic, OpenAI, Google and OpenRouter are interchangeable. Keys are
  Worker secrets.
- Fail at build time if an agent that needs images or tools is given a model
  that the capability table says lacks them.
- **Local runner** (`runner/`, a small Node program on my PC): connects out to
  the core, sends a heartbeat every 30 seconds, takes jobs, and runs them
  through Claude Code in non-interactive mode under my logged-in subscription,
  not an API key. `claude-local` is available while the heartbeat is alive
  and the runner has not reported that my limit is reached. A job the runner
  does not finish in time (a setting) goes back to the queue for the next
  provider. The runner reads Claude Code's streaming output and reports each
  tool use as a `job.step`.
- **Lock the runner down.** Turn off Claude Code's built-in tools there. The
  only tools a job may use are the core's own, so a job can never run
  commands or touch files on my PC. Attachments such as slip images reach it
  through a short-lived link from the core.
- Expose the tool registry as an authenticated MCP endpoint so the local path
  and the API path call the same tool functions.
- Whether the local path is used at all is one config switch.
- **Spend cap:** a daily limit on paid model calls, in US dollars, as a
  setting. Estimate spend from the token counts each provider returns. It
  resets at midnight Bangkok time. When it is reached, all paid calls stop
  and I get a system notice. Jobs then wait for the local runner or the next
  day, whatever their deadline, and do not go to the problem list for that
  reason. I can raise the cap.
- Retry with backoff, fall through the provider list, then put the job on the
  problem list.

Shared tools: add_record, query_records, update_record, send_mail,
read_memory, write_memory, get_setting, schedule.

## 9. API

A starting list. Extend it in the plan.

`GET /state`, `GET /events?since=<cursor>` (polling), `POST /mail`,
`POST /mail/:id/actions`, `POST /forms/:unit/:form`, `GET /units/:id/board`,
`GET|PUT /units/:id/settings`, `PATCH|DELETE /records/:id`,
`GET /brief/today`, `GET /agents/:id`, `GET /activity`, `GET /streaks`,
`GET /memory` (browse and search what is stored), `POST /ingest/:source`,
plus runner endpoints and the `/demo` copies.

It must also cover: reading mail, trays and threads; listing records and
forms; global settings (carriers, travel and walk times, quiet hours, spend
cap); the problem list; push subscription; attachment upload.

## 10. HQ and the chief of staff

HQ is where everything is sent.

- **My tray** holds all mail to me.
- **Routing:** mail addressed to the office arrives in the chief of staff's
  tray. The chief decides which unit or units it belongs to, using the unit
  descriptions, and sends it on by carrier. Mail for several units is sent
  as one copy each, linked by thread.
- **Daily brief:** the chief sends a request mail to every unit that has an
  agent, each replies with its line, and the chief compiles the brief and
  sends it to me. The brief time is a setting. Requests go out early enough
  to allow for trips, walks and waiting. A unit that has not replied by the
  brief time is listed as "no reply".
- **HQ's screens** show the mail waiting on me, each unit's board, and
  today's brief.

## 11. Finance (full)

- **Scope:** outgoing spending only. Every slip counts as spending.
- **Inputs:**
  1. K PLUS slip images. An Android folder-sync app uploads the slip folder to
     an R2 bucket with a bucket-scoped token. Object-created event, then a
     Queue, then a job that reads the image with a vision model and extracts
     amount, recipient (often Thai), date and time, reference number and
     memo. Use the date on the slip, not the upload date. Thai slips may show
     Buddhist-era years, so convert them. Dedupe by file hash and by reference
     number.
  2. A spending form: amount, category, note, date.
  3. Mail: free text or a receipt photo, parsed into transactions.
- **Logging:** save at once as uncategorised with a suggested name and
  category. It counts toward the totals straight away. Flag `needs_review`
  when the amount is unclear.
- **Daily batch:** one mail each evening (default 21:00) listing every
  transaction that is still unlabelled, including any left from earlier days,
  with an action to name and categorise each one and to correct a flagged
  amount. Remember each recipient's name and category so repeats arrive
  pre-filled. I still confirm each one.
- **Budget:** set per month: a limit for each category and an overall total.
  The total defaults to the sum of the category limits unless I set it. Warn
  at 80% and 100% of a category or the total, and when the pace would
  overshoot. A month with no limits entered gets no warnings and tells me so.
- **Month close:** write a summary to memory with that month's own limits and
  actuals.
- **Board:** spent against limit per category, total, by day and week, month
  against month, top recipients.
- If folder sync proves unreliable, the fallback is an automation app on the
  phone (Tasker or MacroDroid) that uploads each new slip.

## 12. Health

Health is a parent unit that only groups two sub-units. It has no agent, no
tray and no records.

### Fitness coach (full)

- **Role:** make sure I hit my gym goals, working from the plans I already
  have in Lyfta.
- **Undecided, do not build yet:** whether the coach plans workouts itself
  and whether it writes them into Lyfta. Keep it read-only for now, and keep
  the folder open so this can be added later.
- **Workouts:** from Lyfta's API. Key as a secret, polled on a schedule within
  its limits (60 requests a minute, 5,000 a day). Import my history on first
  run. Read workouts, exercise progress, programs, templates and schedule.
  Lyfta also has a read-only MCP server meant for chat apps. Use the API.
- **Weight:** from a daily form, or mail to the coach. The coach owns weight
  records and shares them.
- **Sleep:** nightly bed time, wake time, duration and stages, posted to
  `/ingest/health` by a phone bridge (phase 4). My band writes to Mi Fitness,
  which writes to Health Connect. Health Connect has no server API, so
  something on the phone must read it and upload it. Propose the simplest
  bridge before building one. My assumption is a small Android app in
  `bridge/`. Provide a manual form until then. The coach owns sleep records.
- **Goals (settings):** sessions per week, target lifts, bodyweight target.
- **Daily:** check that the planned session happened. If not, mail me asking
  what to do, with choices (move to tomorrow, skip, swap days) and room to
  answer in my own words. My answer is recorded and changes what the coach
  expects that week. It writes nothing to Lyfta.
- **Sleep is reported, never acted on.** Each morning the coach's brief line
  gives last night's sleep and flags a bad night (the threshold is a
  setting). Any change to training is up to me.
- **Weekly review (`can_wait`):** attendance, progress per lift and a sleep
  summary.
- **Board:** sessions done against planned, main lift progress, weight trend,
  average sleep.

### Nutritionist (full)

- **Role:** know my TDEE and make sure I am bulking hard enough.
- **Meals:** a form (calories, optional name, time) or mail with the calories
  stated. I enter the calories myself. Calories only for now; leave room for
  protein.
- **Weight:** read from the coach's shared weight records.
- **TDEE:** starts from a setting and is recalculated weekly from logged
  intake and weight trend. Keep each week's estimate.
- **Gain rate (setting):** one number I enter at setup. I have said 1 to 2 kg
  a week, so ask me for the exact figure.
- **Target:** TDEE plus the surplus implied by the gain rate.
- **Daily:** an evening heads-up when the day is ending short.
- **Weekly review (`can_wait`):** actual gain against target rate, and a
  recommendation to raise the target when I am under.
- **Board:** today against target, 7-day average, weight trend against target
  rate.

## 13. Education and Extracurricular (shells)

Create both from the template. Each has one `script` agent, which makes no
model calls. It receives mail, stores it with its attachments, and replies to
the brief that it has nothing to report. It takes breaks like everyone else. It does no planning, and its board
says it is not set up yet. Both must appear in routing, the brief and every
client. Notes for later, not to build now:

- Education's job will be to know the curriculum of every course I need to
  take and plan what I must do to get an A. It will mount an existing web app
  (my grades and withdrawal planner) as its custom panel, and take scores and
  deadlines by mail. Whether it schedules study time is undecided. It must
  stay open enough that all of this can be added later without touching
  anything outside its folder.
- Extracurricular's job will be to plan the projects and activities that
  strengthen my resume. It will keep a master resume, do what I tell it, and
  search the web only when I ask.

## 14. Notifications

Web Push to my Android phone, from the installed web app.

- **Urgent** mail pushes as soon as it is delivered to my tray. System
  notices push at once.
- **Normal** mail does not push on its own. There are at most two routine
  pushes a day, each listing what is waiting for me: one when the morning
  brief arrives and one when the evening batch arrives.
- **Low** never pushes.
- Each unit sets the urgency of each kind of mail it sends, in its folder.
  Urgent by default: a budget limit reached. Everything else is normal by
  default.
- Quiet hours are a setting, including whether urgent mail may break them.

## 15. Stack and rules for everything

- TypeScript on Cloudflare Workers, D1, R2, Queues and Cron Triggers. Use
  Durable Objects only if timed waits need them.
- The web clients are served from Cloudflare too, as an installable web app
  with a manifest and a service worker. Push keys are secrets.
- Cloudflare Access protects the web app (single user). Machine endpoints use
  their own tokens. See "Verify before you rely on it".
- All daily, weekly and monthly logic uses Asia/Bangkok. Text may be Thai.
- Every record can be edited or deleted, and each change is an event.
- **Memory is where all knowledge and history is kept.** Store, and make
  browsable: every month close, every weekly review, every daily brief, and
  all handled mail.
- Agents load only the memory relevant to the job, never all of it.
- **The problem list:** failed jobs, mail that waited too long, and anything
  else stuck. It is visible in every client.
- Tests use a fake provider and make no paid calls. I will supply sample
  slips.
- A README covering local dev, migrations, secrets, deploy and backup export,
  plus how to set up slip sync on my phone.
- A setup page in the plain client for everything I must enter myself:
  spending categories, each month's limits, gym goals, starting TDEE, gain
  rate, and each agent's provider list. None of my personal values are typed
  into code.
- Show me the expected monthly cost with the plan, checked against the cost
  rule at the top.

## 16. Rules for every theme

- **Status at a glance:** a coloured marker under each agent, readable before
  any text: working, resting, needs me, error.
- **Stations show the job without text:** each unit's props come from a props
  list in the theme manifest, not from code written for that unit.
- **The theme manifest** lives in the theme's folder. It maps unit ids and
  place ids to positions and visuals. For any unit or place it does not
  know, it gives a default look and an overflow spot to put it in.
- **Every visible action has a reason:** characters move and react only in
  response to events. Agents never stand frozen: working, finishing, failing
  and resting each have their own behaviour.
- **Trips match the core:** an agent's walk or a carrier's trip is drawn to
  last exactly as long as its event says.
- **Breaks are visible:** resting agents are shown at their rest place doing
  something that fits it. On `agent.called`, show the announcement in that
  place, then the agent walking back to its station before it starts work.
- **Carriers are visible:** show a carrier collecting from a tray and making
  the trip. I write mail by handing it to a carrier.
- **Each unit's agents look distinct,** so I can tell departments apart by
  appearance.
- **Click a place to step inside** and see its interior, its tray and its
  screen.
- **Click an agent:** the camera glides to it and a side panel shows its
  current task, steps, tools and progress from `GET /agents/:id`.
- **Observer camera:** pan, zoom, click-to-focus and a home-view button. The
  view adjusts itself to fit the screen shape, and a button lets me adjust
  the angle and zoom by hand. My manual choice stays until I press home view.
- **No clutter:** one button shows or hides name tags.
- **Activity log:** a panel listing every step.
- **Streaks and levels:** show my current streaks, levels and badges, and
  mark the moment one is extended, broken or earned.
- **Sound effects:** short sounds for mail arriving, the announcement call, a
  job finishing, an error, and a streak, badge or level event. Generate them
  in code so there are no audio files to license. On by default once I have
  interacted with the page, with a mute button and a volume setting.
- **Reduce motion:** respect the system setting.
- **Three separate parts in the code:** the scene, the data client and the
  panels. The scene never calls the API directly.

## 17. The 3D office (the first theme)

This layout is decided. Build it as a theme manifest plus scene code, not as
core data.

- **Three floors joined by one glass elevator.** No reception. From the top:
  HQ, the office floor, the Health floor.
- **HQ, top floor:** where everything is sent, styled like a mission-control
  room. It has my console with my tray, the screens described in section 10,
  and the chief of staff's glass office. No bedroom. The exact furniture is
  up to you.
- **Office floor, a 2×2 grid:** Finance top left, the supply room top right,
  Education bottom left, Extracurricular bottom right.
- **Supply room:** where all knowledge and history is stored. It is the
  `archive` place. Stepping inside lets me browse memory.
- **Health floor:** a very large gym across the whole bottom half with the
  fitness coach's office inside it, a separate nutritionist's office that is
  not in the gym, and a big lounge with a café area inside it. There is no
  clinic room. Keep the clean, light finish the sketch gives this floor.
- **Rest places:** the lounge (café included) and the gym.
- **A unit the theme does not know** gets a default room on an extra floor.
- **Robots** are the carriers. They are alerted when a unit puts mail in its
  tray, come into the department, pick it up, ride the elevator and deliver
  it to HQ. Agents walking to and from breaks use the elevator too.
- **Look:** an isometric management-sim office with a thin dark heads-up bar
  of stat cards, a minimap and an agent status panel. Rooms are packed
  together and large on screen, one department fills the screen at a time,
  and the floor can be panned and zoomed. Build every shape in code, with no
  image files.

## 18. A later theme, not to build now

A cosy enchanted forest village: lanterns, pixel art, one central headquarters
with buildings around it, and tiny people. Nothing in the core may make this
harder.

## 19. Phases

1. **Core:** schema, API, mail with carriers and trays, events, the working
   and resting cycle with rest places and the announcement, jobs, the
   provider adapter with the API path, the spend cap, the problem list,
   login and machine tokens, registry, the template, the two shells, HQ
   routing and the brief, memory with browsing, streaks, notifications, demo
   mode, the setup page, and a plain client (one unstyled
   page of lists, forms and buttons that uses only the API). Done when I can
   do everything from the plain client, I can watch mail make its real trip
   and an agent go on break, get called and walk back before starting, and a
   throwaway third unit added as a folder appears everywhere with no other
   change.
2. **Finance.** Done when a sample slip uploaded to the bucket becomes a
   transaction, shows in the evening batch, and moves the budget.
3. **Health:** fitness coach with Lyfta, nutritionist, shared weight. Done
   when my Lyfta history is imported and both weekly reviews run.
4. **Phone bridge** for sleep. Done when a night's sleep arrives on its own.
5. **Local runner** and the MCP endpoint. Done when a `can_wait` job runs on
   my PC, and the same job falls back to the API when the PC is off.
6. **3D office theme,** rebuilt as a client of the API with the sketch as its
   visual reference, in small steps with my check after each: (a) the
   building, stations, heads-up bar, minimap and camera (auto-fit and manual
   adjust), (b) characters with idle motion, (c) work behaviours, status
   markers, and breaks in the lounge and gym with the announcement, all
   driven by events, (d) stepping inside rooms, click-to-focus with the side
   panel, and browsing memory in the supply room, (e) robots carrying mail,
   writing mail by handing it to a robot, the activity log, streaks and
   sound, (f) polish.
   Develop against demo mode. Done when, in live mode, it and the plain
   client show the same state, and a new unit folder appears in it without
   theme changes.
