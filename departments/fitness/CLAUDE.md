# Fitness (the fitness coach)

Spec §12 "Fitness coach"; designed and agreed 11 Oct 2026 (PLAN §16). Parent:
`health`.

## Job

Make sure I hit my gym goals, working from the program I already follow in
Lyfta. Read-only towards Lyfta. Keeps my body weight (shared) and sleep.

## Agent

`coach` (llm, providers `claude-local, anthropic-api`, no tools). Takes tray
mail. Its model is chosen in the admin panel. Script jobs (daily check, brief
line) make no model calls.

## Inputs

1. **Lyfta** (`services: lyfta` in `department.yaml`, key `LYFTA_API_KEY`, GET
   only, 50 calls a minute and 4,000 a day, under Lyfta's 60 and 5,000). The
   trigger `lyfta_sync` (`handlers/lyfta.ts`, `lib/lyfta.ts`) runs every minute:
   - First, the whole history, 100 workouts a page, 5 pages a minute, then a
     `lyfta_import` mail ("Imported N workouts").
   - Then every `poll_minutes` (default 15): `/workouts?from&to` for the last
     few UTC days (one call). New workouts are added, edited ones updated.
     Workouts deleted in Lyfta are not removed here.
   - Once a day: the program (`/collections`, then `/collections/{id}?view=full`).
   - Does nothing until the key is set, and never in demo mode.
   - Lyfta's facts (checked 11 Oct 2026): `schedule` is empty (following a
     program makes no dated sessions); times are UTC with no zone; numbers
     arrive as strings; `is_completed`, `body_weight` and
     `exercises/progress` are useless and ignored. All workouts are titled
     "Evening Workout", so each is matched to a program day by its exercises
     (`lib/training.ts` `matchDay`: the day sharing the largest share of its
     exercises, at least a third).
2. **Forms** (`forms.ts`): `weight` (kg, date) and `sleep` (bed, wake, wake
   date, optional stage minutes). One of each per day; a second replaces it.
3. **Mail** (`handlers/mail.ts`): weight, sleep, what to do about this week,
   setting changes, questions. "undo" takes back the latest setting changes.
4. **Phone bridge** (`inputs: [health]`, `handlers/health.ts`,
   `lib/bridge.ts`): HC Webhook's post to `/ingest/health` (see
   `bridge/CLAUDE.md`). Each `sleep` session becomes the night of the Bangkok
   day it ended, stage minutes summed (deep, light, REM, awake; awake includes
   out of bed). Unchanged night = duplicate; a changed one, or a form/mail
   entry for the same night, is replaced. A shorter sleep that doesn't overlap
   the saved night (a nap) is ignored. Future days are skipped.

## Records (generic records table)

| type | what | key |
|---|---|---|
| `workout` | `lyfta_id`, `title`, `volume`, `exercises` [{`id`, `name`, `sets` [{`kg`, `reps`}]}]. `occurred_at` is Lyfta's time. | `lyfta:<id>` |
| `program` | one record: `lyfta_id`, `title`, `days` [{`id`, `title`, `exercises` [{`id`, `name`}]}], `fetched_day`, `note` | `program` |
| `lyfta_import` | one record: `done`, `next_page`, `workouts`, `done_at` | `lyfta-import` |
| `weight` | `kg`, `input` (form, mail). **Shared** (the nutritionist reads it). | one per day |
| `sleep` | `bed_at`, `wake_at`, `minutes` (bed to wake), `deep`, `light`, `rem`, `awake` (null when not given), `input` (form, mail, bridge). Belongs to the day I woke up. | one per day |
| `week_plan` | my answer for a week: `week`, `kind` (tomorrow, settle, skip, other), `sessions`, `day`, `note`, `from` (answer, mail) | `plan:<mail id>` |
| `setting_change` | settings changed from one mail, for "undo": `ids`, `labels`, `reply`, `mail`, `undone` | `changes:<mail id>` |

## Settings (admin panel; ✎ = I can also ask the coach by mail)

| key | type | notes |
|---|---|---|
| `sessions_target` ✎ | number, setup | the weekly streak counts against it |
| `sessions_min` ✎ | number, setup | a second streak |
| `sessions_max` ✎ | number, setup | the review notes a week above it |
| `weight_target` ✎ | kg, setup | |
| `target_lifts` ✎ | table (exercise, kg, reps) | optional; named as in Lyfta |
| `sleep_target_hours` ✎ | number, setup | a shorter night is flagged (I said 7) |
| `check_time` ✎ | time, default 22:00 | the daily check |
| `review_day` ✎, `review_time` ✎ | weekday (default mon), time (default 06:00) | the weekly review |
| `program` ✎ | text | the Lyfta program's name; empty = the one with workouts |
| `poll_minutes` | number, default 15 | |
| `mail.<kind>.urgency` ✎ | low/normal/urgent | from the core, one per mail kind |

## The flexible week (decided 11 Oct 2026)

A session is a day with a workout. Expected = the target, unless I settled for
fewer or skipped that week (latest answer wins). At `check_time`, if I have
not trained today and the days left can no longer fit what is expected (or I
said I'd train today and didn't), the coach mails `missed_session` with one
action, `plan_week`: train tomorrow, settle for N (only numbers above what is
done and still reachable), skip the rest of the week, or something else in my
own words. Only one unanswered question at a time per week. The answer
changes only what is expected that week; streaks always count against the
target and the minimum. Nothing is written to Lyfta.

## Jobs and schedule

| job | model | patience | when |
|---|---|---|---|
| `daily_check` | no | now | daily at `check_time` |
| `weekly_review` | yes | can_wait | `review_day` at `review_time`: the most recent Monday–Sunday week ended by then (a Sunday reviews its own week) |
| `handle_mail` | yes | now | mail delivered to the tray |
| `brief_line` | no | can_wait | the daily brief: last night's sleep (flagged if short) and the week |

The weekly review's numbers are worked out in code (`lib/review.ts`):
sessions against the goals and my answers, each session's program day and
what I left out, best set per exercise (Epley estimated one-rep max, sets up
to 12 reps) against the four weeks before, target lifts over eight weeks,
sleep (average, short nights, bed and wake time spread), weight. The model
writes a short text above them. Stored in memory (`weekly_review`).

## Mail kinds

`missed_session` normal; `weekly_review` normal; `mail_reply` normal;
`lyfta_import` normal; `brief_line` low. Each is also a setting.

## Settings by mail

The model proposes `{key, value}` pairs; `lib/talk.ts` `coerce` checks them
against the setting's type; the core saves them from today
(`ctx.settings.set`), so streaks follow from this week on. The reply lists
every change (old → new) and ends 'Answer "undo" to take these back'. Undo is a
reply, not a button: a button would leave each confirmation flagged as waiting
on me until answered or dismissed.

## Streaks and badges

- `sessions_target` (week): days trained ≥ target. Weeks with no target are
  skipped.
- `sessions_min` (week): days trained ≥ minimum.
- Badges: 4 and 12 weeks on target; 8 and 26 weeks at or above the minimum.
- No "at risk" rule: the brief has no clock for the week, and the coach's own
  line and the 22:00 check cover it.

## Board

Lyfta's state (not connected, importing, last error), sessions this week
against expected, sessions per week for eight weeks against each week's
target, target lifts (or the most trained lifts), weight against the target,
average sleep with bed and wake spread, recent sessions with what was left out.

## Decided / undecided

- Decided 11 Oct 2026: see PLAN §16 (flexible week 2/3/4, streak against the
  target, sleep target 7 h, 22:00 check, Monday reviews, agent-editable
  settings with undo).
- **Undecided, do not build:** whether the coach plans workouts itself, and
  whether it writes them into Lyfta. Read-only until decided. The core's
  `services` only allows GET, so writing would need a core change too.
- Sleep comes from the phone bridge (phase 4, 11 Oct 2026); the form and mail
  still work for nights it misses.

## How to test

`npm test` runs `departments/fitness/test/` with the fake provider and a fake
Lyfta (`setFakeService('fitness', 'lyfta', fn)` from `core/src/services.ts`).
`lib.test.ts` uses data shaped like Lyfta's real answers. Locally with a real
key: put `LYFTA_API_KEY=...` in `.dev.vars` (never committed) and open
`http://localhost:8787/cdn-cgi/handler/scheduled` to run a tick.
