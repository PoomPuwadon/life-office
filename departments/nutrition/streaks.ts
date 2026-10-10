// Days I ate to my target, worked out from meals and the TDEE and gain-rate
// settings in force that day. A day with no target set is skipped; a past day
// with nothing logged is missed.

import type { BadgeDef, StreakDef } from '@life/core';

const KCAL_PER_KG = 7700;

export const streaks: StreakDef[] = [{
  id: 'calories_day', name: 'Days on calorie target', period: 'day', xp: 5,
  inputs: { records: ['meal'], settings: ['tdee', 'gain_rate'] },
  kept: p => {
    const tdee = p.setting<number>('tdee');
    const gain = p.setting<number>('gain_rate');
    if (tdee == null || gain == null) return null;
    const target = Math.round(tdee + Math.round((gain * KCAL_PER_KG) / 7)); // As lib/food.ts targetOf.
    const eaten = p.records.reduce((a, r) => a + (Number(r.data.kcal) || 0), 0);
    if (eaten >= target) return true;
    return p.current ? null : false;
  },
}];

export const badges: BadgeDef[] = [
  { id: 'calories_week', name: 'A week on calorie target', streak: 'calories_day', run: 7 },
  { id: 'calories_month', name: 'Thirty days on calorie target', streak: 'calories_day', run: 30 },
];
