// TDEE, recalculated once a week from what I ate and how my weight moved:
//   estimate = average intake − (weight change in kg a day × 7,700)
// The new TDEE is halfway between the old one and the estimate, so one noisy
// week can't swing it far. It needs at least 4 fully logged days (a day under
// 40% of the target looks half-logged and is left out) and weigh-ins at least
// 5 days apart in the last 14 days; otherwise the old figure is kept.

import type { BaseCtx, RecordRow } from '@life/core';
import { byDay, KCAL_PER_KG, mealOf, mealsBetween, slopePerDay, targetFor, weightsBetween } from './food';
import { addDays } from './time';

export interface TdeeWeek {
  week: string;
  old: number | null;
  estimate: number | null;
  tdee: number | null;
  used: 'estimate' | 'kept';
  reason: string | null;
  intake_avg: number | null;
  days_logged: number;
  days_on_target: number;
  target: number | null;
  weigh_ins: number;
  gain_kg_week: number | null;
  gain_rate: number | null;
  protein_avg: number | null;
}

export const tdeeOf = (r: RecordRow): TdeeWeek => r.data as unknown as TdeeWeek;

const MIN_DAYS = 4;
const MIN_SPAN_DAYS = 5;
const round10 = (n: number) => Math.round(n / 10) * 10;

export async function weekNumbers(ctx: BaseCtx, week: string): Promise<TdeeWeek> {
  const end = addDays(week, 6);
  const t = await targetFor(ctx, end);
  const old = await ctx.setting<number>('tdee', { day: end });
  const meals = await mealsBetween(ctx, week, end);
  const kcal = byDay(meals);
  const full = [...kcal.entries()].filter(([, k]) => !t || k >= 0.4 * t.target);
  const daysOnTarget = t ? [...kcal.values()].filter(k => k >= t.target).length : 0;
  const intake = full.length ? full.reduce((a, [, k]) => a + k, 0) / full.length : null;
  const ws = await weightsBetween(ctx, addDays(end, -13), end);
  const slope = slopePerDay(ws);
  const span = ws.length ? (Date.parse(`${ws[ws.length - 1].day}T00:00:00Z`) - Date.parse(`${ws[0].day}T00:00:00Z`)) / 86400_000 : 0;
  const proteins = meals.map(mealOf).filter(m => m.protein_g != null);
  const proteinDays = new Set(meals.filter(r => mealOf(r).protein_g != null).map(r => r.day)).size;

  let reason: string | null = null;
  if (full.length < MIN_DAYS) reason = `only ${full.length} fully logged day${full.length === 1 ? '' : 's'} (${MIN_DAYS} needed)`;
  else if (slope == null || span < MIN_SPAN_DAYS) reason = `weigh-ins span ${Math.round(span)} day${span === 1 ? '' : 's'} (${MIN_SPAN_DAYS} needed)`;
  let estimate: number | null = null;
  if (!reason) {
    estimate = round10(intake! - slope! * KCAL_PER_KG);
    if (estimate < 1000 || estimate > 8000) { reason = `the estimate (${estimate} kcal) is not believable`; estimate = null; }
  }
  const tdee = estimate == null ? old : old == null ? estimate : round10((old + estimate) / 2);
  return {
    week, old, estimate, tdee, used: estimate == null ? 'kept' : 'estimate', reason,
    intake_avg: intake == null ? null : Math.round(intake), days_logged: full.length, days_on_target: daysOnTarget, target: t?.target ?? null,
    weigh_ins: ws.length, gain_kg_week: slope == null || span < MIN_SPAN_DAYS ? null : slope * 7, gain_rate: t?.gain ?? (await ctx.setting<number>('gain_rate', { day: end })),
    protein_avg: proteinDays ? Math.round(proteins.reduce((a, m) => a + (m.protein_g ?? 0), 0) / proteinDays) : null,
  };
}
