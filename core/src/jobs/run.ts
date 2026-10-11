// Runs a started job (the lo-work queue). The agent is already at its home:
// the engine only starts a job once the agent has arrived. When the work ends,
// the engine is told, and it decides what the agent does next.

import type { Ctx } from '../ctx';
import { kick, queueWork } from '../ctx';
import { first, run, Tx } from '../db';
import { AwaitRunner } from '../local';
import { getMail, unitSend } from '../mail';
import { loadCallState, RetryLater, WaitForProvider } from '../providers/call';
import { HQ } from '../registry';
import { jobCtx } from '../unitctx';
import { parseJson } from '../util';
import type { JobDb } from './create';

const LEASE_MS = 15 * 60_000;

async function setOutcome(ctx: Ctx, jobId: string, outcome: 'done' | 'failed', result: unknown, error: string | null): Promise<void> {
  await run(ctx, 'UPDATE jobs SET outcome = ?, result = ?, error = ?, lease_until = NULL WHERE id = ?',
    outcome, result === undefined ? null : JSON.stringify(result ?? null), error, jobId);
  await kick(ctx, { t: 'job_done', job: jobId });
}

export async function runJob(ctx: Ctx, jobId: string): Promise<void> {
  const job = await first<JobDb>(ctx, 'SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job || job.status !== 'running') return;
  if (job.outcome) { await kick(ctx, { t: job.outcome === 'paused' ? 'job_paused' : 'job_done', job: jobId }); return; }

  const found = ctx.reg.agent(job.agent_id);
  const handler = ctx.reg.jobHandler(job.unit_id, job.type);
  if (!found || !handler) {
    await setOutcome(ctx, jobId, 'failed', null, `This job type (${job.type}) no longer exists in ${job.unit_id}.`);
    return;
  }
  await run(ctx, 'UPDATE jobs SET lease_until = ? WHERE id = ?', ctx.now() + LEASE_MS, jobId);
  const mail = job.origin_mail_id ? await getMail(ctx, job.origin_mail_id) : null;
  const state = loadCallState(job);
  const jctx = jobCtx(ctx, job, found.agent, mail, state);
  try {
    const result = await handler.run(jctx, parseJson(job.input, null));
    if (job.type === 'brief_line' && mail) await sendBriefLine(ctx, job, mail, result);
    await setOutcome(ctx, jobId, 'done', result, null);
  } catch (e) {
    if (e instanceof RetryLater) {
      await new Tx(ctx)
        .run('UPDATE jobs SET provider_state = ?, attempts = attempts + 1, lease_until = NULL WHERE id = ?', JSON.stringify(state.attempts), jobId)
        .event('job.step', { job: jobId, type: job.type, tool: null, label: `Busy provider. Trying again in ${e.seconds} s.` }, { unit: job.unit_id, agent: job.agent_id, subject: jobId })
        .run('INSERT INTO job_steps (job_id, at, tool, label) VALUES (?, ?, NULL, ?)', jobId, ctx.now(), `Busy provider. Trying again in ${e.seconds} s.`)
        .commit();
      await queueWork(ctx, jobId, e.seconds);
      return;
    }
    if (e instanceof AwaitRunner) {
      // The PC has the call. The agent stays at its desk; the answer (or the
      // lease running out, via the sweep) brings the job back here.
      await run(ctx, "UPDATE jobs SET wait_reason = 'runner', provider_state = ?, lease_until = ? WHERE id = ?", JSON.stringify(state.attempts), e.leaseUntil, jobId);
      return;
    }
    if (e instanceof WaitForProvider) {
      await run(ctx, "UPDATE jobs SET outcome = 'paused', wait_reason = ?, provider_state = ?, lease_until = NULL WHERE id = ?", e.reason, JSON.stringify(state.attempts), jobId);
      await kick(ctx, { t: 'job_paused', job: jobId });
      return;
    }
    console.error(`job ${jobId} (${job.type}) failed`, e);
    await setOutcome(ctx, jobId, 'failed', null, e instanceof Error ? e.message : String(e));
  }
}

/** A unit's brief line goes back to the chief of staff by carrier, in the brief's thread. */
async function sendBriefLine(ctx: Ctx, job: JobDb, request: { id: string; thread_id: string; meta: Record<string, unknown> | null }, result: unknown): Promise<void> {
  const line = typeof result === 'string' && result.trim() ? result.trim() : 'Nothing to report.';
  const unit = ctx.reg.unit(job.unit_id);
  await unitSend(ctx, job.unit_id, {
    to: job.unit_id === HQ ? 'me' : 'office', kind: 'report', name: 'brief_line',
    subject: `Brief line: ${unit?.name ?? job.unit_id}`, body: line,
    meta: { purpose: 'brief_line', day: request.meta?.day ?? null }, thread: request.thread_id, replyTo: request.id, key: 'brief-line',
  }, job.id, job.id);
}
