// The engine is the only writer of where things are: carriers, trips, agents
// and mail status. It runs in the lo-engine queue consumer (one at a time).
// Every wait is a delayed queue message; every handler checks the current
// state first, so a message delivered twice does nothing the second time.

import type { Ctx } from './ctx';
import { kickAt, queueWork } from './ctx';
import { all, first, placeholders, Tx } from './db';
import { planJob, reevaluate, raiseSpendNotice, type JobDb } from './jobs/create';
import { createMail, mailUnit, markHandledIn, type MailDb } from './mail';
import { heldPush, openProblemIn, pushOrHold, raiseNotice, resolveProblemsIn, routinePush } from './notify';
import { CHIEF_TRAY, HQ, MY_TRAY } from './registry';
import { z } from 'zod';
import { getSetting, numberSetting, putSetting } from './settings';
import { iso } from './time';
import { parseJson, UserError } from './util';
import type { EngineBody } from './env';
import { demoStep } from './demo';
import { ensureSynced } from './sync';

export interface AgentDb {
  id: string; unit_id: string; name: string; kind: string; state: 'working' | 'resting'; place_id: string | null; trip_id: string | null;
  attention: 'none' | 'needs_you' | 'error'; current_job_id: string | null; last_rest_place: string | null; active: number;
}
export interface CarrierDb { id: string; state: 'idle' | 'collecting' | 'carrying'; place_id: string | null; trip_id: string | null; active: number }
export interface TripDb {
  id: string; subject_kind: 'agent' | 'carrier'; subject_id: string; from_place: string; to_place: string; start_at: number; arrive_at: number;
  arrived_at: number | null; purpose: string; meta: string | null; turned_from: string | null; turned_at: number | null; status: string;
}

export function tripView(t: TripDb) {
  return {
    id: t.id, from: t.from_place, to: t.to_place, start: iso(t.start_at), arrival: iso(t.arrive_at), purpose: t.purpose,
    ...(t.turned_from ? { turned_back: { from_trip: t.turned_from, at_fraction: t.turned_at } } : {}),
  };
}

/**
 * `synced`: the caller already checked the registry recently (the Engine
 * Durable Object does it at most once a minute; a deploy restarts it, and
 * every web request checks too).
 */
export async function handleEngine(ctx: Ctx, body: EngineBody, opts: { synced?: boolean } = {}): Promise<void> {
  // A fresh object per message, so settings read once here are never reused by a later message.
  ctx = { ...ctx };
  if (!opts.synced) await ensureSynced(ctx);
  switch (body.t) {
    case 'dispatch': return dispatch(ctx);
    case 'arrive': return arrive(ctx, body.trip);
    case 'wake': return wake(ctx, body.agent);
    case 'job_done': return jobDone(ctx, body.job);
    case 'job_paused': return jobPaused(ctx, body.job);
    case 'reeval': { for (const a of await reevaluate(ctx)) await wake(ctx, a); return; }
    case 'push': return heldPush(ctx, body.kind, body.ref);
    case 'demo': return demoStep(ctx, body.step);
  }
}

/* ---------------- trips ---------------- */

function addTrip(tx: Tx, kind: 'agent' | 'carrier', subject: string, from: string, to: string, ms: number, purpose: string,
  meta: Record<string, unknown> | null = null, turned: { from: string; at: number } | null = null): TripDb {
  const ctx = tx.ctx;
  const now = ctx.now();
  const t: TripDb = {
    id: crypto.randomUUID(), subject_kind: kind, subject_id: subject, from_place: from, to_place: to, start_at: now,
    arrive_at: now + Math.max(250, Math.round(ms)), arrived_at: null, purpose, meta: meta ? JSON.stringify(meta) : null,
    turned_from: turned?.from ?? null, turned_at: turned?.at ?? null, status: 'active',
  };
  tx.run(`INSERT INTO trips (id, subject_kind, subject_id, from_place, to_place, start_at, arrive_at, purpose, meta, turned_from, turned_at, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    t.id, kind, subject, from, to, t.start_at, t.arrive_at, purpose, t.meta, t.turned_from, t.turned_at);
  tx.onCommit(() => kickAt(ctx, t.arrive_at, { t: 'arrive', trip: t.id }));
  return t;
}

/** Travel times, read at most once per engine message. */
const travel = new WeakMap<Ctx, Map<string, Promise<number>>>();
function travelSetting(ctx: Ctx, key: string): Promise<number> {
  let m = travel.get(ctx);
  if (!m) travel.set(ctx, m = new Map());
  let v = m.get(key);
  if (!v) m.set(key, v = numberSetting(ctx, key));
  return v;
}

/** A leg with both ends in the same place (e.g. inside HQ) is the short leg. */
async function legMs(ctx: Ctx, from: string, to: string): Promise<number> {
  return (await travelSetting(ctx, from === to ? 'travel.hq_leg_seconds' : 'travel.leg_seconds')) * 1000;
}
const walkMs = async (ctx: Ctx): Promise<number> => (await travelSetting(ctx, 'travel.walk_seconds')) * 1000;

async function arrive(ctx: Ctx, tripId: string): Promise<void> {
  const trip = await first<TripDb>(ctx, 'SELECT * FROM trips WHERE id = ?', tripId);
  if (!trip || trip.status !== 'active') return;
  if (ctx.now() < trip.arrive_at - 300) { await kickAt(ctx, trip.arrive_at, { t: 'arrive', trip: tripId }); return; }
  if (trip.subject_kind === 'carrier') await carrierArrive(ctx, trip);
  else await agentArrive(ctx, trip);
}

/* ---------------- carriers ---------------- */

const URGENCY_RANK = "MAX(CASE urgency WHEN 'urgent' THEN 2 WHEN 'normal' THEN 1 ELSE 0 END)";

interface Group { from_tray: string; to_tray: string }

/** Waiting mail grouped by tray pair: urgent first, then oldest. Skips pairs a carrier is already collecting. */
async function waitingGroups(ctx: Ctx, excludeTrip?: string): Promise<Group[]> {
  const groups = await all<Group>(ctx, `SELECT from_tray, to_tray, ${URGENCY_RANK} AS u, MIN(created_at) AS oldest FROM mail
    WHERE status = 'waiting' GROUP BY from_tray, to_tray ORDER BY u DESC, oldest ASC`);
  if (!groups.length) return [];
  const taken = new Set((await all<{ id: string; meta: string }>(ctx,
    "SELECT id, meta FROM trips WHERE subject_kind = 'carrier' AND status = 'active' AND purpose = 'collect'"))
    .filter(t => t.id !== excludeTrip).map(t => { const m = parseJson<Group>(t.meta, { from_tray: '', to_tray: '' }); return `${m.from_tray}|${m.to_tray}`; }));
  return groups.filter(g => !taken.has(`${g.from_tray}|${g.to_tray}`));
}

export async function dispatch(ctx: Ctx): Promise<void> {
  const groups = await waitingGroups(ctx);
  if (!groups.length) return;
  const idle = await all<CarrierDb>(ctx, "SELECT * FROM carriers WHERE active = 1 AND state = 'idle' AND trip_id IS NULL AND place_id = 'hq' ORDER BY id");
  if (!idle.length) return;
  const tx = new Tx(ctx);
  for (let i = 0; i < Math.min(groups.length, idle.length); i++) await startCollect(tx, ctx, idle[i].id, 'hq', groups[i]);
  await tx.commit();
}

async function startCollect(tx: Tx, ctx: Ctx, carrier: string, from: string, g: Group): Promise<void> {
  const ids = (await all<{ id: string }>(ctx, "SELECT id FROM mail WHERE status = 'waiting' AND from_tray = ? AND to_tray = ? ORDER BY created_at",
    g.from_tray, g.to_tray)).map(r => r.id);
  const to = ctx.reg.trayPlace(g.from_tray);
  const trip = addTrip(tx, 'carrier', carrier, from, to, await legMs(ctx, from, to), 'collect', { ...g });
  tx.run("UPDATE carriers SET state = 'collecting', place_id = NULL, trip_id = ? WHERE id = ?", trip.id, carrier);
  tx.event('carrier.alerted', { carrier, tray: g.from_tray, to_tray: g.to_tray, mail: ids }, { subject: carrier, unit: ctx.reg.unitOfTray(g.from_tray) });
  tx.event('carrier.moved', { carrier, state: 'collecting', trip: tripView(trip) }, { subject: carrier });
}

async function carrierArrive(ctx: Ctx, trip: TripDb): Promise<void> {
  const now = ctx.now();
  const carrier = trip.subject_id;
  const meta = parseJson<Group>(trip.meta, { from_tray: '', to_tray: '' });
  const tx = new Tx(ctx);
  tx.run("UPDATE trips SET status = 'arrived', arrived_at = ? WHERE id = ? AND status = 'active'", now, trip.id);
  tx.event('carrier.arrived', { carrier, place: trip.to_place, purpose: trip.purpose, trip: trip.id, late_ms: now - trip.arrive_at }, { subject: carrier });

  if (trip.purpose === 'collect') {
    const mail = await all<{ id: string }>(ctx, "SELECT id FROM mail WHERE status = 'waiting' AND from_tray = ? AND to_tray = ? ORDER BY created_at",
      meta.from_tray, meta.to_tray);
    if (!mail.length) {
      await nextOrReturn(tx, ctx, carrier, trip.to_place, trip.id);
    } else {
      const ids = mail.map(m => m.id);
      const dest = ctx.reg.trayPlace(meta.to_tray);
      const t2 = addTrip(tx, 'carrier', carrier, trip.to_place, dest, await legMs(ctx, trip.to_place, dest), 'deliver', { ...meta });
      tx.run(`UPDATE mail SET status = 'in_transit', carrier_id = ?, trip_id = ?, picked_up_at = ? WHERE status = 'waiting' AND id IN (${placeholders(ids.length)})`,
        carrier, t2.id, now, ...ids);
      tx.run("UPDATE carriers SET state = 'carrying', place_id = NULL, trip_id = ? WHERE id = ?", t2.id, carrier);
      tx.event('mail.picked_up', { carrier, tray: meta.from_tray, to_tray: meta.to_tray, mail: ids, trip: tripView(t2) },
        { subject: carrier, unit: ctx.reg.unitOfTray(meta.from_tray) });
      tx.event('carrier.moved', { carrier, state: 'carrying', trip: tripView(t2) }, { subject: carrier });
    }
  } else if (trip.purpose === 'deliver') {
    const mails = await all<MailDb>(ctx, "SELECT * FROM mail WHERE trip_id = ? AND status = 'in_transit'", trip.id);
    tx.run("UPDATE mail SET status = 'delivered', delivered_at = ? WHERE trip_id = ? AND status = 'in_transit'", now, trip.id);
    for (const m of mails) {
      tx.event('mail.delivered', {
        mail: m.id, carrier, from_tray: m.from_tray, to_tray: m.to_tray, subject: m.subject, kind: m.kind, urgency: m.urgency, thread: m.thread_id,
      }, { subject: m.id, unit: mailUnit(ctx, m) });
    }
    await deliveryEffects(tx, ctx, mails.map(m => ({ ...m, status: 'delivered' as const, delivered_at: now })));
    await nextOrReturn(tx, ctx, carrier, trip.to_place, trip.id);
  } else {
    tx.run("UPDATE carriers SET state = 'idle', trip_id = NULL, place_id = ? WHERE id = ?", trip.to_place, carrier);
    tx.onCommit(() => dispatch(ctx));
  }
  await tx.commit();
}

/** After delivering: straight to the next waiting pickup, or back to HQ. */
async function nextOrReturn(tx: Tx, ctx: Ctx, carrier: string, here: string, excludeTrip: string): Promise<void> {
  const active = await first<{ active: number }>(ctx, 'SELECT active FROM carriers WHERE id = ?', carrier);
  const groups = active?.active ? await waitingGroups(ctx, excludeTrip) : [];
  if (groups.length) { await startCollect(tx, ctx, carrier, here, groups[0]); return; }
  if (here === 'hq') {
    tx.run("UPDATE carriers SET state = 'idle', trip_id = NULL, place_id = 'hq' WHERE id = ?", carrier);
    tx.event('carrier.moved', { carrier, state: 'idle', place: 'hq' }, { subject: carrier });
    return;
  }
  const t = addTrip(tx, 'carrier', carrier, here, 'hq', await legMs(ctx, here, 'hq'), 'return');
  tx.run("UPDATE carriers SET state = 'idle', place_id = NULL, trip_id = ? WHERE id = ?", t.id, carrier);
  tx.event('carrier.moved', { carrier, state: 'idle', trip: tripView(t) }, { subject: carrier });
}

/** What arrival means: a job for the unit, routing for the chief, or a notice to me. */
async function deliveryEffects(tx: Tx, ctx: Ctx, mails: MailDb[]): Promise<void> {
  for (const m of mails) {
    const meta = parseJson<Record<string, unknown> | null>(m.meta, null);
    if (m.to_tray === MY_TRAY) {
      tx.onCommit(async () => {
        if (m.urgency === 'urgent') await pushOrHold(ctx, 'urgent', m.id, { title: 'Urgent', body: m.subject, tag: `mail-${m.id}`, url: '/' });
        else if (m.push === 'routine') await routinePush(ctx, m.id);
        await refreshAttention(ctx);
      });
      continue;
    }
    if (m.to_tray === CHIEF_TRAY) {
      if (meta?.purpose === 'brief_line') {
        const files = (await all<{ file_id: string }>(ctx, 'SELECT file_id FROM mail_files WHERE mail_id = ?', m.id)).map(f => f.file_id);
        markHandledIn(tx, m, null, files);
        continue;
      }
      (await planJob(ctx, { unit: HQ, type: 'route', input: { mail: m.id }, key: `mail:${m.id}`, originMail: m.id })).apply(tx);
      continue;
    }
    const unit = ctx.reg.unitOfTray(m.to_tray);
    if (!unit || !ctx.reg.hasTray(unit)) {
      openProblemIn(tx, { kind: 'mail_undeliverable', refKind: 'mail', refId: m.id, message: `Mail "${m.subject}" reached a unit that no longer exists.` });
      continue;
    }
    const isBrief = meta?.purpose === 'brief_request';
    (await planJob(ctx, {
      unit, type: isBrief ? 'brief_line' : 'handle_mail', input: { mail: m.id, ...(isBrief ? { day: meta?.day } : {}) },
      key: `mail:${m.id}`, originMail: m.id, deadline: isBrief && typeof meta?.due === 'number' ? meta.due : null,
    })).apply(tx);
  }
}

/* ---------------- agents ---------------- */

async function agentRow(ctx: Ctx, id: string): Promise<AgentDb | null> {
  return first<AgentDb>(ctx, 'SELECT * FROM agents WHERE id = ?', id);
}

async function nextReadyJob(ctx: Ctx, agentId: string, except?: string): Promise<JobDb | null> {
  return first<JobDb>(ctx, `SELECT * FROM jobs WHERE agent_id = ? AND status = 'ready' AND id != ?
    ORDER BY CASE patience WHEN 'now' THEN 0 ELSE 1 END, created_at LIMIT 1`, agentId, except ?? '');
}

function startJobIn(tx: Tx, ctx: Ctx, a: AgentDb, job: JobDb): void {
  tx.run("UPDATE jobs SET status = 'running', started_at = ?, outcome = NULL WHERE id = ? AND status = 'ready'", ctx.now(), job.id);
  tx.run("UPDATE agents SET current_job_id = ?, state = 'working' WHERE id = ?", job.id, a.id);
  tx.event('job.started', { job: job.id, agent: a.id, type: job.type, label: job.label, patience: job.patience, mail: job.origin_mail_id },
    { unit: a.unit_id, agent: a.id, subject: job.id });
  tx.onCommit(() => queueWork(ctx, job.id));
}

/** Picks the rest place with the fewest agents at it or heading to it, avoiding the last one when tied. */
async function chooseRest(ctx: Ctx, a: AgentDb): Promise<string> {
  const rests = ctx.reg.restPlaces().map(p => p.id);
  const rows = await all<{ p: string; n: number }>(ctx, `SELECT COALESCE(t.to_place, a.place_id) AS p, COUNT(*) AS n FROM agents a
    LEFT JOIN trips t ON a.trip_id = t.id WHERE a.active = 1 AND a.state = 'resting' AND a.id != ? GROUP BY p`, a.id);
  const count = (p: string) => rows.find(r => r.p === p)?.n ?? 0;
  const min = Math.min(...rests.map(count));
  let best = rests.filter(p => count(p) === min);
  if (best.length > 1 && a.last_rest_place) best = best.filter(p => p !== a.last_rest_place);
  return best[Math.floor(Math.random() * best.length)];
}

/** The agent's "Rests when idle" setting; its file gives the default (the chief's is off). */
export async function restsWhenIdle(ctx: Ctx, agentId: string): Promise<boolean> {
  const v = await getSetting<boolean>(ctx, `agent:${agentId}`, 'rests_when_idle');
  return typeof v === 'boolean' ? v : ctx.reg.agent(agentId)?.agent.rests ?? true;
}

/** Change it (a new setting row and `setting.changed`); the caller then wakes the agent so it moves. */
export async function putRestsWhenIdle(ctx: Ctx, agentId: string, value: unknown): Promise<void> {
  const found = ctx.reg.agent(agentId);
  if (!found) throw new UserError('There is no such agent.', 404);
  await putSetting(ctx, { scope: `agent:${agentId}`, key: 'rests_when_idle', value }, z.boolean(), `${found.agent.name}: rests when idle`);
}

/**
 * Nothing to do: off to a rest place. An agent whose "Rests when idle" is off
 * rests at its desk instead (walking back to it if it is elsewhere).
 */
async function goRestIn(tx: Tx, ctx: Ctx, a: AgentDb, from: string): Promise<void> {
  if (!(await restsWhenIdle(ctx, a.id))) {
    const home = ctx.reg.homeOf(a.id);
    if (from === home) {
      tx.run("UPDATE agents SET state = 'resting', place_id = ?, trip_id = NULL, current_job_id = NULL WHERE id = ?", home, a.id);
      if (a.state !== 'resting' || a.place_id !== home || a.trip_id) tx.event('agent.moved', { agent: a.id, state: 'resting', place: home }, { unit: a.unit_id, agent: a.id });
      return;
    }
    const t = addTrip(tx, 'agent', a.id, from, home, await walkMs(ctx), 'to_home');
    tx.run("UPDATE agents SET state = 'resting', place_id = NULL, trip_id = ?, current_job_id = NULL WHERE id = ?", t.id, a.id);
    tx.event('agent.moved', { agent: a.id, state: 'resting', trip: tripView(t) }, { unit: a.unit_id, agent: a.id });
    return;
  }
  const rest = await chooseRest(ctx, a);
  const t = addTrip(tx, 'agent', a.id, from, rest, await walkMs(ctx), 'to_rest');
  tx.run("UPDATE agents SET state = 'resting', place_id = NULL, trip_id = ?, last_rest_place = ?, current_job_id = NULL WHERE id = ?", t.id, rest, a.id);
  tx.event('agent.moved', { agent: a.id, state: 'resting', trip: tripView(t) }, { unit: a.unit_id, agent: a.id });
}

/**
 * A job is ready for this agent. If it is resting, it is called over the
 * announcement system where it rests and walks back; work starts on arrival.
 */
export async function wake(ctx: Ctx, agentId: string): Promise<void> {
  const a = await agentRow(ctx, agentId);
  if (!a || !a.active || a.current_job_id) return;
  const job = await nextReadyJob(ctx, agentId);
  const home = ctx.reg.homeOf(agentId);
  const atHome = !a.trip_id && a.place_id === home;
  const tx = new Tx(ctx);
  if (!job) {
    // At its desk: rest (or stay, if it rests there). Resting elsewhere with "Rests when idle" now off: walk back.
    if (atHome || (!a.trip_id && a.state === 'resting' && !(await restsWhenIdle(ctx, a.id)))) { await goRestIn(tx, ctx, a, a.place_id ?? home); await tx.commit(); }
    return;
  }
  if (atHome) { startJobIn(tx, ctx, a, job); await tx.commit(); return; }
  if (a.state !== 'resting') return; // Already walking home; the job starts on arrival.
  const walk = await walkMs(ctx);
  if (a.trip_id) {
    // Already walking back to its desk to rest there: no call needed; the job starts on arrival.
    const cur = await first<TripDb>(ctx, 'SELECT * FROM trips WHERE id = ?', a.trip_id);
    if (cur?.status === 'active' && cur.to_place === home) {
      tx.run("UPDATE agents SET state = 'working' WHERE id = ?", a.id);
      tx.event('agent.moved', { agent: a.id, state: 'working', trip: tripView(cur) }, { unit: a.unit_id, agent: a.id });
      await tx.commit();
      return;
    }
  }
  if (!a.trip_id) {
    tx.event('agent.called', { agent: a.id, place: a.place_id, job: job.id, label: job.label }, { unit: a.unit_id, agent: a.id });
    const t = addTrip(tx, 'agent', a.id, a.place_id ?? home, home, walk, 'to_home');
    tx.run("UPDATE agents SET state = 'working', place_id = NULL, trip_id = ? WHERE id = ?", t.id, a.id);
    tx.event('agent.moved', { agent: a.id, state: 'working', trip: tripView(t) }, { unit: a.unit_id, agent: a.id });
  } else {
    // Called while still walking to a rest place: turn back from where it is.
    const cur = await first<TripDb>(ctx, 'SELECT * FROM trips WHERE id = ?', a.trip_id);
    if (!cur || cur.status !== 'active') return;
    const now = ctx.now();
    const elapsed = Math.max(0, now - cur.start_at);
    const fraction = Math.min(1, elapsed / Math.max(1, cur.arrive_at - cur.start_at));
    tx.run("UPDATE trips SET status = 'cancelled' WHERE id = ?", cur.id);
    tx.event('agent.called', { agent: a.id, place: cur.to_place, job: job.id, label: job.label, turned_back: true }, { unit: a.unit_id, agent: a.id });
    const t = addTrip(tx, 'agent', a.id, cur.to_place, home, elapsed, 'to_home', null, { from: cur.id, at: fraction });
    tx.run("UPDATE agents SET state = 'working', place_id = NULL, trip_id = ? WHERE id = ?", t.id, a.id);
    tx.event('agent.moved', { agent: a.id, state: 'working', trip: tripView(t) }, { unit: a.unit_id, agent: a.id });
  }
  await tx.commit();
}

async function agentArrive(ctx: Ctx, trip: TripDb): Promise<void> {
  const a = await agentRow(ctx, trip.subject_id);
  if (!a) return;
  const now = ctx.now();
  const tx = new Tx(ctx);
  tx.run("UPDATE trips SET status = 'arrived', arrived_at = ? WHERE id = ? AND status = 'active'", now, trip.id);
  tx.run('UPDATE agents SET place_id = ?, trip_id = NULL WHERE id = ? AND trip_id = ?', trip.to_place, a.id, trip.id);
  tx.event('agent.arrived', { agent: a.id, place: trip.to_place, state: a.state, late_ms: now - trip.arrive_at }, { unit: a.unit_id, agent: a.id });
  if (trip.purpose === 'to_home') {
    const job = a.active ? await nextReadyJob(ctx, a.id) : null;
    if (job) startJobIn(tx, ctx, a, job);
    else await goRestIn(tx, ctx, a, trip.to_place);
  } else if (trip.purpose === 'to_rest' && a.state === 'resting' && !(await restsWhenIdle(ctx, a.id))) {
    // "Rests when idle" was turned off on the way: back to the desk.
    await goRestIn(tx, ctx, { ...a, place_id: trip.to_place, trip_id: null }, trip.to_place);
  }
  await tx.commit();
}

/* ---------------- jobs ending ---------------- */

async function jobDone(ctx: Ctx, jobId: string): Promise<void> {
  const job = await first<JobDb>(ctx, 'SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job || job.status !== 'running') return;
  const a = await agentRow(ctx, job.agent_id);
  const ok = job.outcome === 'done';
  const name = ctx.reg.agent(job.agent_id)?.agent.name ?? job.agent_id;
  const tx = new Tx(ctx);
  tx.run('UPDATE jobs SET status = ?, finished_at = ?, lease_until = NULL WHERE id = ? AND status = ?', ok ? 'done' : 'failed', ctx.now(), job.id, 'running');
  tx.run('UPDATE agents SET current_job_id = NULL WHERE id = ? AND current_job_id = ?', job.agent_id, job.id);
  const refs = { unit: job.unit_id, agent: job.agent_id, subject: job.id };
  if (ok) {
    tx.event('job.finished', { job: job.id, agent: job.agent_id, type: job.type, label: job.label, provider: job.provider, model: job.model }, refs);
    resolveProblemsIn(tx, 'job_failed', job.id);
    if (job.origin_mail_id) {
      const m = await first<MailDb>(ctx, 'SELECT * FROM mail WHERE id = ?', job.origin_mail_id);
      if (m && m.status !== 'handled') {
        const files = (await all<{ file_id: string }>(ctx, 'SELECT file_id FROM mail_files WHERE mail_id = ?', m.id)).map(f => f.file_id);
        markHandledIn(tx, m, null, files);
        if (ctx.source === 'demo' && job.type === 'handle_mail') tx.onCommit(() => demoReply(ctx, job, m));
      }
    }
  } else {
    tx.event('job.failed', { job: job.id, agent: job.agent_id, type: job.type, label: job.label, error: job.error }, refs);
    openProblemIn(tx, { kind: 'job_failed', refKind: 'job', refId: job.id, unit: job.unit_id, message: `${name} could not finish "${job.label ?? job.type}": ${job.error ?? 'unknown error'}` });
  }
  if (a) await nextOrRest(tx, ctx, a, job.id);
  tx.onCommit(() => refreshAttention(ctx));
  await tx.commit();
}

/** No provider could run it now: the job waits (never the problem list) and the agent is free. */
async function jobPaused(ctx: Ctx, jobId: string): Promise<void> {
  const job = await first<JobDb>(ctx, 'SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job || job.status !== 'running') return;
  const a = await agentRow(ctx, job.agent_id);
  const tx = new Tx(ctx);
  tx.run("UPDATE jobs SET status = 'deferred', outcome = NULL, lease_until = NULL WHERE id = ? AND status = 'running'", job.id);
  tx.run('UPDATE agents SET current_job_id = NULL WHERE id = ? AND current_job_id = ?', job.agent_id, job.id);
  tx.event('job.deferred', { job: job.id, reason: job.wait_reason }, { unit: job.unit_id, agent: job.agent_id, subject: job.id });
  if (a) await nextOrRest(tx, ctx, a, job.id);
  if (job.wait_reason === 'spend_cap') tx.onCommit(() => raiseSpendNotice(ctx));
  if (job.wait_reason === 'no_model') {
    const n = ctx.reg.agent(job.agent_id)?.agent.name ?? job.agent_id;
    tx.onCommit(() => raiseNotice(ctx, `no_model:${job.agent_id}`, `${n} has no model it can use, so its jobs are waiting. Choose one in the admin panel.`, { agent: job.agent_id }));
  }
  await tx.commit();
}

async function nextOrRest(tx: Tx, ctx: Ctx, a: AgentDb, finished: string): Promise<void> {
  const home = ctx.reg.homeOf(a.id);
  if (a.trip_id || a.place_id !== home) return;
  const next = a.active ? await nextReadyJob(ctx, a.id, finished) : null;
  if (next) startJobIn(tx, ctx, a, next);
  else await goRestIn(tx, ctx, a, home);
}

/** In demo mode, what I send gets a canned reply. */
async function demoReply(ctx: Ctx, job: JobDb, m: MailDb): Promise<void> {
  const mine = await first(ctx, 'SELECT id FROM mail WHERE thread_id = ? AND from_tray = ?', m.thread_id, MY_TRAY);
  if (!mine) return;
  const replied = await first(ctx, 'SELECT id FROM mail WHERE thread_id = ? AND to_tray = ? AND created_at >= ?', m.thread_id, MY_TRAY, m.created_at);
  if (replied) return;
  await createMail(ctx, {
    fromTray: ctx.reg.trayOfUnit(job.unit_id), toTray: MY_TRAY, kind: 'message', subject: `Re: ${m.subject}`,
    body: 'DEMO: this is a canned reply. In live mode the unit answers for real.', thread: m.thread_id, replyTo: m.id, idemKey: `demo-reply:${m.id}`,
  });
}

/* ---------------- attention ---------------- */

/** needs_you while a unit has action mail waiting on me; error after a failed job until the next success. Error wins. */
export async function refreshAttention(ctx: Ctx): Promise<void> {
  const agents = await all<AgentDb>(ctx, 'SELECT * FROM agents WHERE active = 1');
  const pending = new Set((await all<{ from_tray: string }>(ctx,
    "SELECT DISTINCT from_tray FROM mail WHERE to_tray = ? AND status = 'delivered' AND actions IS NOT NULL", MY_TRAY))
    .map(r => ctx.reg.unitOfTray(r.from_tray)).filter(Boolean) as string[]);
  const last = await all<{ agent_id: string; status: string }>(ctx, `SELECT j.agent_id, j.status FROM jobs j
    WHERE j.status IN ('done','failed') AND j.finished_at = (SELECT MAX(finished_at) FROM jobs k WHERE k.agent_id = j.agent_id AND k.status IN ('done','failed'))`);
  const failed = new Set(last.filter(l => l.status === 'failed').map(l => l.agent_id));
  const tx = new Tx(ctx);
  for (const a of agents) {
    const want = failed.has(a.id) ? 'error' : pending.has(a.unit_id) ? 'needs_you' : 'none';
    if (want !== a.attention) {
      tx.run('UPDATE agents SET attention = ? WHERE id = ?', want, a.id);
      tx.event('agent.attention', { agent: a.id, attention: want, was: a.attention }, { unit: a.unit_id, agent: a.id });
    }
  }
  await tx.commit();
}
