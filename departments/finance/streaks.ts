// Finance streaks, worked out from transactions every time.

import type { BadgeDef, PeriodView, StreakDef } from '@life/core';

type T = { amount?: number; labelled?: boolean };
const txns = (p: PeriodView) => p.records.map(r => r.data as T);

function monthLimit(p: PeriodView): number | null {
  const set = p.setting<number>('total_limit');
  if (set != null && set > 0) return set;
  const limits = (p.setting<{ limit: number }[]>('limits') ?? []).filter(l => l.limit > 0);
  return limits.length ? limits.reduce((a, l) => a + l.limit, 0) : null;
}

export const streaks: StreakDef[] = [
  {
    id: 'all_labelled', name: 'Days with every transaction labelled', period: 'day', xp: 5,
    inputs: { records: ['txn'] },
    // A day with no spending is skipped; today counts once everything so far is labelled.
    kept: p => { const t = txns(p); if (!t.length) return null; if (t.every(x => x.labelled)) return true; return p.current ? null : false; },
    atRisk: p => txns(p).some(x => !x.labelled),
  },
  {
    id: 'under_budget', name: 'Months under budget', period: 'month', xp: 30,
    inputs: { records: ['txn'], settings: ['limits', 'total_limit'] },
    // A month with no limits is skipped. The current month is kept only once it ends.
    kept: p => {
      const limit = monthLimit(p);
      if (limit == null) return null;
      const spent = txns(p).reduce((a, x) => a + (Number(x.amount) || 0), 0);
      if (spent > limit) return false;
      return p.current ? null : true;
    },
    atRisk: p => { const limit = monthLimit(p); return limit != null && txns(p).reduce((a, x) => a + (Number(x.amount) || 0), 0) >= 0.8 * limit; },
  },
];

export const badges: BadgeDef[] = [
  { id: 'labelled_week', name: 'A week of labelled spending', streak: 'all_labelled', run: 7 },
  { id: 'labelled_month', name: 'Thirty days of labelled spending', streak: 'all_labelled', run: 30 },
  { id: 'budget_quarter', name: 'Three months under budget', streak: 'under_budget', run: 3 },
  { id: 'budget_year', name: 'A year under budget', streak: 'under_budget', run: 12 },
];
