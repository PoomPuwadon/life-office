// Bangkok dates for the nutritionist, a copy of the coach's (units never
// import each other). Bangkok is UTC+7 all year, so plain offset arithmetic
// is exact. Weeks start on Monday.

const OFFSET = 7 * 3600_000;
const DAY = 86400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const bkkDay = (ms: number): string => new Date(ms + OFFSET).toISOString().slice(0, 10);
export const bkkClock = (ms: number): string => new Date(ms + OFFSET).toISOString().slice(11, 16);
/** The instant of a Bangkok clock time (HH:MM) on a Bangkok day. */
export const atClock = (day: string, hhmm: string): number => Date.parse(`${day}T${hhmm}:00+07:00`);
/** The UTC calendar day of an instant (Lyfta filters by UTC days). */
export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** 0 = Monday … 6 = Sunday. */
export const weekday = (day: string): number => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
export const weekStart = (day: string): string => addDays(day, -weekday(day));
/** The most recent Monday-to-Sunday week that has ended by `day` (a Sunday counts its own week). */
export const lastFullWeek = (day: string): string => (weekday(day) === 6 ? weekStart(day) : addDays(weekStart(day), -7));
/** "Mon 12 Oct" */
export const shortDay = (day: string): string => `${DAYS[weekday(day)]} ${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
export const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const isClock = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
/** "7:5" or "07:05" or "7.05" → "07:05"; null if it is not a clock time. */
export function clock(s: unknown): string | null {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(String(s ?? ''));
  if (!m) return null;
  const v = `${m[1].padStart(2, '0')}:${m[2]}`;
  return isClock(v) ? v : null;
}
/** "6 h 05" */
export const hm = (minutes: number): string => `${Math.floor(minutes / 60)} h ${String(Math.round(minutes % 60)).padStart(2, '0')}`;
/** A past day is logged at noon; today at the current time. */
export function loggedAt(day: string, today: string, now: number): number {
  return day === today ? now : Date.parse(`${day}T12:00:00+07:00`);
}
