import type { BadgeDef, StreakDef } from '@life/core';

export const streaks: StreakDef[] = [{
  id: 'weekly', name: 'Weeks I hit my target', period: 'week', xp: 10,
  inputs: { records: ['session'], settings: ['target'] },
  kept: p => { const t = p.setting<number>('target'); if (t == null) return null; return p.records.length >= t ? true : p.current ? null : false; },
  atRisk: p => { const t = p.setting<number>('target'); return t != null && p.records.length < t; },
}];

export const badges: BadgeDef[] = [{ id: 'two_weeks', name: 'Two weeks in a row', streak: 'weekly', run: 2 }];
