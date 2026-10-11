// Reading HC Webhook's payload (github.com/mcnaveen/health-connect-webhook,
// docs/webhook.md): one object per sync with a `sleep` list of sessions, each
// with `session_end_time`, `duration_seconds` and optional `stages`
// [{stage, start_time, end_time, duration_seconds}]. Stages are Health
// Connect's: a name ("DEEP", "STAGE_TYPE_DEEP") or its number.

import { sleepData, type SleepData } from './body';

const BY_NUMBER: Record<number, string> = { 1: 'AWAKE', 2: 'SLEEPING', 3: 'OUT_OF_BED', 4: 'LIGHT', 5: 'DEEP', 6: 'REM', 7: 'AWAKE_IN_BED' };

type Stage = 'deep' | 'light' | 'rem' | 'awake';

function stageOf(v: unknown): Stage | null {
  const s = (typeof v === 'number' ? BY_NUMBER[v] ?? '' : String(v ?? '')).toUpperCase();
  if (s.includes('DEEP')) return 'deep';
  if (s.includes('LIGHT')) return 'light';
  if (s.includes('REM')) return 'rem';
  if (s.includes('AWAKE') || s.includes('OUT_OF_BED')) return 'awake';
  return null;
}

const time = (v: unknown): number | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The nights in one payload, oldest first. Anything unreadable is skipped. */
export function nightsFrom(item: unknown): SleepData[] {
  const sessions = (item as { sleep?: unknown } | null)?.sleep;
  if (!Array.isArray(sessions)) return [];
  const out: SleepData[] = [];
  for (const raw of sessions) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const stages = (Array.isArray(s.stages) ? s.stages : []).map(x => (x ?? {}) as Record<string, unknown>);
    const end = time(s.session_end_time ?? s.end_time);
    if (end == null) continue;
    const dur = num(s.duration_seconds);
    const firstStage = Math.min(...stages.map(x => time(x.start_time) ?? Infinity));
    const start = time(s.session_start_time ?? s.start_time) ?? (dur != null ? end - dur * 1000 : Number.isFinite(firstStage) ? firstStage : null);
    if (start == null || start >= end) continue;
    const minutes = Math.round((end - start) / 60_000);
    if (minutes > 16 * 60) continue;

    const sum: Record<Stage, number> = { deep: 0, light: 0, rem: 0, awake: 0 };
    let any = false;
    for (const x of stages) {
      const k = stageOf(x.stage);
      const a = time(x.start_time), b = time(x.end_time);
      const secs = num(x.duration_seconds) ?? (a != null && b != null ? (b - a) / 1000 : null);
      if (!k || secs == null || secs <= 0) continue;
      sum[k] += secs / 60;
      any = true;
    }
    const st = any ? sum : { deep: null, light: null, rem: null, awake: null };
    out.push(sleepData({ bed_at: start, wake_at: end, minutes }, st, 'bridge'));
  }
  return out.sort((a, b) => a.wake_at - b.wake_at);
}

/** The same night with the same numbers: nothing to save. */
export function sameNight(a: SleepData, b: SleepData): boolean {
  return a.bed_at === b.bed_at && a.wake_at === b.wake_at && a.deep === b.deep && a.light === b.light && a.rem === b.rem && a.awake === b.awake && a.input === b.input;
}
