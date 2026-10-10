// The facts behind the weekly review, worked out in code so the numbers are
// exact. The model only writes them up.

import type { BaseCtx } from '@life/core';
import { sleepOf, sleepStats, statsLine, weightOf, weightsBetween } from './body';
import { programOf, workoutOf, workoutsBetween } from './lyfta';
import { bestByExercise, e1rm, kg1, matchDay, sameName, type TargetLift } from './training';
import { addDays, shortDay } from './time';
import { goals, planText, plansFor, expected } from './week';

export interface WeekFacts { week: string; lines: string[]; sessions: number; expected: number | null; target: number | null }

const avg = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

export async function weekFacts(ctx: BaseCtx, week: string): Promise<WeekFacts> {
  const end = addDays(week, 6);
  const lines: string[] = [`Week of ${shortDay(week)} to ${shortDay(end)}.`];
  const g = await goals(ctx, end);
  const plans = await plansFor(ctx, week);
  const rows = await workoutsBetween(ctx, week, end);
  const days = [...new Set(rows.map(r => r.day))];
  const exp = g.target == null ? null : expected(g.target, plans);

  // Attendance.
  if (g.target == null) lines.push(`Sessions: ${days.length}. No sessions target is set.`);
  else {
    lines.push(`Sessions: ${days.length} (target ${g.target}${g.min != null ? `, minimum ${g.min}` : ''}${g.max != null ? `, maximum ${g.max}` : ''}${exp !== g.target ? `; expected ${exp} after your answers` : ''}).`);
    if (g.max != null && days.length > g.max) lines.push(`That is above your maximum of ${g.max}.`);
    if (g.min != null && days.length < g.min) lines.push(`That is below your minimum of ${g.min}.`);
  }
  for (const p of plans) lines.push(`During the week ${planText(p)}${p.note && p.kind !== 'other' ? ` ("${p.note}")` : ''}.`);

  // Each session against the program.
  const program = programOf((await ctx.records.list({ type: 'program', limit: 1 }))[0]);
  for (const r of rows) {
    const w = workoutOf(r);
    const m = matchDay(program, w);
    const what = m ? `"${m.day.title}"` : `"${w.title}" (no program day matched)`;
    const left = m?.missed.length ? `; left out: ${m.missed.join(', ')}` : m ? '; nothing left out' : '';
    const extra = m?.extra.length ? `; added: ${m.extra.join(', ')}` : '';
    lines.push(`- ${shortDay(r.day)}: ${what}, ${w.exercises.length} exercise${w.exercises.length === 1 ? '' : 's'}${left}${extra}.`);
  }

  // Lifts: this week's best against the four weeks before.
  const now = bestByExercise(rows.map(workoutOf));
  const before = bestByExercise((await workoutsBetween(ctx, addDays(week, -28), addDays(week, -1))).map(workoutOf));
  if (now.size) {
    lines.push('Best sets (estimated one-rep max) against the four weeks before:');
    for (const [k, b] of now) {
      const p = before.get(k);
      const diff = p ? b.e1rm - p.e1rm : null;
      lines.push(`- ${b.name}: ${b.kg} kg × ${b.reps} (≈${kg1(b.e1rm)})${diff == null ? ', new' : `, ${diff >= 0 ? '+' : ''}${kg1(diff)}`}`);
    }
  }
  const targets = (await ctx.setting<TargetLift[]>('target_lifts', { day: end })) ?? [];
  if (targets.length) {
    const all = bestByExercise((await workoutsBetween(ctx, addDays(week, -55), end)).map(workoutOf));
    lines.push('Target lifts (best in the last eight weeks):');
    for (const t of targets) {
      const goal = e1rm(t.kg, t.reps);
      const best = [...all.values()].find(b => sameName(b.name, t.exercise));
      lines.push(`- ${t.exercise}, target ${t.kg} kg × ${t.reps}: ${best ? `best ${best.kg} kg × ${best.reps}` : 'not trained'}${best && goal ? ` (${Math.round((best.e1rm / goal) * 100)}% of the way)` : ''}.`);
    }
  }

  // Sleep and weight.
  const target = await ctx.setting<number>('sleep_target_hours', { day: end });
  const nights = (await ctx.records.list({ type: 'sleep', from: week, to: end, limit: 50 })).map(sleepOf);
  const st = sleepStats(nights, target);
  lines.push(st ? `Sleep: ${statsLine(st, target)}` : 'Sleep: none logged.');
  const ws = (await weightsBetween(ctx, addDays(week, -7), end));
  const thisW = ws.filter(r => r.day >= week).map(weightOf);
  const lastW = ws.filter(r => r.day < week).map(weightOf);
  const wt = await ctx.setting<number>('weight_target', { day: end });
  if (thisW.length) {
    const a = avg(thisW);
    lines.push(`Weight: average ${kg1(a)} (${thisW.length} weigh-in${thisW.length === 1 ? '' : 's'})${lastW.length ? `, ${a - avg(lastW) >= 0 ? '+' : ''}${kg1(a - avg(lastW))} on the week before` : ''}${wt != null ? `; target ${kg1(wt)}` : ''}.`);
  } else lines.push('Weight: no weigh-ins.');
  if (program?.note) lines.push(`Note: ${program.note}`);
  return { week, lines, sessions: days.length, expected: exp, target: g.target };
}
