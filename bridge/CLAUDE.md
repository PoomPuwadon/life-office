# Phone bridge (phase 4, not built yet)

Gets each night's sleep from Health Connect on my Android phone to
`POST /ingest/health` on the machine Worker. My band writes to Mi Fitness, which
writes to Health Connect; Health Connect has no server API, so something on the
phone must read it and upload it.

## Decided

- Authenticates with a bridge token made in the admin panel (Access page).
- Sends `{ "items": [...] }`; the core passes each item to the unit that
  declared the `health` input (the fitness coach). Re-sending the same night is
  harmless: duplicates are counted, not stored twice.
- Until the bridge works, sleep is entered with a manual form (phase 3).

## Undecided

Which bridge. The spec's assumption is a small Android app in this folder. At
the start of phase 4 I check that Mi Fitness writes sleep stages to Health
Connect, then propose the simplest bridge before building anything.

## How to test

Phase 4 adds its tests. `POST /ingest/<source>` already works with a bridge
token; see `core/test/api.test.ts`.
