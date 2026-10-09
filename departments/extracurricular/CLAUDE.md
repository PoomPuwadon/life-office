# Extracurricular (shell)

Made from `departments/_template`. One script agent (`clerk`) that makes no
model calls.

## Job

Receives mail and stores it with its attachments (the core files every
handled mail in memory). Replies to the daily brief "Nothing to report." Takes
breaks like everyone else. Its board says it is not set up yet.

## Inputs

Mail only (routed by the chief of staff, or sent straight to
`unit:extracurricular`).

## Records, settings, streaks

None.

## Decided / undecided

- **Undecided, do not build:** everything beyond storing mail.
- Notes for later (not decided): plan the projects and activities that
  strengthen the resume, keep a master resume, do what it is told, and search
  the web only when asked.

## How to test

`npm test`. In the plain client, send mail to Extracurricular and watch the
clerk get called, walk back, file it and return to rest.
