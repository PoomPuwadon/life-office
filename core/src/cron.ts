// The once-a-minute tick (a Cron Trigger). Triggers are not jobs and never call
// an agent themselves: when one finds work, it creates a job. The tick also
// sweeps for anything a lost queue message could have left stuck.

import type { Ctx } from './ctx';
import { kick, queueWork } from './ctx';
import { all, emit, first, getState, once, run, setState, Tx } from './db';
import { refreshAttention } from './engine';
import { createJob } from './jobs/create';
import { clearNotice, openProblem, resolveProblems } from './notify';
import { capReached, runnerStatus } from './providers/plan';
import { HQ } from './registry';
import { getSetting, numberSetting } from './settings';
import { recomputeAll } from './streaks';
import { ensureSynced } from './sync';
import { atClock, bkkDay, weekday, WEEKDAYS } from './time';
import { inputCtx } from './unitctx';

export async function tick(ctx: Ctx): Promise<void> {
  await ensureSynced(ctx);
  const now = ctx.now();
  const today = bkkDay(now);
  const steps: [string, () => Promise<unknown>][] = [
    ['new day', () => newDay(ctx, today)],
    ['schedules', () => schedules(ctx, now, today)],
    ['triggers', () => triggers(ctx, now)],
    ['brief', () => briefTick(ctx, now, today)],
    ['stuck mail', () => stuckMail(ctx, now)],
    ['sweep', () => sweep(ctx, now)],
    ['runner', () => runnerGone(ctx)],
    ['attention', () => refreshAttention(ctx)],
    ['reeval', () => kick(ctx, { t: 'reeval' })],
  ];
  for (const [name, fn] of steps) {
    try { await fn(); } catch (e) { console.error(`tick step "${name}" failed`, e); }
  }
  await run(ctx, "INSERT INTO system_state (key, value, updated_at) VALUES ('cron_last_run', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", String(now), now);
}

async function newDay(ctx: Ctx, today: string): Promise<void> {
  if (!(await once(ctx, `day:${today}`))) return;
  await recomputeAll(ctx); // Closes yesterday, last week and last month for every streak.
  if (!(await capReached(ctx))) await clearNotice(ctx, 'spend_cap');
}

function dueToday(on: string | number | undefined, today: string): boolean {
  if (on == null || on === 'daily') return true;
  if (typeof on === 'number') return Number(today.slice(8, 10)) === on;
  const i = WEEKDAYS.indexOf(String(on).toLowerCase().slice(0, 3));
  return i < 0 ? true : weekday(today) === i;
}

/** Scheduled jobs from each unit's department.yaml. A job key per day keeps each to once a day. */
async function schedules(ctx: Ctx, now: number, today: string): Promise<void> {
  for (const u of ctx.reg.units) {
    for (const s of u.schedule) {
      const on = s.on_setting ? await getSetting<string>(ctx, u.id, s.on_setting) : s.on;
      if (s.on_setting && !on) continue; // The day is a setting with no value yet.
      if (!dueToday(on ?? undefined, today)) continue;
      const at = s.at ?? (s.at_setting ? await getSetting<string>(ctx, u.id, s.at_setting) : null);
      if (!at || now < atClock(today, at)) continue;
      try {
        await createJob(ctx, { unit: u.id, type: s.job, input: { day: today }, key: `schedule:${s.job}:${today}` });
      } catch (e) {
        await openProblem(ctx, { kind: 'schedule_failed', refId: `${u.id}:${s.job}:${today}`, unit: u.id, message: `The ${s.job} schedule in ${u.name} could not start: ${e instanceof Error ? e.message : e}` });
      }
    }
  }
}

async function triggers(ctx: Ctx, now: number): Promise<void> {
  for (const { unit, trigger } of ctx.reg.triggers()) {
    const every = Math.max(1, trigger.everyMinutes);
    const slot = Math.floor(now / (every * 60_000));
    if (!(await once(ctx, `trigger:${unit.id}:${trigger.id}:${slot}`))) continue;
    try {
      await trigger.run(inputCtx(ctx, unit.id, `trigger:${trigger.id}:${slot}`));
      await resolveProblems(ctx, 'trigger_failed', `${unit.id}:${trigger.id}`);
    } catch (e) {
      await openProblem(ctx, { kind: 'trigger_failed', refId: `${unit.id}:${trigger.id}`, unit: unit.id, message: `${unit.name}: ${trigger.id} failed: ${e instanceof Error ? e.message : e}` });
    }
  }
}

/** The daily brief: the chief asks every unit, then compiles the replies at brief time. */
async function briefTick(ctx: Ctx, now: number, today: string): Promise<void> {
  if (!ctx.reg.unit(HQ)) return;
  const time = (await getSetting<string>(ctx, 'global', 'brief.time')) ?? '07:00';
  const brief = atClock(today, time);
  const ask = brief - (await numberSetting(ctx, 'brief.request_lead_minutes')) * 60_000;
  const due = brief - (await numberSetting(ctx, 'brief.line_lead_minutes')) * 60_000;
  const thread = `brief:${today}`;
  if (now >= ask && now < brief) {
    const exists = await first(ctx, 'SELECT day FROM briefs WHERE day = ?', today);
    if (!exists) {
      await run(ctx, "INSERT OR IGNORE INTO briefs (day, status, thread_id, requested_at) VALUES (?, 'requested', ?, ?)", today, thread, now);
      await createJob(ctx, { unit: HQ, type: 'brief_request', input: { day: today, thread, due }, key: `brief-request:${today}` });
    }
  }
  if (now >= brief) {
    await run(ctx, "INSERT OR IGNORE INTO briefs (day, status, thread_id) VALUES (?, 'compiling', ?)", today, thread);
    await createJob(ctx, { unit: HQ, type: 'brief_compile', input: { day: today, thread }, key: `brief-compile:${today}` });
  }
}

async function stuckMail(ctx: Ctx, now: number): Promise<void> {
  const limit = (await numberSetting(ctx, 'mail.max_wait_minutes')) * 60_000;
  const stuck = await all<{ id: string; subject: string; from_tray: string; created_at: number }>(ctx,
    "SELECT id, subject, from_tray, created_at FROM mail WHERE status = 'waiting' AND created_at < ?", now - limit);
  for (const m of stuck) {
    await openProblem(ctx, { kind: 'mail_stuck', refKind: 'mail', refId: m.id, unit: ctx.reg.unitOfTray(m.from_tray),
      message: `"${m.subject}" has waited ${Math.round((now - m.created_at) / 60_000)} minutes for a carrier.` });
  }
  const done = await all<{ id: string }>(ctx, `SELECT p.id FROM problems p JOIN mail m ON m.id = p.ref_id
    WHERE p.kind = 'mail_stuck' AND p.resolved_at IS NULL AND m.status != 'waiting'`);
  if (done.length) {
    const tx = new Tx(ctx);
    for (const p of done) {
      tx.run('UPDATE problems SET resolved_at = ? WHERE id = ?', now, p.id);
      tx.event('problem.resolved', { id: p.id, kind: 'mail_stuck', auto: true });
    }
    await tx.commit();
  }
}

/** The runner's heartbeat stopped: say so once (the PC coming back is said by its next heartbeat). */
async function runnerGone(ctx: Ctx): Promise<void> {
  const r = await runnerStatus(ctx);
  if (r.online || r.last == null || (await getState(ctx, 'runner_offline_noted')) === String(r.last)) return;
  await setState(ctx, 'runner_offline_noted', String(r.last));
  await emit(ctx, 'provider.offline', { provider: 'claude-local', last_heartbeat: new Date(r.last).toISOString() });
}

/** Finishes anything a lost queue message left behind. */
async function sweep(ctx: Ctx, now: number): Promise<void> {
  for (const t of await all<{ id: string }>(ctx, "SELECT id FROM trips WHERE status = 'active' AND arrive_at < ?", now - 20_000)) {
    await kick(ctx, { t: 'arrive', trip: t.id });
  }
  const running = await all<{ id: string; outcome: string | null; lease_until: number | null; started_at: number }>(ctx,
    "SELECT id, outcome, lease_until, started_at FROM jobs WHERE status = 'running'");
  for (const j of running) {
    if (j.outcome) { if (now - j.started_at > 60_000) await kick(ctx, { t: j.outcome === 'paused' ? 'job_paused' : 'job_done', job: j.id }); }
    else if (j.lease_until == null ? now - j.started_at > 120_000 : j.lease_until < now) await queueWork(ctx, j.id);
  }
  // Agents with ready work and nothing to do, or idle at their desk: call them.
  const idle = await all<{ id: string }>(ctx, `SELECT a.id FROM agents a WHERE a.active = 1 AND a.current_job_id IS NULL AND (
    EXISTS (SELECT 1 FROM jobs j WHERE j.agent_id = a.id AND j.status = 'ready')
    OR (a.state = 'working' AND a.trip_id IS NULL))`);
  for (const a of idle) await kick(ctx, { t: 'wake', agent: a.id });
  await kick(ctx, { t: 'dispatch' });
}
