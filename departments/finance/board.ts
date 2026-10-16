// Finance's screen as neutral widgets: this month against its limits, by
// category, day and week, month against month, top recipients, and what is
// left to label (the count, then the transactions themselves).

import type { BoardDef, Widget } from '@life/core';
import { allTxns, label, monthFigures, spentIn, topRecipients, txnOf, UNCATEGORISED } from './lib/books';
import { addMonths, baht, monthName, shortDay } from './lib/parse';

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const monday = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

export const board: BoardDef = async ctx => {
  const today = ctx.today();
  const month = today.slice(0, 7);
  const first = addMonths(month, -5);
  const rows = await allTxns(ctx, `${first}-01`, today);
  const f = await monthFigures(ctx, month, rows.filter(r => r.day.startsWith(month)));
  const w: Widget[] = [];

  if (f.totalLimit == null) {
    w.push({ kind: 'note', title: `No limits for ${monthName(month)}`, text: 'Enter this month’s limits in the admin panel (Units, Finance). Until then there are no budget warnings.' });
  }
  w.push({ kind: 'number', title: 'Spent this month', value: baht(f.total),
    sub: f.totalLimit == null ? 'no limits set' : `of ${baht(f.totalLimit)} (${Math.round((f.total / f.totalLimit) * 100)}%)` });
  if (f.totalLimit != null) w.push({ kind: 'progress', title: 'Total against limit', value: f.total, max: f.totalLimit, label: `${baht(f.total)} of ${baht(f.totalLimit)}` });

  const cats = [...new Set([...f.limits.map(l => l.category), ...[...f.byCategory.keys()].filter(c => c !== UNCATEGORISED)])];
  const bars = cats.map(c => ({ label: c, value: spentIn(f, c), max: f.limits.find(l => l.category.toLowerCase() === c.toLowerCase())?.limit }));
  if (f.byCategory.has(UNCATEGORISED)) bars.push({ label: UNCATEGORISED, value: spentIn(f, UNCATEGORISED), max: undefined });
  w.push({ kind: 'bars', title: 'By category', bars });

  const byDay = new Map<string, number>();
  for (const r of f.txns) byDay.set(r.day, (byDay.get(r.day) ?? 0) + (Number(txnOf(r).amount) || 0));
  const points: { x: string; y: number }[] = [];
  for (let d = `${month}-01`; d <= today; d = addDays(d, 1)) points.push({ x: shortDay(d), y: Math.round((byDay.get(d) ?? 0) * 100) / 100 });
  w.push({ kind: 'line', title: 'By day', points });

  const weeks = new Map<string, number>();
  for (let d = monday(`${month}-01`); d <= today; d = addDays(d, 7)) weeks.set(d, 0);
  for (const r of f.txns) { const k = monday(r.day); weeks.set(k, (weeks.get(k) ?? 0) + (Number(txnOf(r).amount) || 0)); }
  w.push({ kind: 'bars', title: 'By week', bars: [...weeks].map(([d, v]) => ({ label: `Week of ${shortDay(d)}`, value: Math.round(v * 100) / 100 })) });

  const months: { label: string; value: number; max?: number }[] = [];
  for (let m = first; m <= month; m = addMonths(m, 1)) {
    const mf = await monthFigures(ctx, m, rows.filter(r => r.day.startsWith(m)));
    months.push({ label: monthName(m), value: mf.total, max: mf.totalLimit ?? undefined });
  }
  w.push({ kind: 'bars', title: 'Month against month', bars: months });

  const top = topRecipients(f.txns, 8);
  w.push({ kind: 'list', title: 'Top recipients this month', items: top.length ? top.map(t => ({ text: t.name, sub: `${baht(t.total)}, ${t.count}×` })) : [{ text: 'Nothing spent yet this month.' }] });

  const open = (await allTxns(ctx)).filter(r => !txnOf(r).labelled);
  const review = open.filter(r => txnOf(r).needs_review).length;
  w.push({ kind: 'number', title: 'To label', value: String(open.length), sub: review ? `${review} with an amount or date to check` : 'name and category, in the evening batch' });
  if (open.length) {
    open.sort((a, b) => a.occurred_at - b.occurred_at);
    w.push({ kind: 'list', title: 'Waiting to be labelled', items: open.map(r => {
      const t = txnOf(r);
      return { text: `${shortDay(r.day)} · ${baht(t.amount)} · ${label(t)}`, sub: t.needs_review ? `Check: ${t.review_reason}` : t.suggested_category ? `Suggested category: ${t.suggested_category}` : 'No category suggested' };
    }) });
  }
  return w;
};
