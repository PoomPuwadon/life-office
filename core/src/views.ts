// Read-only views for clients: the whole state, one agent, the brief, the
// activity log, admin status and the setup checklist.

import type { Ctx } from './ctx';
import { all, first, getState, placeholders } from './db';
import { restsWhenIdle, tripView, type AgentDb, type CarrierDb, type TripDb } from './engine';
import { SECRET_NAMES } from './env';
import { serviceSecrets } from './services';
import type { JobDb } from './jobs/create';
import { threadMail } from './mail';
import { agentProviders, getModel, PROVIDERS } from './providers/models';
import { capUsd, keyIsSet, providerPlan, runnerStatus, spentToday } from './providers/plan';
import { CHIEF_TRAY, HQ, MY_TRAY } from './registry';
import { getSetting, GLOBAL, GLOBAL_SETTINGS } from './settings';
import { atRiskAll } from './streaks';
import { bkkDay, iso } from './time';
import { parseJson } from './util';

function location(row: { place_id: string | null; trip_id: string | null }, trips: Map<string, TripDb>) {
  const t = row.trip_id ? trips.get(row.trip_id) : null;
  return t ? { trip: tripView(t) } : { place: row.place_id };
}

export async function stateView(ctx: Ctx) {
  const reg = ctx.reg;
  const [agents, carriers, tripRows, jobs, trayCounts, notices, problems, cursor, spent, cap] = await Promise.all([
    all<AgentDb>(ctx, 'SELECT * FROM agents WHERE active = 1 ORDER BY id'),
    all<CarrierDb>(ctx, 'SELECT * FROM carriers WHERE active = 1 OR trip_id IS NOT NULL ORDER BY id'),
    all<TripDb>(ctx, "SELECT * FROM trips WHERE status = 'active'"),
    all<JobDb>(ctx, "SELECT * FROM jobs WHERE status IN ('running','ready','deferred')"),
    all<{ tray: string; pile: string; n: number }>(ctx, `SELECT to_tray AS tray, 'in' AS pile, COUNT(*) AS n FROM mail WHERE status = 'delivered' GROUP BY to_tray
      UNION ALL SELECT from_tray AS tray, 'out' AS pile, COUNT(*) AS n FROM mail WHERE status = 'waiting' GROUP BY from_tray`),
    all<{ id: string; kind: string; message: string; created_at: number }>(ctx, 'SELECT id, kind, message, created_at FROM notices WHERE cleared_at IS NULL ORDER BY created_at DESC'),
    first<{ n: number }>(ctx, 'SELECT COUNT(*) AS n FROM problems WHERE resolved_at IS NULL'),
    first<{ id: number | null }>(ctx, 'SELECT MAX(id) AS id FROM events'),
    spentToday(ctx),
    capUsd(ctx),
  ]);
  const trips = new Map(tripRows.map(t => [t.id, t]));
  const loads = await all<{ carrier_id: string; trip_id: string; id: string; from_tray: string; to_tray: string }>(ctx,
    "SELECT carrier_id, trip_id, id, from_tray, to_tray FROM mail WHERE status = 'in_transit'");
  const count = (tray: string, pile: string) => trayCounts.find(t => t.tray === tray && t.pile === pile)?.n ?? 0;
  return {
    now: iso(ctx.now()),
    source: ctx.source,
    cursor: cursor?.id ?? 0,
    units: reg.units.map(u => ({
      id: u.id, name: u.name, color: u.color, description: u.description, parent: u.parent, has_tray: u.agents.length > 0,
      agents: u.agents.map(a => a.id), board: reg.board(u.id) ? 'widgets' : 'none', is_hq: u.isHq,
      forms: reg.forms(u.id).map(f => f.id),
    })),
    places: reg.places(),
    agents: agents.map(a => {
      const job = a.current_job_id ? jobs.find(j => j.id === a.current_job_id) : null;
      const def = reg.agent(a.id)?.agent;
      return {
        id: a.id, unit: a.unit_id, name: a.name, kind: a.kind, state: a.state, location: location(a, trips), attention: a.attention,
        home: reg.homeOf(a.id), needs: def?.needs ?? [],
        job: job ? { id: job.id, type: job.type, label: job.label, progress: job.progress } : null,
        waiting: jobs.filter(j => j.agent_id === a.id && j.status !== 'running').length,
      };
    }),
    carriers: carriers.map(c => {
      const t = c.trip_id ? trips.get(c.trip_id) : null;
      const meta = t ? parseJson<{ from_tray?: string; to_tray?: string }>(t.meta, {}) : {};
      const load = loads.filter(m => m.trip_id === c.trip_id);
      return {
        id: c.id, state: c.state, location: location(c, trips), active: !!c.active,
        target: meta.from_tray ? { from_tray: meta.from_tray, to_tray: meta.to_tray } : null,
        load: load.length ? { from_tray: load[0].from_tray, to_tray: load[0].to_tray, mail: load.map(m => m.id) } : null,
      };
    }),
    trays: reg.trays().map(t => ({ id: t, place: reg.trayPlace(t), incoming: count(t, 'in'), outgoing: count(t, 'out') })),
    notices: notices.map(n => ({ ...n, created_at: iso(n.created_at) })),
    problems_open: problems?.n ?? 0,
    spend: { today_usd: spent, cap_usd: cap, capped: cap == null || spent >= cap },
  };
}

export async function agentView(ctx: Ctx, id: string) {
  const a = await first<AgentDb>(ctx, 'SELECT * FROM agents WHERE id = ?', id);
  const def = ctx.reg.agent(id);
  if (!a || !def) return null;
  const trip = a.trip_id ? await first<TripDb>(ctx, 'SELECT * FROM trips WHERE id = ?', a.trip_id) : null;
  const jobs = await all<JobDb>(ctx, 'SELECT * FROM jobs WHERE agent_id = ? ORDER BY created_at DESC LIMIT 30', id);
  const cur = jobs.find(j => j.id === a.current_job_id) ?? null;
  const steps = cur ? await all<{ at: number; tool: string | null; label: string }>(ctx, 'SELECT at, tool, label FROM job_steps WHERE job_id = ? ORDER BY id', cur.id) : [];
  const jobOut = (j: JobDb) => ({
    id: j.id, type: j.type, label: j.label, status: j.status, wait_reason: j.wait_reason, patience: j.patience, provider: j.provider, model: j.model,
    progress: j.progress, error: j.error, created_at: iso(j.created_at), started_at: iso(j.started_at), finished_at: iso(j.finished_at),
    deadline: iso(j.deadline_at), mail: j.origin_mail_id,
  });
  const plan = def.agent.kind === 'llm' ? await providerPlan(ctx, id) : [];
  return {
    agent: {
      id: a.id, unit: a.unit_id, name: a.name, kind: a.kind, state: a.state, attention: a.attention,
      location: trip ? { trip: tripView(trip) } : { place: a.place_id }, home: ctx.reg.homeOf(id),
      needs: def.agent.needs, tools: def.agent.tools, file: def.agent.file, prompt: def.agent.prompt,
      rests_when_idle: await restsWhenIdle(ctx, id),
    },
    job: cur ? { ...jobOut(cur), steps: steps.map(s => ({ ...s, at: iso(s.at) })), tools: [...new Set(steps.map(s => s.tool).filter(Boolean))] } : null,
    queue: jobs.filter(j => ['ready', 'deferred', 'pending'].includes(j.status)).map(jobOut),
    history: jobs.filter(j => ['done', 'failed'].includes(j.status)).map(jobOut),
    providers: (await agentProviders(ctx, id)).map(e => {
      const p = plan.find(x => x.provider === e.provider);
      return { ...e, name: PROVIDERS[e.provider].name, available: p?.available ?? false, reason: p?.reason ?? null };
    }),
  };
}

export async function activityView(ctx: Ctx, q: { since?: number; agent?: string; unit?: string; limit?: number }) {
  const where = ['1 = 1'];
  const params: unknown[] = [];
  if (q.since) { where.push('s.id < ?'); params.push(q.since); }
  if (q.agent) { where.push('j.agent_id = ?'); params.push(q.agent); }
  if (q.unit) { where.push('j.unit_id = ?'); params.push(q.unit); }
  const limit = Math.min(q.limit ?? 100, 500);
  const rows = await all<{ id: number; at: number; tool: string | null; label: string; job_id: string; agent_id: string; unit_id: string; type: string; job_label: string | null }>(ctx,
    `SELECT s.id, s.at, s.tool, s.label, s.job_id, j.agent_id, j.unit_id, j.type, j.label AS job_label FROM job_steps s JOIN jobs j ON j.id = s.job_id
     WHERE ${where.join(' AND ')} ORDER BY s.id DESC LIMIT ${limit}`, ...params);
  return { steps: rows.map(r => ({ ...r, at: iso(r.at) })), cursor: rows.length ? rows[rows.length - 1].id : null };
}

export async function briefView(ctx: Ctx, day = bkkDay(ctx.now())) {
  const b = await first<{ day: string; status: string; thread_id: string; requested_at: number | null; compiled_at: number | null; mail_id: string | null }>(ctx,
    'SELECT * FROM briefs WHERE day = ?', day);
  const time = (await getSetting<string>(ctx, GLOBAL, 'brief.time')) ?? '07:00';
  const units = ctx.reg.trayUnits().filter(u => u.id !== HQ);
  if (!b) return { day, status: 'not_started', time, lines: units.map(u => ({ unit: u.id, name: u.name, text: null })), at_risk: await atRiskAll(ctx), mail_id: null };
  const thread = await threadMail(ctx, b.thread_id);
  const replies = thread.filter(m => m.meta?.purpose === 'brief_line');
  const final = b.mail_id ? thread.find(m => m.id === b.mail_id) : null;
  return {
    day, status: b.status, time, requested_at: iso(b.requested_at), compiled_at: iso(b.compiled_at), mail_id: b.mail_id,
    lines: units.map(u => {
      const r = replies.find(m => m.from_tray === `unit:${u.id}`);
      return { unit: u.id, name: u.name, text: r ? r.body : null, status: r?.status ?? null };
    }),
    at_risk: (final?.meta?.at_risk as unknown[]) ?? await atRiskAll(ctx),
    body: final?.body ?? null,
  };
}

export async function trayView(ctx: Ctx, tray: string) {
  const incoming = await all<{ id: string }>(ctx, "SELECT id FROM mail WHERE to_tray = ? AND status = 'delivered' ORDER BY delivered_at DESC LIMIT 200", tray);
  const outgoing = await all<{ id: string }>(ctx, "SELECT id FROM mail WHERE from_tray = ? AND status = 'waiting' ORDER BY created_at LIMIT 200", tray);
  return { incoming: incoming.map(r => r.id), outgoing: outgoing.map(r => r.id) };
}

export async function adminStatus(ctx: Ctx, identity: string | null) {
  const runner = await runnerStatus(ctx);
  const late = await all<{ late: number }>(ctx, `SELECT (arrived_at - arrive_at) AS late FROM trips WHERE arrived_at IS NOT NULL ORDER BY arrived_at DESC LIMIT 100`);
  const sorted = late.map(l => Math.max(0, l.late)).sort((a, b) => a - b);
  const pick = (q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);
  const month = bkkDay(ctx.now()).slice(0, 7);
  const monthSpend = await first<{ s: number | null }>(ctx, 'SELECT SUM(cost_usd) AS s FROM usage WHERE day LIKE ?', `${month}%`);
  const env = ctx.env as unknown as Record<string, string | undefined>;
  return {
    identity,
    source: ctx.source,
    /** Every model call goes to the fake provider (demo, or local development). */
    fake: ctx.fake,
    runner: { online: runner.online, last_heartbeat: iso(runner.last), limited_until: iso(runner.limitedUntil), limits: runner.limits },
    spend: { today_usd: await spentToday(ctx), month_usd: monthSpend?.s ?? 0, cap_usd: await capUsd(ctx) },
    problems_open: (await first<{ n: number }>(ctx, 'SELECT COUNT(*) AS n FROM problems WHERE resolved_at IS NULL'))?.n ?? 0,
    trips: { late_ms_p95: pick(0.95), late_ms_max: sorted.length ? sorted[sorted.length - 1] : null, sample: sorted.length },
    cron_last_run: iso(Number(await getState(ctx, 'cron_last_run')) || null),
    registry: { hash: ctx.reg.hash, synced_at: iso(Number(await getState(ctx, 'registry_synced_at')) || null), units: ctx.reg.units.map(u => ({ id: u.id, name: u.name, folder: u.folder, agents: u.agents.length })) },
    secrets: Object.fromEntries(SECRET_NAMES.map(n => [n, !!env[n]])),
    services: serviceSecrets(ctx),
    machine_url: ctx.env.MACHINE_URL || null,
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, key: p.key, key_set: keyIsSet({ ...ctx, fake: false }, id as keyof typeof PROVIDERS), paid: p.paid })),
  };
}

/** Everything only I can enter, and whether it is done. Built from definitions, so new units appear here by themselves. */
export async function setupView(ctx: Ctx) {
  const items: { group: string; unit: string | null; key: string; label: string; done: boolean; value: unknown; go: string }[] = [];
  for (const d of GLOBAL_SETTINGS.filter(d => d.setup)) {
    const v = await getSetting(ctx, GLOBAL, d.key);
    items.push({ group: d.group === 'spending' ? 'Spending' : 'Office', unit: null, key: d.key, label: d.label, done: v != null, value: v, go: `${d.group}:${d.key}` });
  }
  for (const { agent, unit } of ctx.reg.agents()) {
    if (agent.kind !== 'llm') continue;
    const list = await agentProviders(ctx, agent.id);
    const chosen = [];
    for (const e of list) if (e.model) { const m = await getModel(ctx, e.provider, e.model); if (m && !m.retired_at) chosen.push(m.name); }
    items.push({ group: 'Agents and models', unit: unit.id, key: agent.id, label: agent.name, done: chosen.length > 0, value: chosen.join(', ') || null, go: `agents:${agent.id}` });
  }
  const month = bkkDay(ctx.now()).slice(0, 7);
  for (const u of ctx.reg.units) {
    for (const d of ctx.reg.settings(u.id).filter(d => d.setup)) {
      const v = await getSetting(ctx, u.id, d.key, d.perPeriod ? { period: month } : {});
      items.push({ group: u.name, unit: u.id, key: d.key, label: d.perPeriod ? `${d.label} for ${month}` : d.label, done: v != null, value: v, go: `units:${u.id}:${d.key}` });
    }
  }
  const devices = await first<{ n: number }>(ctx, 'SELECT COUNT(*) AS n FROM push_subscriptions');
  items.push({ group: 'Notifications', unit: null, key: 'push', label: 'A device that gets pushes', done: (devices?.n ?? 0) > 0, value: devices?.n ?? 0, go: 'notify:devices' });
  return { items, done: items.filter(i => i.done).length, total: items.length };
}

export async function mailList(ctx: Ctx, q: { tray?: string; status?: string; pile?: string; thread?: string; limit?: number; before?: number }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.tray && q.pile === 'outgoing') { where.push('from_tray = ?'); params.push(q.tray); }
  else if (q.tray && q.pile === 'incoming') { where.push('to_tray = ?'); params.push(q.tray); }
  else if (q.tray) { where.push('(to_tray = ? OR from_tray = ?)'); params.push(q.tray, q.tray); }
  if (q.status) { const st = q.status.split(','); where.push(`status IN (${placeholders(st.length)})`); params.push(...st); }
  if (q.thread) { where.push('thread_id = ?'); params.push(q.thread); }
  if (q.before) { where.push('created_at < ?'); params.push(q.before); }
  const limit = Math.min(q.limit ?? 100, 500);
  return all<{ id: string }>(ctx, `SELECT id FROM mail ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${limit}`, ...params);
}

export const TRAYS = { MY_TRAY, CHIEF_TRAY };
