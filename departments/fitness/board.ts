// The coach's screen as neutral widgets: sessions done against expected, the
// last eight weeks, main lifts against their targets, weight trend, sleep, and
// recent sessions with what was left out. Plus Lyfta's state when it matters.

import type { BoardDef, Widget } from '@life/core';
import { sleepOf, sleepStats, weightOf, weightsBetween } from './lib/body';
import { programOf, workoutOf, workoutsBetween, type ImportState } from './lib/lyfta';
import { bestByExercise, e1rm, kg1, matchDay, sameName, type TargetLift } from './lib/training';
import { addDays, hm, shortDay, weekStart } from './lib/time';
import { goals, weekLine, weekStatus } from './lib/week';

const ago = (ms: number, now: number) => { const m = Math.round((now - ms) / 60_000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

export const board: BoardDef = async ctx => {
  const today = ctx.today();
  const now = ctx.now().getTime();
  const w: Widget[] = [];

  // Lyfta.
  const st = await ctx.services.status('lyfta');
  const imp = (await ctx.records.list({ type: 'lyfta_import', limit: 1 }))[0]?.data as unknown as ImportState | undefined;
  if (!st.ready) {
    w.push({ kind: 'note', title: 'Lyfta is not connected', text: ctx.source === 'demo' ? 'DEMO: Lyfta is never called in demo mode.' : 'Set the key in your terminal: npx wrangler secret put LYFTA_API_KEY. The coach then imports your history on its own.' });
  } else if (!imp?.done) {
    w.push({ kind: 'note', title: 'Importing your Lyfta history', text: `${imp?.workouts ?? 0} workouts so far.` });
  } else if (st.last_error) {
    w.push({ kind: 'note', title: 'Lyfta: the last check failed', text: st.last_error });
  }

  // This week.
  const s = await weekStatus(ctx, today);
  if (s) w.push({ kind: 'progress', title: 'Sessions this week', value: s.done, max: Math.max(1, s.expected), label: weekLine(s) });
  else w.push({ kind: 'note', title: 'No sessions target', text: 'Enter your sessions target, minimum and maximum in the admin panel (Units, Fitness), or ask the coach by mail.' });

  // The last eight weeks against the target of each.
  const first = addDays(weekStart(today), -49);
  const rows = await workoutsBetween(ctx, first, today);
  const bars: { label: string; value: number; max?: number }[] = [];
  for (let wk = first; wk <= today; wk = addDays(wk, 7)) {
    const days = new Set(rows.filter(r => r.day >= wk && r.day <= addDays(wk, 6)).map(r => r.day));
    const g = await goals(ctx, addDays(wk, 6) < today ? addDays(wk, 6) : today);
    bars.push({ label: `Week of ${shortDay(wk)}`, value: days.size, max: g.target ?? undefined });
  }
  w.push({ kind: 'bars', title: 'Sessions per week', bars });

  // Main lifts: the targets if set, else the most trained exercises.
  const best = bestByExercise(rows.map(workoutOf));
  const targets = (await ctx.setting<TargetLift[]>('target_lifts')) ?? [];
  if (targets.length) {
    w.push({ kind: 'bars', title: 'Target lifts: best estimated one-rep max, last 8 weeks', bars: targets.map(t => {
      const b = [...best.values()].find(x => sameName(x.name, t.exercise));
      return { label: `${t.exercise} (target ${t.kg} kg × ${t.reps})`, value: Math.round((b?.e1rm ?? 0) * 10) / 10, max: Math.round((e1rm(t.kg, t.reps) ?? 0) * 10) / 10 };
    }) });
  } else if (best.size) {
    const count = new Map<string, number>();
    for (const r of rows) for (const e of workoutOf(r).exercises) count.set(e.name.toLowerCase(), (count.get(e.name.toLowerCase()) ?? 0) + 1);
    const top = [...best.entries()].sort((a, b) => (count.get(b[0]) ?? 0) - (count.get(a[0]) ?? 0)).slice(0, 6);
    w.push({ kind: 'bars', title: 'Most trained lifts: best estimated one-rep max, last 8 weeks', bars: top.map(([, b]) => ({ label: `${b.name} (${b.kg} kg × ${b.reps})`, value: Math.round(b.e1rm * 10) / 10 })) });
  }

  // Weight.
  const ws = await weightsBetween(ctx, addDays(today, -55), today);
  const wt = await ctx.setting<number>('weight_target');
  if (ws.length) {
    w.push({ kind: 'line', title: `Weight${wt != null ? ` (target ${kg1(wt)})` : ''}`, points: ws.map(r => ({ x: shortDay(r.day), y: weightOf(r) })) });
  } else {
    w.push({ kind: 'note', title: 'Weight', text: 'No weigh-ins yet. Use the weight form, or mail the coach.' });
  }

  // Sleep.
  const target = await ctx.setting<number>('sleep_target_hours');
  const sl = sleepStats((await ctx.records.list({ type: 'sleep', from: addDays(today, -6), to: today, limit: 20 })).map(sleepOf), target);
  w.push(sl
    ? { kind: 'number', title: 'Average sleep, last 7 days', value: hm(sl.avg), sub: `${sl.nights} night${sl.nights === 1 ? '' : 's'}${target != null ? `, ${sl.short} under ${target} h` : ''}; bed ${sl.bed} ± ${sl.bedSpread} min, up ${sl.wake} ± ${sl.wakeSpread} min` }
    : { kind: 'number', title: 'Average sleep, last 7 days', value: '–', sub: 'No sleep logged. It comes from the phone bridge, or use the sleep form.' });

  // Recent sessions.
  const program = programOf((await ctx.records.list({ type: 'program', limit: 1 }))[0]);
  const recent = rows.slice(-6).reverse();
  w.push({ kind: 'list', title: `Recent sessions${program?.title ? ` (program: ${program.title})` : ''}`, items: recent.length ? recent.map(r => {
    const m = matchDay(program, workoutOf(r));
    return { text: `${shortDay(r.day)}: ${m ? m.day.title : workoutOf(r).title}`, sub: m ? (m.missed.length ? `left out ${m.missed.join(', ')}` : 'nothing left out') : `${workoutOf(r).exercises.length} exercises` };
  }) : [{ text: 'No sessions in the last eight weeks.' }] });
  if (st.ready && st.last_ok) w.push({ kind: 'note', title: 'Lyfta', text: `Checked ${ago(st.last_ok, now)}; ${st.calls_today} call${st.calls_today === 1 ? '' : 's'} today. Read only.` });
  return w;
};
