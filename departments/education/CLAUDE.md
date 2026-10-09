# Education (shell)

Made from `departments/_template`. One script agent (`clerk`) that makes no
model calls.

## Job

Receives mail and stores it with its attachments (the core files every
handled mail in memory). Replies to the daily brief "Nothing to report." Takes
breaks like everyone else. Its board says it is not set up yet.

## Inputs

Mail only (routed by the chief of staff, or sent straight to `unit:education`).

## Records, settings, streaks

None.

## Decided / undecided

- **Undecided, do not build:** everything beyond storing mail, including
  whether it schedules study time.
- Notes for later (not decided): it may come to know the curriculum of every
  course and plan what is needed for an A; mount the existing grades and
  withdrawal planner as its board (`{ panel: { url } }`); take scores and
  deadlines by mail. All of it must fit inside this folder.

## How to test

`npm test` (the routing and brief tests include every shell). In the plain
client, send mail to Education and watch the clerk get called, walk back,
file it and return to rest.
