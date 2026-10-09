// Streaks reward my own consistency. They are worked out from records and
// settings every time, never counted up. XP and badges, once earned, stay.

import type { AtRiskStreak, PeriodView, RecordRow, StreakDef } from './contract';
import type { Ctx } from './ctx';
import { listRecords, recordHooks, sharedRecords } from './data';
import { all, first, Tx } from './db';
import { findDef } from './settings';
import { addDays, bkkDay, nextPeriod, periodOf, type Period } from './time';
import { parseJson } from './util';

export const DEFAULT_XP = 10;
/** Level 1 at 0 XP, 2 at 50, 3 at 200, 4 at 450 … */
export const levelFor = (xp: number): number => Math.floor(Math.sqrt(xp / 50)) + 1;

interface SettingRow { key: string; value: string; effective_from: string; period: string | null }

interface Inputs {
  own: RecordRow[];
  shared: Record<string, RecordRow[]>;
  settings: SettingRow[];
}

async function loadInputs(ctx: Ctx, unit: string, def: StreakDef): Promise<Inputs> {
  const own: RecordRow[] = [];
  for (const t of def.inputs.records ?? []) own.push(...await listRecords(ctx, unit, { type: t, limit: 5000 }));
  const shared: Record<string, RecordRow[]> = {};
  for (const s of def.inputs.shared ?? []) shared[`${s.owner}:${s.type}`] = await sharedRecords(ctx, s.owner, s.type, { limit: 5000 });
  const keys = def.inputs.settings ?? [];
  const settings = keys.length
    ? await all<SettingRow>(ctx, `SELECT key, value, effective_from, period FROM settings WHERE scope = ? AND key IN (${keys.map(() => '?').join(',')}) ORDER BY effective_from`, unit, ...keys)
    : [];
  return { own, shared, settings };
}

function makeView(ctx: Ctx, unit: string, def: StreakDef, p: Period, inputs: Inputs, today: string): PeriodView {
  const inP = (r: RecordRow) => r.day >= p.start && r.day <= p.end;
  const shared: Record<string, RecordRow[]> = {};
  for (const [k, v] of Object.entries(inputs.shared)) shared[k] = v.filter(inP);
  const current = p.end >= today;
  const asOf = current ? today : p.end;
  return {
    period: p.key, start: p.start, end: p.end, current,
    records: inputs.own.filter(inP),
    shared,
    setting<T>(key: string): T | null {
      const sdef = findDef(ctx, unit, key);
      const rows = inputs.settings.filter(r => r.key === key);
      let row: SettingRow | undefined;
      if (sdef?.perPeriod) {
        const month = (def.period === 'month' ? p.key : p.end.slice(0, 7));
        row = rows.filter(r => r.period === month).pop();
      } else {
        row = rows.filter(r => r.period == null && r.effective_from <= asOf).pop();
      }
      if (row) return parseJson<T | null>(row.value, null);
      return (sdef?.default as T | undefined) ?? null;
    },
  };
}

function firstDay(inputs: Inputs, today: string): string | null {
  const days: string[] = [];
  for (const r of inputs.own) days.push(r.day);
  for (const v of Object.values(inputs.shared)) for (const r of v) days.push(r.day);
  for (const s of inputs.settings) days.push(s.period ? `${s.period}-01` : s.effective_from);
  if (!days.length) return null;
  const min = days.sort()[0];
  const floor = addDays(today, -1100);
  return min < floor ? floor : min > today ? today : min;
}

const safeKept = (def: StreakDef, v: PeriodView): boolean | null => {
  try { return def.kept(v); } catch (e) { console.error(`streak ${def.id} failed`, e); return null; }
};

export interface Evaluation { periods: { key: string; kept: boolean | null; current: boolean }[]; current: number; best: number; atRisk: boolean }

export async function evaluate(ctx: Ctx, unit: string, def: StreakDef): Promise<Evaluation> {
  const today = bkkDay(ctx.now());
  const inputs = await loadInputs(ctx, unit, def);
  const start = firstDay(inputs, today);
  const out: Evaluation = { periods: [], current: 0, best: 0, atRisk: false };
  if (!start) return out;
  let p = periodOf(def.period, start);
  let run = 0;
  let lastView: PeriodView | null = null;
  for (let i = 0; i < 1200 && p.start <= today; i++, p = nextPeriod(def.period, p)) {
    const v = makeView(ctx, unit, def, p, inputs, today);
    const kept = safeKept(def, v);
    out.periods.push({ key: p.key, kept, current: v.current });
    if (v.current) {
      if (kept === true) run++;
      lastView = v;
    } else if (kept === true) run++;
    else if (kept === false) run = 0;
    out.best = Math.max(out.best, run);
  }
  out.current = run;
  if (lastView && def.atRisk) {
    const kept = out.periods[out.periods.length - 1]?.kept;
    try { out.atRisk = kept !== true && def.atRisk(lastView); } catch { out.atRisk = false; }
  }
  return out;
}

export async function recompute(ctx: Ctx, unit: string, def: StreakDef): Promise<Evaluation> {
  const ev = await evaluate(ctx, unit, def);
  const stored = new Map((await all<{ period: string; kept: number | null }>(ctx,
    'SELECT period, kept FROM streak_periods WHERE unit_id = ? AND streak_id = ?', unit, def.id)).map(r => [r.period, r.kept]));
  const prev = await first<{ current_run: number; best_run: number }>(ctx, 'SELECT current_run, best_run FROM streak_runs WHERE unit_id = ? AND streak_id = ?', unit, def.id)
    ?? { current_run: 0, best_run: 0 };
  const tx = new Tx(ctx);
  const now = ctx.now();
  let changedPast = false;
  for (const p of ev.periods) {
    const val = p.kept == null ? null : p.kept ? 1 : 0;
    if (p.current && p.kept !== true) continue; // An unfinished period neither keeps nor breaks yet.
    if (stored.has(p.key) && stored.get(p.key) !== val && !p.current) changedPast = true;
    if (!stored.has(p.key) || stored.get(p.key) !== val) {
      tx.run('INSERT INTO streak_periods (unit_id, streak_id, period, kept, evaluated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(unit_id, streak_id, period) DO UPDATE SET kept = excluded.kept, evaluated_at = excluded.evaluated_at',
        unit, def.id, p.key, val, now);
    }
  }
  // A current period that was kept and no longer is: forget it, it is not final.
  const cur = ev.periods.find(p => p.current);
  if (cur && cur.kept !== true && stored.get(cur.key) === 1) tx.run('DELETE FROM streak_periods WHERE unit_id = ? AND streak_id = ? AND period = ?', unit, def.id, cur.key);
  const best = Math.max(ev.best, prev.best_run);
  tx.run('INSERT INTO streak_runs (unit_id, streak_id, current_run, best_run) VALUES (?, ?, ?, ?) ON CONFLICT(unit_id, streak_id) DO UPDATE SET current_run = excluded.current_run, best_run = excluded.best_run',
    unit, def.id, ev.current, changedPast ? ev.best : best);
  const base = { streak: def.id, name: def.name, period: def.period, current: ev.current, best: changedPast ? ev.best : best };
  if (changedPast) tx.event('streak.recalculated', { ...base, was: prev.current_run, was_best: prev.best_run }, { unit });
  else if (ev.current > prev.current_run) tx.event('streak.extended', base, { unit });
  else if (ev.current < prev.current_run) tx.event('streak.broken', { ...base, was: prev.current_run }, { unit });

  // XP for every kept period, once. Never taken back.
  const awarded = new Set((await all<{ period: string }>(ctx, 'SELECT period FROM xp_awards WHERE unit_id = ? AND streak_id = ?', unit, def.id)).map(r => r.period));
  let newXp = 0;
  for (const p of ev.periods) {
    if (p.kept === true && !awarded.has(p.key)) {
      tx.run('INSERT OR IGNORE INTO xp_awards (unit_id, streak_id, period, xp, at) VALUES (?, ?, ?, ?, ?)', unit, def.id, p.key, def.xp ?? DEFAULT_XP, now);
      newXp += def.xp ?? DEFAULT_XP;
    }
  }
  // Badges at milestones of the current run.
  const earned = new Set((await all<{ badge_id: string }>(ctx, 'SELECT badge_id FROM badges WHERE unit_id = ?', unit)).map(r => r.badge_id));
  for (const b of ctx.reg.badges(unit).filter(b => b.streak === def.id)) {
    if (ev.current >= b.run && !earned.has(b.id)) {
      tx.run('INSERT OR IGNORE INTO badges (unit_id, badge_id, at) VALUES (?, ?, ?)', unit, b.id, now);
      tx.event('badge.earned', { badge: b.id, name: b.name, streak: def.id, run: b.run }, { unit });
    }
  }
  await tx.commit();
  if (newXp) await updateLevels(ctx, unit);
  return ev;
}

async function updateLevels(ctx: Ctx, unit: string): Promise<void> {
  const unitXp = (await first<{ s: number | null }>(ctx, 'SELECT SUM(xp) AS s FROM xp_awards WHERE unit_id = ?', unit))?.s ?? 0;
  const allXp = (await first<{ s: number | null }>(ctx, 'SELECT SUM(xp) AS s FROM xp_awards'))?.s ?? 0;
  const tx = new Tx(ctx);
  for (const [scope, xp] of [[unit, unitXp], ['overall', allXp]] as const) {
    const lvl = levelFor(xp);
    const prev = (await first<{ level: number }>(ctx, 'SELECT level FROM levels WHERE scope = ?', scope))?.level ?? 1;
    if (lvl !== prev) {
      tx.run('INSERT INTO levels (scope, level) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET level = excluded.level', scope, lvl);
      if (lvl > prev) tx.event('level.up', { scope, level: lvl, xp }, { unit: scope === 'overall' ? null : scope });
    }
  }
  await tx.commit();
}

/** Streaks that read a record type, in its own unit or through sharing. */
function affected(ctx: Ctx, unit: string, type: string): { unit: string; def: StreakDef }[] {
  const out: { unit: string; def: StreakDef }[] = [];
  for (const u of ctx.reg.units) {
    for (const def of ctx.reg.streaks(u.id)) {
      const own = u.id === unit && (def.inputs.records ?? []).includes(type);
      const sh = (def.inputs.shared ?? []).some(s => s.owner === unit && s.type === type);
      if (own || sh) out.push({ unit: u.id, def });
    }
  }
  return out;
}

export async function recomputeForRecord(ctx: Ctx, unit: string, type: string): Promise<void> {
  for (const a of affected(ctx, unit, type)) await recompute(ctx, a.unit, a.def);
}

export async function recomputeForSetting(ctx: Ctx, unit: string, key: string): Promise<void> {
  for (const def of ctx.reg.streaks(unit)) if ((def.inputs.settings ?? []).includes(key)) await recompute(ctx, unit, def);
}

export async function recomputeAll(ctx: Ctx): Promise<void> {
  for (const u of ctx.reg.units) for (const def of ctx.reg.streaks(u.id)) await recompute(ctx, u.id, def);
}

recordHooks.changed = recomputeForRecord;

export async function atRiskAll(ctx: Ctx): Promise<AtRiskStreak[]> {
  const out: AtRiskStreak[] = [];
  for (const u of ctx.reg.units) {
    for (const def of ctx.reg.streaks(u.id)) {
      if (!def.atRisk) continue;
      const ev = await evaluate(ctx, u.id, def);
      if (ev.atRisk) out.push({ unit: u.id, streak: def.id, name: def.name, current: ev.current });
    }
  }
  return out;
}

export async function streakSummary(ctx: Ctx) {
  const runs = await all<{ unit_id: string; streak_id: string; current_run: number; best_run: number }>(ctx, 'SELECT * FROM streak_runs');
  const xp = await all<{ unit_id: string; s: number }>(ctx, 'SELECT unit_id, SUM(xp) AS s FROM xp_awards GROUP BY unit_id');
  const badges = await all<{ unit_id: string; badge_id: string; at: number }>(ctx, 'SELECT * FROM badges');
  const risk = await atRiskAll(ctx);
  const units = ctx.reg.units.filter(u => ctx.reg.streaks(u.id).length || ctx.reg.badges(u.id).length).map(u => {
    const unitXp = xp.find(x => x.unit_id === u.id)?.s ?? 0;
    return {
      unit: u.id, name: u.name, xp: unitXp, level: levelFor(unitXp),
      badges: ctx.reg.badges(u.id).map(b => ({ ...b, earned_at: badges.find(x => x.unit_id === u.id && x.badge_id === b.id)?.at ?? null })),
      streaks: ctx.reg.streaks(u.id).map(d => {
        const r = runs.find(x => x.unit_id === u.id && x.streak_id === d.id);
        return { id: d.id, name: d.name, period: d.period, current: r?.current_run ?? 0, best: r?.best_run ?? 0, at_risk: risk.some(x => x.unit === u.id && x.streak === d.id) };
      }),
    };
  });
  const total = xp.reduce((a, x) => a + x.s, 0);
  return { units, overall: { xp: total, level: levelFor(total) } };
}
