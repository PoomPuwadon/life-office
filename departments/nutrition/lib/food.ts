// Meals, the daily target and weight. I state the calories myself; nothing is
// estimated. Protein is optional and not used for anything yet. Weight is the
// fitness coach's shared record, read through the core (nothing if it is gone).

import type { BaseCtx, InputCtx, RecordRow } from '@life/core';
import { atClock, loggedAt } from './time';

export const KCAL_PER_KG = 7700;

export interface MealData { kcal: number; name: string | null; protein_g: number | null; input: string }
export const mealOf = (r: RecordRow): MealData => r.data as unknown as MealData;

export interface MealInput { kcal: number; name?: string | null; protein_g?: number | null; day: string; time?: string | null }

export async function saveMeal(ctx: InputCtx, m: MealInput, input: string, key?: string): Promise<string> {
  if (!(m.kcal > 0 && m.kcal <= 10000)) throw new Error('A meal is between 1 and 10,000 kcal.');
  if (m.day > ctx.today()) throw new Error('The date is in the future.');
  const now = ctx.now().getTime();
  const at = m.time ? atClock(m.day, m.time) : loggedAt(m.day, ctx.today(), now);
  if (at > now + 60_000) throw new Error('That time is still to come.');
  const protein = m.protein_g == null || !Number.isFinite(m.protein_g) || m.protein_g < 0 ? null : Math.round(m.protein_g);
  const data: MealData = { kcal: Math.round(m.kcal), name: m.name?.trim() || null, protein_g: protein, input };
  return ctx.records.add({ type: 'meal', data: data as unknown as Record<string, unknown>, occurredAt: at, source: input, key });
}

export async function mealsBetween(ctx: BaseCtx, from: string, to: string): Promise<RecordRow[]> {
  return (await ctx.records.list({ type: 'meal', from, to, limit: 5000 })).sort((a, b) => a.occurred_at - b.occurred_at);
}

/** kcal eaten per day. */
export function byDay(meals: RecordRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of meals) out.set(r.day, (out.get(r.day) ?? 0) + (Number(mealOf(r).kcal) || 0));
  return out;
}

export interface Target { tdee: number; gain: number; surplus: number; target: number }

/** The day's target: TDEE plus the surplus the gain rate implies. Null until both are set. */
export function targetOf(tdee: number | null, gain: number | null): Target | null {
  if (tdee == null || gain == null) return null;
  const surplus = Math.round((gain * KCAL_PER_KG) / 7);
  return { tdee, gain, surplus, target: Math.round(tdee + surplus) };
}

export async function targetFor(ctx: BaseCtx, day: string): Promise<Target | null> {
  return targetOf(await ctx.setting<number>('tdee', { day }), await ctx.setting<number>('gain_rate', { day }));
}

export async function weightsBetween(ctx: BaseCtx, from: string, to: string): Promise<{ day: string; kg: number }[]> {
  return (await ctx.shared('fitness', 'weight', { from, to, limit: 5000 }))
    .sort((a, b) => a.occurred_at - b.occurred_at)
    .map(r => ({ day: r.day, kg: Number((r.data as { kg?: unknown }).kg) }))
    .filter(w => Number.isFinite(w.kg));
}

/** Least-squares slope through the weigh-ins, in kg a day. Null with fewer than two, or all on one day. */
export function slopePerDay(ws: { day: string; kg: number }[]): number | null {
  if (ws.length < 2) return null;
  const xs = ws.map(w => Date.parse(`${w.day}T00:00:00Z`) / 86400_000);
  const mx = xs.reduce((a, x) => a + x, 0) / xs.length;
  const my = ws.reduce((a, w) => a + w.kg, 0) / ws.length;
  const den = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (den === 0) return null;
  return xs.reduce((a, x, i) => a + (x - mx) * (ws[i].kg - my), 0) / den;
}

export const kcal = (n: number): string => `${Math.round(n).toLocaleString('en-US')} kcal`;
export const kgw = (n: number): string => `${n >= 0 ? '+' : ''}${(Math.round(n * 100) / 100).toFixed(2)} kg a week`;
