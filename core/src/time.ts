// Asia/Bangkok time. Bangkok is UTC+7 all year (no daylight saving), so plain
// offset arithmetic is exact. Weeks start on Monday.

const OFFSET = 7 * 3600 * 1000;
const DAY = 86400 * 1000;

/** Bangkok date (YYYY-MM-DD) of an instant. */
export const bkkDay = (ms: number): string => new Date(ms + OFFSET).toISOString().slice(0, 10);
export const bkkMonth = (ms: number): string => bkkDay(ms).slice(0, 7);
/** Bangkok clock time (HH:MM) of an instant. */
export const bkkClock = (ms: number): string => new Date(ms + OFFSET).toISOString().slice(11, 16);

/** The instant a Bangkok day starts. */
export const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) - OFFSET;
/** The instant of a Bangkok clock time on a Bangkok day. */
export const atClock = (day: string, hhmm: string): number => Date.parse(`${day}T${hhmm}:00Z`) - OFFSET;

export const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** 0 = Monday … 6 = Sunday. */
export const weekday = (day: string): number => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** The Monday of the week a day is in. */
export const weekStart = (day: string): string => addDays(day, -weekday(day));

export const monthOf = (day: string): string => day.slice(0, 7);
export const monthStart = (month: string): string => `${month}-01`;
export const addMonths = (month: string, n: number): string => {
  let [y, m] = month.split('-').map(Number);
  m += n;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return `${y}-${String(m).padStart(2, '0')}`;
};
export const monthEnd = (month: string): string => addDays(monthStart(addMonths(month, 1)), -1);

export type PeriodKind = 'day' | 'week' | 'month';

export interface Period { key: string; start: string; end: string }

export function periodOf(kind: PeriodKind, day: string): Period {
  if (kind === 'day') return { key: day, start: day, end: day };
  if (kind === 'week') { const s = weekStart(day); return { key: s, start: s, end: addDays(s, 6) }; }
  const m = monthOf(day);
  return { key: m, start: monthStart(m), end: monthEnd(m) };
}

export function nextPeriod(kind: PeriodKind, p: Period): Period {
  return periodOf(kind, addDays(p.end, 1));
}

/** Is a Bangkok clock time inside a window that may wrap past midnight? */
export function inWindow(clock: string, from: string, to: string): boolean {
  if (from === to) return false;
  return from < to ? clock >= from && clock < to : clock >= from || clock < to;
}

export const iso = (ms: number | null | undefined): string | null => (ms == null ? null : new Date(ms).toISOString());
