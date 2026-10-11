// Model calls on my PC (the `claude-local` provider). A job's call is saved as
// a local call and the job waits at its desk. The runner claims the call over
// the machine API, runs it through Claude Code and sends the answer back; the
// job then runs again from the top and the call returns that answer.
//
// The runner reaches the core's tools only through the MCP endpoint, with a
// token that works for one call while it is claimed, and reads attachments
// through short-lived signed links. It never runs commands or touches files.

import type { Ctx } from './ctx';
import { kick, queueWork } from './ctx';
import { first, Tx } from './db';
import type { JobDb } from './jobs/create';
import { getGlobal, numberSetting } from './settings';
import { bkkDay } from './time';
import { newId, parseJson, safeEqual, UserError } from './util';

export interface LocalRequest {
  system?: string;
  prompt: string;
  /** File ids of images; the runner gets them as signed links. */
  images: string[];
  /** Core tool names this call may use, through the MCP endpoint. */
  tools: string[];
  max_turns: number;
  /** JSON Schema of the answer when the job wants an object; null for text. */
  json_schema: unknown | null;
}

export interface LocalCallDb {
  id: string; job_id: string; seq: number; model: string; request: string;
  status: 'waiting' | 'claimed' | 'done' | 'failed' | 'expired' | 'released';
  runner_id: string | null; claimed_at: number | null; lease_until: number | null;
  result: string | null; error: string | null; input_tokens: number | null; output_tokens: number | null;
  created_at: number; finished_at: number | null;
}

/** The call is with the runner; the job waits at its desk until the answer comes back. */
export class AwaitRunner extends Error {
  leaseUntil: number;
  constructor(leaseUntil: number) { super('waiting for your PC'); this.leaseUntil = leaseUntil; }
}

export type LocalOutcome = { ok: true; value: unknown } | { ok: false; why: string };

const limitMs = async (ctx: Ctx) => (await numberSetting(ctx, 'runner.time_limit_minutes')) * 60_000;

/* ---------------- signing (links and call tokens) ---------------- */

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function canSign(ctx: Ctx): boolean { return !!ctx.env.FILE_LINK_SECRET; }

async function sign(ctx: Ctx, msg: string): Promise<string> {
  const secret = ctx.env.FILE_LINK_SECRET;
  if (!secret) throw new UserError('FILE_LINK_SECRET is not set on the Workers, so your PC cannot be given links or tool access. Set it, then try again.', 503);
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

const FILE_LINK_MS = 10 * 60_000;

export async function fileLink(ctx: Ctx, base: string, fileId: string): Promise<string> {
  const exp = ctx.now() + FILE_LINK_MS;
  return `${base}/files/${encodeURIComponent(fileId)}?exp=${exp}&sig=${await sign(ctx, `file:${fileId}:${exp}`)}`;
}

export async function checkFileLink(ctx: Ctx, fileId: string, exp: string | undefined, sig: string | undefined): Promise<boolean> {
  const e = Number(exp);
  if (!sig || !Number.isFinite(e) || e < ctx.now() || !canSign(ctx)) return false;
  return safeEqual(sig, await sign(ctx, `file:${fileId}:${e}`));
}

async function callToken(ctx: Ctx, callId: string, exp: number): Promise<string> {
  return `lo_call_${callId}.${exp}.${await sign(ctx, `call:${callId}:${exp}`)}`;
}

/** The call a job token belongs to, while that call is still claimed and in time. */
export async function checkCallToken(ctx: Ctx, authorization: string | null): Promise<LocalCallDb | null> {
  const m = /^Bearer\s+lo_call_([^.\s]+)\.(\d+)\.(\S+)$/i.exec(authorization ?? '');
  if (!m || !canSign(ctx)) return null;
  const [, id, exp, sig] = m;
  if (Number(exp) < ctx.now() || !safeEqual(sig, await sign(ctx, `call:${id}:${exp}`))) return null;
  const call = await first<LocalCallDb>(ctx, "SELECT * FROM local_calls WHERE id = ? AND status = 'claimed'", id);
  return call && (call.lease_until ?? 0) >= ctx.now() ? call : null;
}

/* ---------------- the job side ---------------- */

async function stepIn(tx: Tx, ctx: Ctx, job: { id: string; type: string; unit_id: string; agent_id: string }, label: string, tool: string | null): Promise<void> {
  tx.run('INSERT INTO job_steps (job_id, at, tool, label) VALUES (?, ?, ?, ?)', job.id, ctx.now(), tool, label)
    .event('job.step', { job: job.id, type: job.type, tool, label }, { unit: job.unit_id, agent: job.agent_id, subject: job.id });
}

/**
 * The job's `seq`th model call on the PC with this model. Throws AwaitRunner
 * while the PC has it; returns the answer once it is back, or why the PC
 * could not do it (so the call moves to the next provider).
 */
export async function localCall(ctx: Ctx, job: JobDb, seq: number, model: string, request: () => Promise<LocalRequest>, onSent: () => Promise<void>): Promise<LocalOutcome> {
  const now = ctx.now();
  const refs = { unit: job.unit_id, agent: job.agent_id, subject: job.id };
  const row = await first<LocalCallDb>(ctx, 'SELECT * FROM local_calls WHERE job_id = ? AND seq = ? AND model = ?', job.id, seq, model);
  if (!row) {
    const id = newId();
    const lease = now + (await limitMs(ctx));
    await new Tx(ctx)
      .run(`INSERT OR IGNORE INTO local_calls (id, job_id, seq, model, request, status, lease_until, created_at)
            VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?)`, id, job.id, seq, model, JSON.stringify(await request()), lease, now)
      .event('local_call.created', { call: id, job: job.id, model }, refs)
      .commit();
    await onSent();
    throw new AwaitRunner(lease);
  }
  switch (row.status) {
    case 'done': return { ok: true, value: parseJson(row.result, null) };
    case 'failed': return { ok: false, why: row.error ?? 'Your PC could not do it.' };
    case 'expired': return { ok: false, why: 'Your PC did not finish in time.' };
    case 'released': {
      // The PC had reached its limit; it is available again, so it gets the call back.
      const lease = now + (await limitMs(ctx));
      await new Tx(ctx)
        .run("UPDATE local_calls SET status = 'waiting', runner_id = NULL, claimed_at = NULL, lease_until = ? WHERE id = ? AND status = 'released'", lease, row.id)
        .event('local_call.created', { call: row.id, job: job.id, model, again: true }, refs)
        .commit();
      await onSent();
      throw new AwaitRunner(lease);
    }
    default: {
      if ((row.lease_until ?? 0) > now) throw new AwaitRunner(row.lease_until!);
      const tx = new Tx(ctx)
        .run("UPDATE local_calls SET status = 'expired', finished_at = ? WHERE id = ? AND status IN ('waiting','claimed')", now, row.id)
        .event('local_call.expired', { call: row.id, job: job.id, was: row.status }, refs);
      await tx.commit();
      return { ok: false, why: row.status === 'waiting' ? 'Your PC did not pick it up in time.' : 'Your PC did not finish in time.' };
    }
  }
}

/* ---------------- the runner side ---------------- */

export interface Limits { five_hour?: number | null; seven_day?: number | null; resets_at?: string | null }

/** A heartbeat. Coming online, or reaching or leaving the limit, can make waiting jobs ready. */
export async function heartbeat(ctx: Ctx, b: { runner_id: string; version?: string; limited_until?: string | null; limits?: Limits | null }): Promise<{ local_enabled: boolean; links_ready: boolean }> {
  const now = ctx.now();
  const before = await first<{ last_heartbeat_at: number | null; limited_until: number | null }>(ctx, 'SELECT last_heartbeat_at, limited_until FROM runners WHERE id = ?', b.runner_id);
  const until = b.limited_until ? Date.parse(b.limited_until) : NaN;
  const limitedUntil = Number.isFinite(until) && until > now ? until : null;
  const wasOnline = !!before?.last_heartbeat_at && now - before.last_heartbeat_at < 90_000;
  const wasLimited = !!before?.limited_until && before.limited_until > now;
  const tx = new Tx(ctx).run(`INSERT INTO runners (id, last_heartbeat_at, limited_until, version, limits) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET last_heartbeat_at = excluded.last_heartbeat_at, limited_until = excluded.limited_until,
    version = excluded.version, limits = COALESCE(excluded.limits, runners.limits)`,
  b.runner_id, now, limitedUntil, b.version ?? null, b.limits ? JSON.stringify(b.limits) : null);
  if (!wasOnline) tx.event('provider.online', { provider: 'claude-local', runner: b.runner_id, version: b.version ?? null });
  if (wasLimited !== !!limitedUntil) tx.event(limitedUntil ? 'runner.limited' : 'runner.unlimited', { runner: b.runner_id, until: limitedUntil });
  await tx.commit();
  if (!wasOnline || wasLimited !== !!limitedUntil) await kick(ctx, { t: 'reeval' });
  return { local_enabled: !!(await getGlobal<boolean>(ctx, 'local.enabled')), links_ready: canSign(ctx) };
}

export interface ClaimedCall {
  id: string; job: string; type: string; label: string | null; agent: string; model: string;
  system: string | null; prompt: string; images: { url: string }[]; tools: string[];
  max_turns: number; json_schema: unknown | null; lease_until: string; mcp: { url: string; token: string };
}

/** The oldest waiting call (jobs I am waiting on first), or null. Two runners never get the same call. */
export async function claimCall(ctx: Ctx, runnerId: string, base: string): Promise<ClaimedCall | null> {
  if (!(await getGlobal<boolean>(ctx, 'local.enabled'))) return null;
  if (!canSign(ctx)) throw new UserError('FILE_LINK_SECRET is not set on the Workers, so your PC cannot be given tool access. Set it, then start the runner again.', 503);
  const now = ctx.now();
  const lease = now + (await limitMs(ctx));
  const row = await first<LocalCallDb>(ctx, `UPDATE local_calls SET status = 'claimed', runner_id = ?, claimed_at = ?, lease_until = ?
    WHERE id = (SELECT c.id FROM local_calls c JOIN jobs j ON j.id = c.job_id
                WHERE c.status = 'waiting' AND c.lease_until > ? AND j.status = 'running'
                ORDER BY j.patience = 'now' DESC, c.created_at LIMIT 1)
      AND status = 'waiting' RETURNING *`, runnerId, now, lease, now);
  if (!row) return null;
  const job = (await first<JobDb>(ctx, 'SELECT * FROM jobs WHERE id = ?', row.job_id))!;
  const req = parseJson<LocalRequest>(row.request, { prompt: '', images: [], tools: [], max_turns: 8, json_schema: null });
  const tx = new Tx(ctx)
    .run('UPDATE jobs SET lease_until = ? WHERE id = ? AND status = ?', lease, job.id, 'running')
    .event('local_call.claimed', { call: row.id, job: job.id, runner: runnerId }, { unit: job.unit_id, agent: job.agent_id, subject: job.id });
  await stepIn(tx, ctx, job, 'Your PC started on it', 'model');
  await tx.commit();
  return {
    id: row.id, job: job.id, type: job.type, label: job.label, agent: job.agent_id, model: row.model,
    system: req.system ?? null, prompt: req.prompt,
    images: await Promise.all(req.images.map(async f => ({ url: await fileLink(ctx, base, f) }))),
    tools: req.tools, max_turns: req.max_turns, json_schema: req.json_schema,
    lease_until: new Date(lease).toISOString(),
    mcp: { url: `${base}/mcp`, token: await callToken(ctx, row.id, lease) },
  };
}

async function claimedBy(ctx: Ctx, callId: string, runnerId: string): Promise<{ call: LocalCallDb; job: JobDb } | null> {
  const call = await first<LocalCallDb>(ctx, 'SELECT * FROM local_calls WHERE id = ?', callId);
  if (!call) throw new UserError('That call does not exist.', 404);
  if (call.status !== 'claimed' || call.runner_id !== runnerId) return null;
  const job = await first<JobDb>(ctx, 'SELECT * FROM jobs WHERE id = ?', call.job_id);
  return job ? { call, job } : null;
}

const refsOf = (job: JobDb) => ({ unit: job.unit_id, agent: job.agent_id, subject: job.id });

/** Tool uses and other progress the runner saw in Claude Code's output. */
export async function callSteps(ctx: Ctx, callId: string, runnerId: string, steps: { tool?: string | null; label: string }[]): Promise<boolean> {
  const c = await claimedBy(ctx, callId, runnerId);
  if (!c) return false;
  const tx = new Tx(ctx);
  for (const s of steps.slice(0, 50)) await stepIn(tx, ctx, c.job, s.label.slice(0, 200), s.tool ?? null);
  await tx.commit();
  return true;
}

/** The answer is back. Finishing twice does nothing the second time. */
export async function finishCall(ctx: Ctx, callId: string, runnerId: string, b: { value: unknown; input_tokens?: number; output_tokens?: number }): Promise<boolean> {
  const c = await claimedBy(ctx, callId, runnerId);
  if (!c) return false;
  const now = ctx.now();
  const tx = new Tx(ctx)
    .run("UPDATE local_calls SET status = 'done', result = ?, input_tokens = ?, output_tokens = ?, finished_at = ? WHERE id = ? AND status = 'claimed'",
      JSON.stringify(b.value ?? null), b.input_tokens ?? null, b.output_tokens ?? null, now, callId)
    // Calls on the PC are on my subscription: they cost nothing here, but their tokens are kept.
    .run(`INSERT INTO usage (id, job_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cost_usd, day, at)
          VALUES (?, ?, 'claude-local', ?, ?, ?, 0, 0, ?, ?)`, newId(), c.job.id, c.call.model, b.input_tokens ?? 0, b.output_tokens ?? 0, bkkDay(now), now)
    .event('local_call.finished', { call: callId, job: c.job.id, input_tokens: b.input_tokens ?? null, output_tokens: b.output_tokens ?? null }, refsOf(c.job));
  await stepIn(tx, ctx, c.job, 'Your PC answered', 'model');
  await tx.commit();
  await queueWork(ctx, c.job.id);
  return true;
}

/** The PC could not do it; the job moves on to its next provider. */
export async function failCall(ctx: Ctx, callId: string, runnerId: string, error: string): Promise<boolean> {
  const c = await claimedBy(ctx, callId, runnerId);
  if (!c) return false;
  const why = (error || 'unknown error').slice(0, 500);
  const tx = new Tx(ctx)
    .run("UPDATE local_calls SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'claimed'", why, ctx.now(), callId)
    .event('local_call.failed', { call: callId, job: c.job.id, error: why }, refsOf(c.job));
  await stepIn(tx, ctx, c.job, `Your PC could not finish: ${why.slice(0, 160)}`, 'model');
  await tx.commit();
  await queueWork(ctx, c.job.id);
  return true;
}

/** My plan's limit is reached. The call goes back; the PC counts as unavailable until the limit resets. */
export async function releaseCall(ctx: Ctx, callId: string, runnerId: string, limitedUntil: string | null): Promise<boolean> {
  const c = await claimedBy(ctx, callId, runnerId);
  if (!c) return false;
  const now = ctx.now();
  const until = limitedUntil ? Date.parse(limitedUntil) : NaN;
  // Without a reset time, assume an hour; the next heartbeat corrects it.
  const limited = Number.isFinite(until) && until > now ? until : now + 3600_000;
  const tx = new Tx(ctx)
    .run("UPDATE local_calls SET status = 'released', runner_id = NULL, lease_until = NULL WHERE id = ? AND status = 'claimed'", callId)
    .run('UPDATE runners SET limited_until = ? WHERE id = ?', limited, runnerId)
    .event('local_call.released', { call: callId, job: c.job.id }, refsOf(c.job))
    .event('runner.limited', { runner: runnerId, until: limited });
  await stepIn(tx, ctx, c.job, 'Your PC reached its Claude limit', 'model');
  await tx.commit();
  await queueWork(ctx, c.job.id);
  return true;
}
