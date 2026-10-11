// Which provider an agent can use right now, and whether a job can start.

import type { Patience } from '../contract';
import type { Ctx } from '../ctx';
import { first } from '../db';
import { getGlobal } from '../settings';
import { bkkDay } from '../time';
import { parseJson } from '../util';
import { agentProviders, getModel, PROVIDERS, type ModelRow, type ProviderId } from './models';

export type Unavailable = 'no_model' | 'retired' | 'local_off' | 'offline' | 'limited' | 'no_key' | 'spend_cap';

export interface PlanEntry {
  provider: ProviderId;
  model: string | null;
  row: ModelRow | null;
  paid: boolean;
  available: boolean;
  reason: Unavailable | null;
}

export async function spentToday(ctx: Ctx): Promise<number> {
  const r = await first<{ s: number | null }>(ctx, 'SELECT SUM(cost_usd) AS s FROM usage WHERE day = ?', bkkDay(ctx.now()));
  return r?.s ?? 0;
}

export async function capUsd(ctx: Ctx): Promise<number | null> {
  return getGlobal<number>(ctx, 'spend.daily_cap_usd');
}

/** An unset cap counts as $0: paid calls stay off until you set one. */
export async function capReached(ctx: Ctx): Promise<boolean> {
  const cap = await capUsd(ctx);
  if (cap == null) return true;
  return (await spentToday(ctx)) >= cap;
}

export const RUNNER_FRESH_MS = 90_000;

export async function runnerStatus(ctx: Ctx): Promise<{ online: boolean; limited: boolean; last: number | null; limitedUntil: number | null; limits: Record<string, unknown> | null }> {
  const r = await first<{ last_heartbeat_at: number | null; limited_until: number | null; limits: string | null }>(ctx,
    'SELECT last_heartbeat_at, limited_until, limits FROM runners ORDER BY last_heartbeat_at DESC LIMIT 1');
  const now = ctx.now();
  const online = !!r?.last_heartbeat_at && now - r.last_heartbeat_at < RUNNER_FRESH_MS;
  return { online, limited: !!r?.limited_until && r.limited_until > now, last: r?.last_heartbeat_at ?? null, limitedUntil: r?.limited_until ?? null,
    limits: parseJson<Record<string, unknown> | null>(r?.limits, null) };
}

export function keyIsSet(ctx: Ctx, provider: ProviderId): boolean {
  const k = PROVIDERS[provider].key;
  if (!k || ctx.fake) return true;
  return !!(ctx.env as unknown as Record<string, string | undefined>)[k];
}

export async function providerPlan(ctx: Ctx, agentId: string): Promise<PlanEntry[]> {
  const list = await agentProviders(ctx, agentId);
  const localOn = !!(await getGlobal<boolean>(ctx, 'local.enabled'));
  let runner: Awaited<ReturnType<typeof runnerStatus>> | null = null;
  let cap: boolean | null = null;
  const out: PlanEntry[] = [];
  for (const e of list) {
    const paid = PROVIDERS[e.provider].paid;
    const row = e.model ? await getModel(ctx, e.provider, e.model) : null;
    let reason: Unavailable | null = null;
    if (!e.model || !row) reason = 'no_model';
    else if (row.retired_at) reason = 'retired';
    else if (e.provider === 'claude-local') {
      if (!localOn) reason = 'local_off';
      else {
        runner ??= await runnerStatus(ctx);
        reason = !runner.online ? 'offline' : runner.limited ? 'limited' : null;
      }
    } else if (!keyIsSet(ctx, e.provider)) reason = 'no_key';
    else if (paid) {
      cap ??= await capReached(ctx);
      if (cap) reason = 'spend_cap';
    }
    out.push({ provider: e.provider, model: e.model, row, paid, available: reason == null, reason });
  }
  return out;
}

export interface Readiness { status: 'ready' | 'deferred'; reason: string | null }

/** Can a job start now? A job that can wait holds out for an offline preferred PC until its deadline. */
export async function readiness(ctx: Ctx, agentId: string, usesModel: boolean, patience: Patience, deadline: number | null): Promise<Readiness> {
  if (!usesModel) return { status: 'ready', reason: null };
  const plan = await providerPlan(ctx, agentId);
  const chosen = plan.filter(e => e.row && !e.row.retired_at);
  if (!chosen.length) return { status: 'deferred', reason: 'no_model' };
  const preferred = chosen[0];
  if (patience === 'can_wait' && preferred.provider === 'claude-local' && (preferred.reason === 'offline' || preferred.reason === 'limited')
      && deadline != null && ctx.now() < deadline) {
    return { status: 'deferred', reason: 'provider_offline' };
  }
  if (plan.some(e => e.available)) return { status: 'ready', reason: null };
  if (plan.some(e => e.reason === 'spend_cap')) return { status: 'deferred', reason: 'spend_cap' };
  if (plan.some(e => e.reason === 'offline' || e.reason === 'limited')) return { status: 'deferred', reason: 'provider_offline' };
  return { status: 'deferred', reason: 'no_model' };
}
