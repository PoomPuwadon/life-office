// Streaks reward my consistency. kept() looks at one period (Bangkok days,
// Monday weeks, months) and returns true, false, or null when no goal is set.
// Streaks are worked out from records every time, never counted up.

import type { BadgeDef, StreakDef } from '@life/core';

export const streaks: StreakDef[] = [
  // Example:
  // {
  //   id: 'weekly_target', name: 'Weeks I hit my target', period: 'week',
  //   inputs: { records: ['session'], settings: ['target'] },
  //   kept: p => { const t = p.setting<number>('target'); return t == null ? null : p.records.length >= t; },
  // },
];

export const badges: BadgeDef[] = [
  // { id: 'four_weeks', name: 'Four weeks in a row', streak: 'weekly_target', run: 4 },
];
