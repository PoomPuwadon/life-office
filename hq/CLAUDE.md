# HQ: the chief of staff

HQ is where everything is sent. It has the same layout as a department folder,
and the core treats the unit id `hq` as HQ. HQ has two trays: mine (`hq:me`)
and the chief of staff's (`hq:chief`).

## Job

- **Routing** (`handlers/route.ts`, job `route`, uses a model, patience now).
  Mail I send to "the office" arrives in the chief's tray by carrier. The
  chief picks the unit or units from their descriptions and forwards one copy
  each, in the same thread. If it can't tell, it mails me an action
  (`choose_unit`) listing the units.
- **Daily brief** (`handlers/brief.ts`, jobs `brief_request` and
  `brief_compile`, no model). The core starts them:
  - `brief_request` runs at brief time minus `brief.request_lead_minutes`.
    The chief mails every unit with an agent a request (meta
    `purpose: brief_request`) in thread `brief:<day>`.
  - Each unit's `brief_line` job replies to the office; the core sends the
    reply.
  - `brief_compile` runs at brief time. Units whose reply has not arrived are
    listed as "no reply". The brief adds any streaks at risk today, goes to me
    with a routine push, and is stored in memory (`daily_brief`).

## Inputs

Mail to the office. No forms, no records.

## Settings

The brief settings are core settings (`brief.time`,
`brief.request_lead_minutes`, `brief.line_lead_minutes`). The admin panel
shows them on HQ's page. HQ has no settings of its own.

The chief's "Rests when idle" is off by default (`rests_when_idle: false` in
`agents/chief.md`): it waits at its desk in its corner office and starts
routing at once. Changeable per agent in the admin panel (Agents).

## Mail it sends

`daily_brief` (normal, routine push), `routing_question` (normal), everything
else normal.

## Streaks

None.

## Decided / undecided

- Decided: routing sends no "forwarded" note back to me; the thread shows where
  the mail went.
- Decided: compiling the brief uses no model.

## How to test

`npm test` runs `core/test/brief.test.ts` and `core/test/routing.test.ts` with
the fake provider. In the plain client, send mail "to the office" and watch it
travel to the chief's tray, then on to a unit.
