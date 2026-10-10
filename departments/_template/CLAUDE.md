# Unit template

Copy this folder to `departments/<id>/`, set `id` in `department.yaml` to the
folder name, and run `npm run gen`. The unit then appears everywhere: routing,
the brief, the admin panel and every client. Nothing outside the folder
changes. Folders whose name starts with `_` are skipped.

Keep this file up to date in the copy: it is that unit's notes.

## Job

What this unit looks after. (Replace this.)

## Files

| File | What it holds |
|---|---|
| `department.yaml` | name, colour, description (used for routing), parent, mail agent, shared record types, input sources, schedule, urgency of each kind of mail |
| `agents/*.md` | one agent per file: front matter (`kind`, `providers`, `needs`, `tools`) and the role prompt |
| `handlers/*.ts` | `jobs`, `inputs` and `triggers` arrays: what the unit does |
| `forms.ts` | quick forms that save a record directly |
| `actions.ts` | what each mail action does when I answer it |
| `settings.ts` | goals, limits and options (entered in the admin panel) |
| `streaks.ts` | streaks and badge milestones |
| `board.ts` | the unit's screen as neutral widgets |
| `tools.ts` | optional: tools only this unit's agents use |
| `schema.sql`, `migrations/` | optional: tables of its own (otherwise use records) |
| `lib/` | optional: helpers its own files share (not scanned by the registry) |
| `test/*.test.ts` | its tests; `npm test` runs them with the fake provider |

## Rules

- Import only types from `@life/core`, plus `zod`. Never import core code or
  another unit.
- Read another unit's data only with `ctx.shared(owner, type)`. It returns
  nothing, not an error, if that unit is gone or does not share the type.
- Never put personal values (budgets, goals, targets) in code. Declare a
  setting and enter the value in the admin panel.
- Make every job safe to repeat: give records and mail a `key`.
- Upload inputs: `inputs: [{bucket: <name>}]` needs an R2 binding
  `BUCKET_<NAME>` in `wrangler.jsonc` and a handler with source
  `bucket:<name>`; it receives a `BucketItem` (the object, already in the
  core's files).
- Mail actions can pre-fill answers: put `defaults` ({field: value}) and
  `choices` ({field: [{id, name}]}) in the action's `args`.
- A plain `Error` thrown from a form's `save` or an action's `apply` is shown
  to me as its message.
- Models are chosen per agent in the admin panel. The agent file only lists the
  provider order.

## Inputs, records, settings, streaks

None in the template.

## Decided / undecided

Nothing yet.

## How to test

Copy the folder, run `npm test` (`npm run gen` checks that every unit folder is
valid). Put the unit's own tests in `test/`; `departments/finance/test/` shows
how to drive jobs, mail and the clock with the core's test harness.
