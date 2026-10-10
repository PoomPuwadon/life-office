// The flexible week: a minimum, a target and a maximum number of sessions (a
// session is a day with a workout). What the coach expects of a week starts
// at the target; my answers (train tomorrow, settle for fewer, skip) change it
// for that week only. The streak always counts against the target.

import type { BaseCtx, RecordRow } from '@life/core';
import { trainingDays, workoutsBetween } from './lyfta';
import { weekday, weekStart } from './time';

export type PlanKind = 'tomorrow' | 'settle' | 'skip' | 'other';
export interface WeekPlan { week: string; kind: PlanKind; sessions: number | null; day: string | null; note: string | null; from: 'answer' | 'mail' }

export interface Goals { target: number | null; min: number | null; max: number | null }

export async function goals(ctx: BaseCtx, day?: string): Promise<Goals> {
  const o = day ? { day } : {};
  return {
    target: await ctx.setting<number>('sessions_target', o),
    min: await ctx.setting<number>('sessions_min', o),
    max: await ctx.setting<number>('sessions_max', o),
  };
}

export const planOf = (r: RecordRow): WeekPlan => r.data as unknown as WeekPlan;

export async function plansFor(ctx: BaseCtx, week: string): Promise<WeekPlan[]> {
  return (await ctx.records.list({ type: 'week_plan', limit: 200 }))
    .sort((a, b) => a.occurred_at - b.occurred_at).map(planOf).filter(p => p.week === week);
}

/** What the coach expects this week: the target, unless I settled for fewer or skipped (the latest answer wins). */
export function expected(target: number, plans: WeekPlan[]): number {
  let e = target;
  for (const p of plans) {
    if (p.kind === 'settle' && p.sessions != null) e = p.sessions;
    if (p.kind === 'skip') e = 0;
  }
  return e;
}

export interface WeekStatus {
  week: string;
  day: string;
  goals: Goals;
  expected: number;
  done: number;
  trainedToday: boolean;
  /** Days left in the week after `day`. */
  left: number;
  /** I said I would train on `day`. */
  promised: boolean;
  /** The days left can no longer fit what is expected. */
  behind: boolean;
  plans: WeekPlan[];
  days: string[];
}

/** The week `day` is in, as of the end of `day`. Null when no target is set. */
export async function weekStatus(ctx: BaseCtx, day: string): Promise<WeekStatus | null> {
  const g = await goals(ctx, day);
  if (g.target == null) return null;
  const week = weekStart(day);
  const plans = await plansFor(ctx, week);
  const days = [...trainingDays(await workoutsBetween(ctx, week, day))].sort();
  const exp = expected(g.target, plans);
  const done = days.length;
  const left = 6 - weekday(day);
  const trainedToday = days.includes(day);
  const promised = plans.some(p => p.kind === 'tomorrow' && p.day === day);
  return { week, day, goals: g, expected: exp, done, trainedToday, left, promised, behind: exp - done > left, plans, days };
}

/** "1 of 3 sessions" with the minimum and maximum. */
export function weekLine(s: WeekStatus): string {
  const g = s.goals;
  const range = [g.min != null ? `min ${g.min}` : null, g.max != null ? `max ${g.max}` : null].filter(Boolean).join(', ');
  const exp = s.expected !== g.target ? ` (you settled for ${s.expected}; target ${g.target})` : '';
  return `${s.done} of ${s.expected} session${s.expected === 1 ? '' : 's'}${exp}${range ? `, ${range}` : ''}`;
}

/** The choices offered when I fall behind. */
export function planChoices(s: WeekStatus): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  if (s.left > 0) out.push({ id: 'tomorrow', name: 'I’ll train tomorrow' });
  // Settling for what is already done is the same as skipping the rest, so it starts one above.
  const reachable = s.done + s.left;
  const floor = s.done + 1;
  for (let n = Math.min(reachable, s.expected - 1); n >= floor; n--) {
    out.push({ id: `settle:${n}`, name: `Settle for ${n} this week${s.goals.min != null && n < s.goals.min ? ' (below your minimum)' : ''}` });
  }
  out.push({ id: 'skip', name: 'Skip the rest of this week' });
  out.push({ id: 'other', name: 'Something else (write it below)' });
  return out;
}

/** My answer as a plan for the week (`tomorrow` is the day after the one I was asked about); throws a readable error if it doesn't make sense. */
export function toPlan(week: string, tomorrow: string, choice: string, note: string | null, from: WeekPlan['from']): WeekPlan {
  const n = note?.trim() || null;
  if (choice === 'tomorrow') return { week, kind: 'tomorrow', sessions: null, day: tomorrow, note: n, from };
  if (choice === 'skip') return { week, kind: 'skip', sessions: null, day: null, note: n, from };
  if (choice.startsWith('settle:')) {
    const k = Number(choice.slice(7));
    if (!Number.isInteger(k) || k < 0 || k > 7) throw new Error('Pick how many sessions to settle for.');
    return { week, kind: 'settle', sessions: k, day: null, note: n, from };
  }
  if (choice === 'other') {
    if (!n) throw new Error('Write what you want to do in the note.');
    return { week, kind: 'other', sessions: null, day: null, note: n, from };
  }
  throw new Error('Pick one of the choices.');
}

export function planText(p: WeekPlan): string {
  switch (p.kind) {
    case 'tomorrow': return `you'll train tomorrow (${p.day})`;
    case 'settle': return `you settled for ${p.sessions} this week`;
    case 'skip': return 'you skipped the rest of this week';
    default: return `you said: "${p.note}"`;
  }
}
