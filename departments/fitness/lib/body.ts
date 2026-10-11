// Weight and sleep: one record of each per day, from a form or mail. A second
// entry for the same day replaces the first. Weight is shared with other
// units (the nutritionist reads it through the core).

import type { BaseCtx, InputCtx, RecordRow } from '@life/core';
import { addDays, atClock, bkkClock, bkkDay, hm, loggedAt } from './time';

export interface WeightData { kg: number; input: string }
export interface SleepData {
  bed_at: number; wake_at: number; minutes: number;
  deep: number | null; light: number | null; rem: number | null; awake: number | null;
  input: string;
}

type Records = InputCtx['records'];

async function upsertDay(records: Records, type: string, day: string, data: Record<string, unknown>, at: number, source: string): Promise<string> {
  const ex = (await records.list({ type, from: day, to: day, limit: 1 }))[0];
  if (ex) { await records.update(ex.id, { ...data, occurred_at: at }); return ex.id; }
  return records.add({ type, data, occurredAt: at, source });
}

export async function saveWeight(ctx: InputCtx, kg: number, day: string, input: string): Promise<string> {
  if (!(kg >= 20 && kg <= 400)) throw new Error('A weight is between 20 and 400 kg.');
  if (day > ctx.today()) throw new Error('The date is in the future.');
  const data: WeightData = { kg: Math.round(kg * 10) / 10, input };
  return upsertDay(ctx.records, 'weight', day, data as unknown as Record<string, unknown>, loggedAt(day, ctx.today(), ctx.now().getTime()), input);
}

export interface SleepInput { bed: string; wake: string; day: string; deep?: number | null; light?: number | null; rem?: number | null; awake?: number | null }

/** A night belongs to the day I woke up. A bed time later than the wake time is the evening before. */
export function sleepTimes(day: string, bed: string, wake: string): { bed_at: number; wake_at: number; minutes: number } {
  const wake_at = atClock(day, wake);
  let bed_at = atClock(day, bed);
  if (bed_at >= wake_at) bed_at = atClock(addDays(day, -1), bed);
  const minutes = Math.round((wake_at - bed_at) / 60_000);
  if (minutes > 16 * 60) throw new Error('That is more than 16 hours of sleep. Check the bed and wake times.');
  return { bed_at, wake_at, minutes };
}

export async function saveSleep(ctx: InputCtx, s: SleepInput, input: string): Promise<string> {
  if (s.day > ctx.today()) throw new Error('The date is in the future.');
  const t = sleepTimes(s.day, s.bed, s.wake);
  return upsertDay(ctx.records, 'sleep', s.day, sleepData(t, s, input) as unknown as Record<string, unknown>, t.wake_at, input);
}

type Stages = Pick<SleepInput, 'deep' | 'light' | 'rem' | 'awake'>;

export function sleepData(t: { bed_at: number; wake_at: number; minutes: number }, s: Stages, input: string): SleepData {
  const opt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) || v < 0 ? null : Math.round(v));
  return { ...t, deep: opt(s.deep), light: opt(s.light), rem: opt(s.rem), awake: opt(s.awake), input };
}

/** A night with exact times (from the phone bridge). Saved under the Bangkok day it ended. */
export async function saveSleepAt(ctx: InputCtx, data: SleepData): Promise<string> {
  return upsertDay(ctx.records, 'sleep', bkkDay(data.wake_at), data as unknown as Record<string, unknown>, data.wake_at, data.input);
}

export const sleepOf = (r: RecordRow): SleepData => r.data as unknown as SleepData;
export const weightOf = (r: RecordRow): number => Number((r.data as unknown as WeightData).kg);

export async function weightsBetween(ctx: BaseCtx, from: string, to: string): Promise<RecordRow[]> {
  return (await ctx.records.list({ type: 'weight', from, to, limit: 5000 })).sort((a, b) => a.occurred_at - b.occurred_at);
}

export interface SleepStats {
  nights: number; avg: number; short: number;
  bed: string; bedSpread: number; wake: string; wakeSpread: number;
}

const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map(x => (x - m) ** 2))); };
const clockMin = (ms: number) => { const [h, m] = bkkClock(ms).split(':').map(Number); return h * 60 + m; };
const fromMin = (m: number) => { const v = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`; };

/**
 * Average sleep, nights under the target, and how regular bed and wake times
 * are (the spread is a standard deviation in minutes). Bed times are measured
 * from noon so 23:30 and 00:30 are an hour apart, not 23 hours.
 */
export function sleepStats(nights: SleepData[], targetHours: number | null): SleepStats | null {
  if (!nights.length) return null;
  const beds = nights.map(n => (clockMin(n.bed_at) - 720 + 1440) % 1440);
  const wakes = nights.map(n => clockMin(n.wake_at));
  return {
    nights: nights.length,
    avg: Math.round(mean(nights.map(n => n.minutes))),
    short: targetHours == null ? 0 : nights.filter(n => n.minutes < targetHours * 60).length,
    bed: fromMin(mean(beds) + 720), bedSpread: Math.round(sd(beds)),
    wake: fromMin(mean(wakes)), wakeSpread: Math.round(sd(wakes)),
  };
}

/** Last night, flagged when it was shorter than the target. */
export function sleepLine(s: SleepData, targetHours: number | null): string {
  const short = targetHours != null && s.minutes < targetHours * 60;
  const times = `${hm(s.minutes)} (${bkkClock(s.bed_at)} to ${bkkClock(s.wake_at)})`;
  return short ? `Short night: ${times}, under your ${targetHours} h.` : `Slept ${times}.`;
}

export function statsLine(st: SleepStats, targetHours: number | null): string {
  return `${st.nights} night${st.nights === 1 ? '' : 's'} logged, average ${hm(st.avg)}${targetHours != null ? `, ${st.short} under ${targetHours} h` : ''}. ` +
    `Bed at ${st.bed} on average (give or take ${st.bedSpread} min), up at ${st.wake} (give or take ${st.wakeSpread} min).`;
}
