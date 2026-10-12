# Phone bridge (phase 4)

Gets each night's sleep from Health Connect on my Android phone to
`POST /ingest/health` on the machine Worker. My band writes to Mi Fitness, which
writes to Health Connect; Health Connect has no server API, so something on the
phone must read it and upload it.

## Decided (11 Oct 2026)

- **No app of our own.** The bridge is **HC Webhook**
  (github.com/mcnaveen/health-connect-webhook, AGPL-3.0, free), side-loaded
  from its GitHub releases. It reads Health Connect on a timer and POSTs one
  JSON object per sync: `timestamp`, `app_version`, and a list per data type.
  We use only `sleep`: sessions with `session_end_time`, `duration_seconds`
  and optional `stages` [{`stage`, `start_time`, `end_time`,
  `duration_seconds`}]. Nothing to build or keep in this folder but this note.
- Mi Fitness writes to Health Connect only from the day access was turned on
  (no backfill). Earlier nights stay as logged by form.
- Authenticates with a bridge token made in the admin panel (Access page),
  sent as the header `Authorization: Bearer <token>`.
- The core passes a body without `items` on whole, as one item
  (`core/src/api/machine.ts`). The fitness coach's `health` input
  (`departments/fitness/handlers/health.ts`, `lib/bridge.ts`) reads the
  `sleep` list; other lists are ignored. Each sync re-sends recent nights:
  an unchanged night counts as a duplicate, a changed one replaces it.
- Checked 13 Oct 2026: HC Webhook posts hourly on its own; 12 Oct's night
  arrived at 13:00 with correct times (HC Webhook sends UTC with `Z`) but
  **no stages**, so the stage fields stay empty. Re-sends count as
  duplicates. If later nights also lack stages, Mi Fitness is writing the
  session only; nothing on our side to change.
- On 11 Oct, a sample night (10 Oct, round numbers, with stages) arrived
  during setup and was deleted by me on 13 Oct.
- Idea for later, not planned: Cronometer meals through the same post (see
  `departments/nutrition/CLAUDE.md`).

## Setting up the phone

1. Mi Fitness → Profile → third-party data → Health Connect: on, allow Sleep.
2. Install HC Webhook (`.apk` from its GitHub releases); allow it to read Sleep.
3. Admin panel → Access → new token, kind **bridge**. Copy it once.
4. In HC Webhook, add a webhook:
   - URL `https://life-office-machine.poom-t07.workers.dev/ingest/health`
   - header `Authorization` = `Bearer <token>`
   - data types: Sleep only (others are ignored, but there is no need to send them)
   - sync every few hours (any interval works; re-sends are harmless).
5. Exempt HC Webhook from battery optimisation so Android lets it run.
6. Check: after a night, the board's "Average sleep" and the brief line show
   it, and the event log has `ingest.received`.

## Undecided

Nothing. If HC Webhook stops working (background limits, abandoned), the
fallback is a small Android app of our own in this folder (needs Android
Studio, to be approved then).

## How to test

`departments/fitness/test/bridge.test.ts` (payload parsing, duplicates,
replacing a night, naps, future days) and `core/test/api.test.ts` (tokens,
a body without `items`). No phone needed.
