// Creating jobs. A job is any work an agent does. Creating one never moves an
// agent directly: it asks the engine to call the agent (the announcement).

import type { Patience } from '../contract';
import type { Ctx } from '../ctx';
import { kick } from '../ctx';
import { all, first, Tx } from '../db';
import { clearNotice, raiseNotice } from '../notify';
import { capReached, capUsd, readiness } from '../providers/plan';
import { numberSetting } from '../settings';
import { newId, parseJson, UserError } from '../util';

export interface JobDb {
  id: string; agent_id: string; unit_id: string; type: string; label: string | null; uses_model: number; patience: Patience;
  deadline_at: number | null; status: 'pending' | 'deferred' | 'ready' | 'running' | 'done' | 'failed'; wait_reason: string | null;
  input: string | null; outcome: string | null; result: string | null; error: string | null; progress: number | null;
  origin_mail_id: string | null; provider: string | null; model: string | null; provider_state: string | null; attempts: number;
  lease_until: number | null; idem_key: string | null; created_at: number; ready_at: number | null; started_at: number | null; finished_at: number | null;
}

export interface JobSpec {
  unit: string;
  type: string;
  input?: unknown;
  /** Agent key within the unit (or full id). Defaults to the handler's agent, then the unit's mail agent. */
  agent?: string;
  key: string;
  originMail?: string | null;
  deadline?: number | null;
  /** Do not start before this instant (scheduled work). */
  notBefore?: number | null;
}

export interface JobPlan {
  id: string;
  exists: boolean;
  agentId: string;
  status: 'ready' | 'deferred';
  reason: string | null;
  apply(tx: Tx): void;
}

export async function planJob(ctx: Ctx, s: JobSpec): Promise<JobPlan> {
  const idem = `${s.unit}:${s.key}`;
  const ex = await first<{ id: string; agent_id: string; status: string }>(ctx, 'SELECT id, agent_id, status FROM jobs WHERE idem_key = ?', idem);
  if (ex) return { id: ex.id, exists: true, agentId: ex.agent_id, status: 'ready', reason: null, apply: () => {} };
  const unit = ctx.reg.unit(s.unit);
  if (!unit) throw new UserError(`There is no unit "${s.unit}".`, 404);
  const handler = ctx.reg.jobHandler(s.unit, s.type);
  if (!handler) throw new Error(`Unit ${s.unit} has no job type "${s.type}"`);
  const agentKey = s.agent ? s.agent.split('.').pop()! : handler.agent ?? unit.mail_agent;
  const agent = unit.agents.find(a => a.key === agentKey);
  if (!agent) throw new Error(`Unit ${s.unit} has no agent "${agentKey}" for job "${s.type}"`);
  const now = ctx.now();
  const usesModel = handler.usesModel && agent.kind === 'llm';
  const deadline = handler.patience === 'can_wait'
    ? s.deadline ?? now + (await numberSetting(ctx, 'jobs.deadline_hours')) * 3600_000
    : null;
  let r: { status: 'ready' | 'deferred'; reason: string | null };
  if (s.notBefore && s.notBefore > now) r = { status: 'deferred', reason: 'scheduled' };
  else r = await readiness(ctx, agent.id, usesModel, handler.patience, deadline);
  const id = newId();
  return {
    id, exists: false, agentId: agent.id, status: r.status, reason: r.reason,
    apply(tx: Tx) {
      tx.run(`INSERT OR IGNORE INTO jobs (id, agent_id, unit_id, type, label, uses_model, patience, deadline_at, status, wait_reason, input,
              origin_mail_id, idem_key, created_at, ready_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, agent.id, s.unit, s.type, handler.label, usesModel ? 1 : 0, handler.patience, deadline, r.status, r.reason,
        s.input === undefined ? null : JSON.stringify(s.input), s.originMail ?? null, idem, now,
        r.status === 'ready' ? now : s.notBefore ?? null);
      tx.event('job.created', {
        job: id, agent: agent.id, type: s.type, label: handler.label, patience: handler.patience, uses_model: usesModel,
        status: r.status, wait_reason: r.reason, deadline: deadline, mail: s.originMail ?? null,
      }, { unit: s.unit, agent: agent.id, subject: id });
      if (r.status === 'deferred') tx.event('job.deferred', { job: id, reason: r.reason }, { unit: s.unit, agent: agent.id, subject: id });
      if (r.status === 'ready') tx.onCommit(() => kick(ctx, { t: 'wake', agent: agent.id }));
      else tx.onCommit(() => noticeFor(ctx, agent.id, r.reason));
    },
  };
}

export async function createJob(ctx: Ctx, s: JobSpec): Promise<string> {
  const plan = await planJob(ctx, s);
  if (!plan.exists) {
    const tx = new Tx(ctx);
    plan.apply(tx);
    await tx.commit();
  }
  return plan.id;
}

async function noticeFor(ctx: Ctx, agentId: string, reason: string | null): Promise<void> {
  const name = ctx.reg.agent(agentId)?.agent.name ?? agentId;
  if (reason === 'no_model') {
    await raiseNotice(ctx, `no_model:${agentId}`, `${name} has no model it can use, so its jobs are waiting. Choose one in the admin panel.`, { agent: agentId });
  } else if (reason === 'spend_cap') {
    await raiseSpendNotice(ctx);
  }
}

export async function raiseSpendNotice(ctx: Ctx): Promise<void> {
  const cap = await capUsd(ctx);
  await raiseNotice(ctx, 'spend_cap', cap == null
    ? 'No daily spend cap is set, so paid model calls are off. Set one in the admin panel.'
    : `The daily spend cap of $${cap.toFixed(2)} is reached. Paid model calls stop until midnight, Bangkok time, or until you raise the cap.`);
}

/**
 * Looks again at every waiting job: a chosen model, a runner coming online, a
 * raised cap, a new day or a passed deadline can make it ready. Run by the engine.
 */
export async function reevaluate(ctx: Ctx): Promise<string[]> {
  const jobs = await all<JobDb>(ctx, "SELECT * FROM jobs WHERE status = 'deferred' ORDER BY created_at");
  const wake = new Set<string>();
  const tx = new Tx(ctx);
  const now = ctx.now();
  for (const j of jobs) {
    if (j.wait_reason === 'scheduled' && j.ready_at != null && j.ready_at > now) continue;
    const r = await readiness(ctx, j.agent_id, !!j.uses_model, j.patience, j.deadline_at);
    if (r.status === 'ready') {
      tx.run("UPDATE jobs SET status = 'ready', wait_reason = NULL, ready_at = ? WHERE id = ? AND status = 'deferred'", now, j.id);
      tx.event('job.ready', { job: j.id, was: j.wait_reason }, { unit: j.unit_id, agent: j.agent_id, subject: j.id });
      wake.add(j.agent_id);
    } else if (r.reason !== j.wait_reason) {
      tx.run('UPDATE jobs SET wait_reason = ? WHERE id = ?', r.reason, j.id);
      tx.event('job.deferred', { job: j.id, reason: r.reason }, { unit: j.unit_id, agent: j.agent_id, subject: j.id });
    }
  }
  await tx.commit();
  // Clear notices that no longer apply.
  const stillNoModel = new Set((await all<{ agent_id: string }>(ctx, "SELECT DISTINCT agent_id FROM jobs WHERE status = 'deferred' AND wait_reason = 'no_model'")).map(r => r.agent_id));
  const open = await all<{ kind: string }>(ctx, "SELECT kind FROM notices WHERE cleared_at IS NULL AND kind LIKE 'no_model:%'");
  for (const n of open) if (!stillNoModel.has(n.kind.slice(9))) await clearNotice(ctx, n.kind);
  for (const a of stillNoModel) await noticeFor(ctx, a, 'no_model');
  if (!(await capReached(ctx))) await clearNotice(ctx, 'spend_cap');
  return [...wake];
}

export const jobInput = (j: JobDb): unknown => parseJson(j.input, null);
