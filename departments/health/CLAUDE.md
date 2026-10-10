# Health (parent unit)

Spec §12; agreed 11 Oct 2026 (PLAN §16).

## Job

Groups two units, nothing else: `fitness` (the fitness coach) and `nutrition`
(the nutritionist), both with `parent: health`. Health has no agent, so it has
no tray, gets no mail, is not asked for a brief line and is not offered by the
chief's routing. Themes use it to draw the two units together (the Health
floor in the 3D office).

## Files

Only `department.yaml` and this file. No records, settings, streaks or board.

## Decided / undecided

- Decided: a parent only (spec §12).
- Everything about training, sleep, weight and food lives in the two units'
  folders; see their `CLAUDE.md`.

## How to test

`npm run gen` must pass (the registry checks that the units' `parent` exists).
The core's routing and brief tests read the registry, so they cover a unit with
no tray.
