// The local runner: runs model calls from Life Office on this PC through
// Claude Code, under my Claude login (not an API key).
//
// Locked down: Claude Code's built-in tools are off, my settings, hooks and
// skills are not loaded, and the only tools a call can use are the core's own,
// over the MCP endpoint with a token for that one call. It runs in an empty
// temporary folder that is removed afterwards. Nothing here runs commands for
// a job or reads or writes my files.
//
// Start: npm run runner (reads runner/config.json, see runner/CLAUDE.md).

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { StreamReader, TOOL_PREFIX, type Limits } from './stream.ts';

const VERSION = '1';
const HEARTBEAT_MS = 30_000;
const CLAIM_MS = 10_000;

interface Config { url: string; token: string; runner_id?: string; claude?: string }

interface Call {
  id: string; job: string; type: string; label: string | null; agent: string; model: string;
  system: string | null; prompt: string; images: { url: string }[]; tools: string[];
  max_turns: number; json_schema: unknown | null; lease_until: string; mcp: { url: string; token: string };
}

const log = (...a: unknown[]) => console.log(new Date().toLocaleTimeString('en-GB'), ...a);

async function loadConfig(): Promise<Config> {
  const path = new URL('./config.json', import.meta.url);
  let c: Partial<Config> = {};
  try { c = JSON.parse(await readFile(path, 'utf8')); } catch { /* use the environment */ }
  const url = (process.env.LIFE_MACHINE_URL ?? c.url ?? '').replace(/\/$/, '');
  const token = process.env.LIFE_RUNNER_TOKEN ?? c.token ?? '';
  if (!url || !token) {
    console.error('Set "url" (the machine Worker) and "token" (a runner token from the admin panel) in runner/config.json.');
    process.exit(1);
  }
  return { url, token, runner_id: c.runner_id ?? hostname(), claude: c.claude ?? 'claude' };
}

const cfg = await loadConfig();
const runnerId = cfg.runner_id!;

async function post(path: string, body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  const res = await fetch(`${cfg.url}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ runner_id: runnerId, ...body }),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

/* ---------------- state ---------------- */

let limits: Limits | null = null;
let limitedUntil: number | null = null;
let localEnabled = false;
let busy = false;

const limited = () => limitedUntil != null && limitedUntil > Date.now();

async function beat(): Promise<void> {
  try {
    const r = await post('/runner/heartbeat', { version: VERSION, limited_until: limited() ? new Date(limitedUntil!).toISOString() : null, limits });
    if (r.status === 401) { console.error('The runner token was refused. Make a new one in the admin panel (Tokens, "Runner on your PC").'); process.exit(1); }
    if (r.status !== 200) { log('Heartbeat failed:', r.status, r.body?.error ?? ''); return; }
    if (r.body.local_enabled !== localEnabled) log(r.body.local_enabled ? '"Use your PC first" is on: taking jobs.' : '"Use your PC first" is off in the admin panel: not taking jobs.');
    localEnabled = !!r.body.local_enabled;
    if (!r.body.links_ready) log('FILE_LINK_SECRET is not set on the Workers, so no jobs can be handed out. See the README.');
  } catch (e) {
    log('Heartbeat failed:', e instanceof Error ? e.message : e);
  }
}

async function claimOnce(): Promise<void> {
  if (busy || !localEnabled || limited()) return;
  busy = true;
  try {
    const r = await post('/runner/claim', {});
    if (r.status === 204) return;
    if (r.status !== 200) { log('Claim failed:', r.status, r.body?.error ?? ''); return; }
    await runCall(r.body.call as Call);
  } catch (e) {
    log('Claim failed:', e instanceof Error ? e.message : e);
  } finally {
    busy = false;
  }
}

/* ---------------- one call ---------------- */

/** My environment, minus anything that would make Claude Code use an API key or think it is nested in another session. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(ANTHROPIC|CLAUDE)/i.test(k)) env[k] = v;
  return env;
}

async function imageParts(call: Call): Promise<unknown[]> {
  const parts: unknown[] = [];
  for (const img of call.images) {
    const res = await fetch(img.url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Could not fetch an attachment (${res.status}).`);
    const type = (res.headers.get('content-type') ?? 'image/png').split(';')[0];
    parts.push({ type: 'image', source: { type: 'base64', media_type: type, data: Buffer.from(await res.arrayBuffer()).toString('base64') } });
  }
  return parts;
}

async function runCall(call: Call): Promise<void> {
  log(`Job ${call.label ?? call.type} for ${call.agent} on ${call.model}.`);
  const dir = await mkdtemp(join(tmpdir(), 'lo-run-'));
  const reader = new StreamReader();
  try {
    const content = [...(await imageParts(call)), { type: 'text', text: call.prompt }];
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--model', call.model, '--tools', '', '--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config',
      '--no-session-persistence', '--max-turns', String(Math.max(2, call.max_turns))];
    if (call.system) {
      // Replaces Claude Code's own (coding) system prompt with the agent's role.
      await writeFile(join(dir, 'system.txt'), call.system, 'utf8');
      args.push('--system-prompt-file', join(dir, 'system.txt'));
    }
    if (call.tools.length) {
      args.push('--mcp-config', JSON.stringify({ mcpServers: { life: { type: 'http', url: call.mcp.url, headers: { Authorization: `Bearer ${call.mcp.token}` } } } }));
      args.push('--allowedTools', call.tools.map(t => TOOL_PREFIX + t).join(','));
    }
    if (call.json_schema) args.push('--json-schema', JSON.stringify(call.json_schema));

    const ms = Math.max(5_000, Date.parse(call.lease_until) - Date.now() - 5_000);
    const child = spawn(cfg.claude!, args, { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const timer = setTimeout(() => { log('Out of time; stopping Claude Code.'); child.kill(); }, ms);
    let stderr = '';
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
    let buf = '';
    const pending: Promise<unknown>[] = [];
    child.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const steps = reader.line(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (steps.length) pending.push(post(`/runner/calls/${call.id}/steps`, { steps }).catch(() => null));
      }
    });
    child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
    const code = await new Promise<number | null>(resolve => { child.on('close', resolve); child.on('error', e => { stderr += String(e); resolve(-1); }); });
    clearTimeout(timer);
    if (buf.trim()) reader.line(buf);
    await Promise.all(pending);
    if (reader.limits) limits = reader.limits;

    const out = reader.outcome;
    if (reader.rejected) {
      limitedUntil = reader.resetsAt ? Date.parse(reader.resetsAt) : Date.now() + 3600_000;
      log(`Claude limit reached until ${new Date(limitedUntil).toLocaleString('en-GB')}. Handing the job back.`);
      await post(`/runner/calls/${call.id}/release`, { limited_until: new Date(limitedUntil).toISOString() });
      await beat();
      return;
    }
    if (!out || !out.ok) {
      const why = out?.error ?? (code === null ? 'Claude Code was stopped (out of time).' : `Claude Code exited with code ${code}. ${stderr.trim().slice(-300)}`);
      log('Failed:', why);
      await post(`/runner/calls/${call.id}/fail`, { error: why });
      return;
    }
    const usage = { input_tokens: out.input_tokens, output_tokens: out.output_tokens };
    const body = call.json_schema ? { object: out.object, usage } : { text: out.text ?? '', usage };
    const r = await post(`/runner/calls/${call.id}/finish`, body);
    log(r.status === 200 ? 'Done.' : `The answer was not taken (${r.status}): ${r.body?.error ?? ''}`);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    log('Failed:', why);
    await post(`/runner/calls/${call.id}/fail`, { error: why }).catch(() => null);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => null);
  }
}

/* ---------------- loop ---------------- */

log(`Life Office runner ${VERSION} as "${runnerId}", talking to ${cfg.url}.`);
await beat();
setInterval(beat, HEARTBEAT_MS);
setInterval(claimOnce, CLAIM_MS);
void claimOnce();
