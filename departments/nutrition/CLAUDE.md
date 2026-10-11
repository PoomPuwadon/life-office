# Nutrition (the nutritionist)

Spec §12 "Nutritionist"; designed and agreed 11 Oct 2026 (PLAN §16). Parent:
`health`.

## Job

Know my TDEE and make sure I am bulking hard enough: eating enough to gain at
my chosen rate.

## Agent

`nutritionist` (llm, providers `claude-local, anthropic-api`, no tools). Takes
tray mail. Its model is chosen in the admin panel. Script jobs (heads-up,
brief line) make no model calls.

## Inputs

1. **The `meal` form** (`forms.ts`): calories (I state them), optional name,
   protein (g), time and date.
2. **Mail** (`handlers/mail.ts`): meals with calories stated. A meal without a
   number is never estimated: the reply asks for it. Also setting changes and
   questions; "undo" takes back the latest setting changes.
3. **Weight**: the coach's shared `weight` records, read with
   `ctx.shared('fitness', 'weight')`. Empty, not an error, if Fitness is gone.

## Records (generic records table)

| type | what | key |
|---|---|---|
| `meal` | `kcal`, `name`, `protein_g` (optional, unused for now), `input` (form, mail) | mail `mail:<mail id>:<n>` |
| `tdee_week` | one per reviewed week: `week`, `old`, `estimate`, `tdee`, `used` (estimate, kept), `reason`, `intake_avg`, `days_logged`, `days_on_target`, `target`, `weigh_ins`, `gain_kg_week`, `gain_rate`, `protein_avg` | `tdee:<week>` |
| `setting_change` | settings changed from one mail, for "undo" | `changes:<mail id>` |

## Settings (admin panel; ✎ = I can also ask the nutritionist by mail)

| key | type | notes |
|---|---|---|
| `tdee` ✎ | kcal a day, setup | I enter the start; each weekly review writes the new estimate as a dated value, so its history is each week's TDEE |
| `gain_rate` ✎ | kg a week, setup | I chose 0.5 (11 Oct 2026) |
| `headsup_time` ✎ | time, default 20:00 | |
| `review_day` ✎, `review_time` ✎ | weekday (default mon), time (default 06:15) | |
| `mail.<kind>.urgency` ✎ | low/normal/urgent | from the core, one per mail kind |

**Target** = TDEE + gain rate × 7,700 kcal ÷ 7 (0.5 kg a week = +550 kcal a
day), from the settings in force that day (`lib/food.ts` `targetOf`).

## TDEE (weekly, `lib/tdee.ts`)

estimate = average intake − weight slope (kg a day, least squares over the
last 14 days of weigh-ins) × 7,700. Needs at least 4 fully logged days (a day
under 40% of the target looks half-logged and is left out) and weigh-ins at
least 5 days apart; otherwise TDEE is kept and the review says why. The new
TDEE is halfway between the old one and the estimate (rounded to 10 kcal), so
one noisy week can't swing it far. Each week is computed once: a second run
for the same week (e.g. a changed review day) reuses its `tdee_week` record
and never moves TDEE twice.

## Jobs and schedule

| job | model | patience | when |
|---|---|---|---|
| `headsup` | no | now | daily at `headsup_time`, only when more than 100 kcal short |
| `weekly_review` | yes | can_wait | `review_day` at `review_time`: actual gain against the planned rate, the new TDEE and target, and a recommendation to eat more when under |
| `handle_mail` | yes | now | mail delivered to the tray |
| `brief_line` | no | can_wait | yesterday against its target, and today's target |

## Mail kinds

`headsup` **urgent** (pushes at once; decided 11 Oct 2026); `weekly_review`
normal; `mail_reply` normal; `brief_line` low. Each is also a setting.

## Streaks and badges

- `calories_day` (day): kcal eaten ≥ that day's target. Days with no target
  are skipped; a past day with nothing logged is missed.
- Badges: 7 and 30 days.

## Board

Today against the target, the 7-day average, calories by day for 14 days
(each against its own target), weight trend and gain per week against the
planned rate, TDEE week by week, today's meals.

## Decided / undecided

- Decided 11 Oct 2026: see PLAN §16 (gain rate 0.5 kg a week, urgent
  heads-up, Monday reviews, TDEE as a dated setting).
- Protein is stored when given and averaged in the review; there is no
  protein target yet.
- **Idea, not planned (11 Oct 2026):** meals from Cronometer. Cronometer can
  write nutrition to Health Connect, and the phone bridge (HC Webhook, phase 4)
  could send a `nutrition` list in the same `/ingest/health` post as sleep; this
  unit would declare the `health` input and save each entry as a `meal`. Only
  if I stop liking the form/mail way. Known gaps: HC Webhook sends only
  kcal, macros, sugar, sodium, fiber and a name (no micronutrients); some users
  report Cronometer not writing to Health Connect; deletes in Cronometer would
  not reach us. Do not build until I ask.

## How to test

`npm test` runs `departments/nutrition/test/` with the fake provider. Weight
comes from records added to the `fitness` unit (shared through the core).
