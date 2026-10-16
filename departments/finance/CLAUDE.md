# Finance

Outgoing spending only: every slip counts as spending. Spec §11; the design
was agreed at the start of phase 2 (10 Oct 2026).

## Job

Log every payment as soon as it is known, have me name and categorise each one
in an evening batch, keep each month against its own limits, and close each
month into memory.

## Agent

`bookkeeper` (llm, providers `claude-local, anthropic-api`, needs `images`, no
tools). It takes tray mail. Its model is chosen in the admin panel; until then
its model jobs wait with a notice. Script jobs (batch, warnings, month close,
brief line) make no model calls.

## Inputs

1. **Slips.** `inputs: [{bucket: slips}]`, bound as `BUCKET_SLIPS`
   (`life-office-slips`). The phone's folder sync uploads K PLUS slips there;
   the core copies each new object into its files and calls the
   `bucket:slips` handler (`handlers/slips.ts`), which creates a `read_slip`
   job keyed by the file's SHA-256 (the same image is never read twice).
2. **The `spend` form** (`forms.ts`): amount, category, note, date. Saved
   already labelled.
3. **Mail** (`handlers/mail.ts`, `handle_mail`): free text, receipt photos or
   instructions. The model sees today's date, the earlier mail in the thread
   and the payments of the last 45 days (plus any the thread is about: an
   evening batch's lines, or ones logged from it) as `p1`, `p2`, … It answers
   with new payments, changes to logged ones (remove, amount, day, name,
   category; a new day keeps the time of day, via `occurred_at` in the update)
   and a short reply; the reply lists what was logged and what changed. A date
   with no year takes the latest year not in the future; a date that can't be
   read is flagged, and no date at all means the mail's day.

## Records (generic records table, no schema.sql)

| type | what | key |
|---|---|---|
| `txn` | `amount` (THB), `recipient_raw` (as printed, Thai kept), `name`, `category`, `suggested_name`, `suggested_category`, `labelled`, `labelled_at`, `needs_review`, `review_reason`, `ref`, `memo`, `note`, `input` (slip, form, mail), `file`, `sha256`, `mail`. `occurred_at` is the slip's own date and time. | `ref:<ref>`, else `sha:<sha256>`; mail `mail:<mail id>:<n>` |
| `payee` | `recipient_key` (`lib/parse.ts` `recipientKey`: no titles, no account numbers), `recipient_raw`, `name`, `category`, `count`, `last_used` | `payee:<recipient_key>` |
| `budget_alert` | `month`, `scope` (a category or `total`), `level` (`80`, `100`, `pace`), `mailed`, `stale`, `superseded`, `round` | `alert:<month>:<scope>:<level>` |

Reading a slip (`lib/reading.ts` `toTxn`): the model copies text as printed;
code parses the amount and the date (`lib/parse.ts`). Buddhist-era years (2569,
or 69) lose 543; a two-digit year takes whichever reading is nearest the upload
time. `needs_review` is set when the amount is unclear, missing or disagrees
with its printed text, or when there is no date (the upload time is used). A
second slip with a known reference number is not logged again. A file that is
not a slip (e.g. a QR code for receiving money) is never logged: it gets a
`slip_unreadable` mail with the file attached and the model's few words on what
it shows (`what_it_is`), so I can tell at a glance whether to ignore it.

First real slip, 11 Oct 2026: Haiku 5.5 read amount, Thai recipient, date and
reference correctly, about $0.0003 a slip; a payment QR code in the same
folder was flagged as not a slip.

## Settings (admin panel; no personal values in code)

| key | type | notes |
|---|---|---|
| `categories` | list | setup item. Forms and answers refuse other categories. |
| `limits` | table (category, limit ฿), month by month | setup item. Never carries over. |
| `total_limit` | money, month by month | optional; else the sum of the category limits |
| `batch_time` | time | default 21:00 (system default) |

## Jobs and schedule

| job | model | patience | when |
|---|---|---|---|
| `read_slip` | yes | now | a new slip |
| `handle_mail` | yes | now | mail delivered to Finance's tray |
| `evening_batch` | no | now | daily at `batch_time` |
| `send_alert` | no | now | a budget threshold was crossed |
| `month_close` | no | can_wait | the 1st at 00:30; also closes any earlier month not closed yet (two years back) |
| `brief_line` | no | can_wait | the daily brief request |

## Budget rules

- Spending counts toward the total at once. Category limits count only
  confirmed categories; unlabelled spending shows as Uncategorised.
- Warnings, current month only: 80%, 100% (`budget_reached`, urgent), and pace
  (spent ÷ days so far × days in month over the limit) from day 8 and only
  before 80%. Each goes once per month and scope; a jump straight past 100%
  skips the 80% one. A warning that is no longer true when its job runs is not
  sent and can fire again later (`stale`, `round`).
- A month with no limits gets no warnings; the board, the batch and the brief
  line say so.

## Mail kinds (department.yaml)

`evening_batch` normal + routine push; `budget_warning` normal;
`budget_reached` urgent; `slip_unreadable`, `mail_reply` normal; `brief_line`
low.

Batch actions: `label` {name, category} and `label_review` {amount, name,
category} for flagged ones. Args carry `txn`, `defaults` (pre-filled from the
remembered recipient, else the suggestion) and `choices.category`. Every batch
mail stays until each line is answered or the mail is dismissed (decided 10 Oct
2026); answering a line already labelled elsewhere just labels it again.

## Streaks and badges

- `all_labelled` (day): every transaction that day is labelled. Days with no
  spending are skipped.
- `under_budget` (month): total at or under the limit. Months with no limits
  are skipped; the current month is decided when it ends.
- Badges: 7 and 30 days labelled; 3 and 12 months under budget.

## Board

Spent this month against the limit, by category (with limits), by day, by
week, month against month (six months, each against its own limit), top
recipients, and how many are left to label or check. A note when the month has
no limits.

## Decided / undecided

Decided 10 Oct 2026: queue `lo-uploads`; slips are copied into the files bucket
(safe if the phone deletes them); pace warnings from day 8; THB only; warnings
for the current month only (late slips still count on the board and in
streaks; the month-close summary stays as written).

Decided 17 Oct 2026: mail can change or remove logged payments, so a reply
like "ignore the 0.1 baht one" or "you got the dates wrong" corrects them
instead of logging them again (before this, the handler only looked for new
spending and logged corrections as duplicates).

Open: the reading prompt is tuned on canned output only. Tune it on the
sample slips (phase 2, with a real model, after asking about cost).

## How to test

`npm test` runs `departments/finance/test/` with the fake provider. A test
slip is a JSON file `{"canned_slip": {...}}` holding the model's answer
(`lib/reading.ts` `cannedReading`); any real image read by the fake provider
gets a reading marked "FAKE PROVIDER" and is flagged for review. A test mail
whose body is `{"canned_mail": {...}}` gets that answer from the mail handler
(`handlers/mail.ts` `fakeParse`).

Locally (`npm run dev`, with `FAKE_PROVIDER=1`): put a slip in the local
bucket with
`npx wrangler r2 object put life-office-slips/KPlus/test.jpg --local -c wrangler.jsonc --file <slip>`,
then admin panel, Data, Upload buckets, **Check now** (local dev gets no R2
events). Run the evening batch early by setting `batch_time` and opening
`http://localhost:8787/cdn-cgi/handler/scheduled`.
