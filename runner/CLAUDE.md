# Local runner (phase 5, not built yet)

A small Node program on my PC that runs `can_wait` jobs (and any job whose
agent lists `claude-local` first) through Claude Code in non-interactive mode,
under my logged-in subscription, not an API key.

## Decided

- Connects out to the machine Worker; sends a heartbeat every 30 s
  (`POST /runner/heartbeat`). `claude-local` counts as available while the
  heartbeat is fresh (90 s) and the runner has not reported its limit.
- Takes jobs with short requests (`POST /runner/claim`), never a long-poll.
- Claude Code's built-in tools are turned off. The only tools a job may use
  are the core's own, through the MCP endpoint, with a short-lived job token.
  A job can never run commands or touch files on my PC.
- Attachments arrive as short-lived signed links from the core.
- Reads Claude Code's streaming output and reports each tool use as a step.
- A job not finished within `runner.time_limit_minutes` goes back to the queue
  for the next provider.
- Whether the local path is used at all is the `local.enabled` setting.

## Check first (spec "Verify before you rely on it")

Whether Claude Code non-interactive mode still draws on the subscription.

## How to test

Phase 5 adds its tests. The machine Worker answers `/runner/*` and `/mcp` with
501 until then.
