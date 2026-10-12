# Local runner (phase 5, done 13 Oct 2026)

A small Node program on my PC (`runner.ts`, Node 24 runs it directly, no npm
packages). It runs model calls for agents whose provider list starts with
`claude-local`, through Claude Code in non-interactive mode, under my Claude
login (not an API key).

## How a job uses the PC (park and replay)

1. The job's model call is saved as a local call (`local_calls`). The job stays
   `running` with wait reason `runner`; the agent waits at its desk.
2. The runner claims it (`POST /runner/claim`), runs Claude Code and posts the
   answer (`/runner/calls/:id/finish`).
3. The job runs again from the top; the model call returns the saved answer.
   (Steps the handler logs before its model call show twice in the activity.)
4. Time runs out (`runner.time_limit_minutes`, counted from the claim) or the
   PC fails: the job moves on to the next provider at once.
5. Limit reached (`/release`): the PC counts as unavailable until the reset.
   Jobs I am waiting on use the next provider now; jobs that can wait wait
   for the reset or their deadline, whichever comes first.
6. PC off (no heartbeat for 90 s): a job that can wait is deferred until the
   PC comes back or its deadline (`jobs.deadline_hours`, 12 h; brief lines
   30 min before the brief), then falls through.

## Locked down

- `--tools ""`: no built-in tools (no shell, no files, no web).
- `--setting-sources ""`, `--disable-slash-commands`, `--strict-mcp-config`:
  none of my settings, hooks, skills or MCP servers.
- The only tools are the core's, over `POST /mcp` with a token for that one
  call, valid only while it is claimed. Only that call's tools are listed.
- `--allowedTools mcp__life__<tool>` for those tools only; anything else is
  refused without asking.
- Runs in an empty temp folder (it holds only the system prompt file) that is
  deleted afterwards. Images arrive by signed links (10 min) and go to
  Claude Code in memory, never to disk.
- `ANTHROPIC_*` and `CLAUDE*` variables are removed from its environment, so it
  always uses the login.
- Not usable: `--bare` (cannot use the login) and `--safe-mode` (drops the
  MCP server). Checked 11 Oct 2026 on Claude Code 2.1.296.

## Set up (once)

1. Set the signing secret on both Workers (any long random text, same value),
   in your own terminal:
   ```bash
   npx wrangler secret put FILE_LINK_SECRET -c wrangler.machine.jsonc
   npx wrangler secret put FILE_LINK_SECRET -c wrangler.jsonc
   ```
2. Admin panel, Tokens: create one for "Runner on your PC". Copy it.
3. Copy `runner/config.example.json` to `runner/config.json` (git-ignored) and
   paste the token. `url` is the machine Worker.
4. Admin panel, Spending: turn on "Use your PC first". For each agent that
   should use the PC, pick a model on its **Your PC** row (haiku, sonnet or
   opus).
5. Start it: `npm run runner`. The admin panel shows "Your PC: Online" and
   your Claude usage (5-hour and 7-day).

## Start at login (Task Scheduler)

1. Start menu, type **Task Scheduler**, open it. Click **Create Task…**
   (not "Basic Task").
2. **General:** name `Life Office runner`. Keep "Run only when user is logged
   on" (it needs your Claude login). Tick **Hidden**.
3. **Triggers:** New…, Begin the task **At log on**, your user. OK.
4. **Actions:** New…, Start a program.
   - Program: `C:\Windows\System32\conhost.exe`
   - Arguments: `--headless "C:\Program Files\nodejs\node.exe" runner\runner.ts`
     (`conhost --headless` runs it with no window; "Hidden" alone still shows one)
   - Start in: the project folder (`…\GITHUB PROJECTS\Life Office`)
5. **Conditions:** untick "Start the task only if the computer is on AC
   power".
6. **Settings:** tick "If the task fails, restart every" 1 minute; untick
   "Stop the task if it runs longer than".
7. OK. Right-click the task, **Run**, and check the admin panel says Online.

Set up on my PC on 13 Oct 2026. To stop it: right-click the task, **End**
(stopping `npm run runner` from another program can leave the node process
running). Logs show only when you start it by hand with `npm run runner`.

## Decided

- Heartbeat every 30 s; claims every 10 s with short requests, one call at a
  time.
- `/mcp` takes only the runner's per-call tokens. Other MCP clients (an `mcp`
  token kind exists) are not let in yet.
- Calls on the PC are recorded in `usage` at $0 with their token counts.
- Limit detection: a `rate_limit_event` with status `rejected`, or an error
  result that mentions the limit. Untested against a real reached limit.

## How to test

- `npm test` runs `core/test/runner.test.ts` (the core side, runner played
  directly, fake provider) and `runner/test/stream.test.ts` (reading Claude
  Code's output). No Claude Code run, no paid call.
- By hand, locally: start both dev Workers one after the other (they share a
  database), make a runner token, point `config.json` at
  `http://localhost:8788` and run `npm run runner`. This does use your Claude
  plan.
