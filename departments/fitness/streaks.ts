// The coach's streaks, worked out from workouts every time. A session is a day
// with a workout. The main streak always counts against the target, whatever
// I settled for that week; a second one counts weeks at or above the minimum.

import type { BadgeDef, PeriodView, StreakDef } from '@life/core';

const sessions = (p: PeriodView) => new Set(p.records.map(r => r.day)).size;

function weekKept(p: PeriodView, key: string): boolean | null {
  const goal = p.setting<number>(key);
  if (goal == null) return null;
  if (sessions(p) >= goal) return true;
  return p.current ? null : false;
}

export const streaks: StreakDef[] = [
  {
    id: 'sessions_target', name: 'Weeks on target', period: 'week', xp: 20,
    inputs: { records: ['workout'], settings: ['sessions_target'] },
    kept: p => weekKept(p, 'sessions_target'),
  },
  {
    id: 'sessions_min', name: 'Weeks at or above the minimum', period: 'week', xp: 10,
    inputs: { records: ['workout'], settings: ['sessions_min'] },
    kept: p => weekKept(p, 'sessions_min'),
  },
];

export const badges: BadgeDef[] = [
  { id: 'target_month', name: 'Four weeks on target', streak: 'sessions_target', run: 4 },
  { id: 'target_quarter', name: 'Twelve weeks on target', streak: 'sessions_target', run: 12 },
  { id: 'min_two_months', name: 'Eight weeks without dropping below the minimum', streak: 'sessions_min', run: 8 },
  { id: 'min_half_year', name: 'Half a year without dropping below the minimum', streak: 'sessions_min', run: 26 },
];
