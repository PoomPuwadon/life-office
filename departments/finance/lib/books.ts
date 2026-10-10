// Transactions, remembered recipients, a month's figures and the budget check.
// Everything goes through the context the core passes in.

import type { BaseCtx, InputCtx, RecordRow } from '@life/core';
import { addMonths, baht, monthDays, monthEnd, monthName, recipientKey } from './parse';

/** A spending record (`txn`). Money is Thai baht. */
export interface Txn {
  amount: number;
  /** The recipient as printed, Thai kept as it is. */
  recipient_raw: string | null;
  /** What I call it, once I have confirmed it. */
  name: string | null;
  category: string | null;
  suggested_name: string | null;
  suggested_category: string | null;
  labelled: boolean;
  labelled_at: number | null;
  needs_review: boolean;
  review_reason: string | null;
  ref: string | null;
  memo: string | null;
  note: string | null;
  input: 'slip' | 'form' | 'mail';
  file: string | null;
  sha256: string | null;
  mail: string | null;
}

export interface Payee { recipient_key: string; recipient_raw: string; name: string; category: string; count: number; last_used: number }

export type Ctx = BaseCtx & Pick<InputCtx, 'createJob'>;

export const txnOf = (r: RecordRow): Txn => r.data as unknown as Txn;
export const UNCATEGORISED = 'Uncategorised';

/** Shown for a transaction in lists: my name for it, else the suggestion, else what the slip says. */
export const label = (t: Txn): string => t.name ?? t.suggested_name ?? t.recipient_raw ?? t.note ?? 'Unknown';

export async function allTxns(ctx: BaseCtx, from?: string, to?: string): Promise<RecordRow[]> {
  return ctx.records.list({ type: 'txn', from, to, limit: 5000 });
}

export async function categories(ctx: BaseCtx): Promise<string[]> {
  return (await ctx.setting<string[]>('categories')) ?? [];
}

/** Refuses a category that is not in my list (when I have a list). */
export async function checkCategory(ctx: BaseCtx, category: string): Promise<string> {
  const list = await categories(ctx);
  const c = category.trim();
  if (!list.length) throw new Error('Set your spending categories in the admin panel (Units, Finance) first.');
  const hit = list.find(x => x.toLowerCase() === c.toLowerCase());
  if (!hit) throw new Error(`"${c}" is not one of your categories: ${list.join(', ')}.`);
  return hit;
}

/* ---------------- remembered recipients ---------------- */

export async function findPayee(ctx: BaseCtx, recipient: string | null): Promise<(Payee & { id: string }) | null> {
  const key = recipientKey(recipient);
  if (!key) return null;
  const rows = await ctx.records.list({ type: 'payee', limit: 5000 });
  const r = rows.find(p => (p.data as unknown as Payee).recipient_key === key);
  return r ? { ...(r.data as unknown as Payee), id: r.id } : null;
}

/** Remembers what I called a recipient, so the next slip from them arrives pre-filled. */
export async function rememberPayee(ctx: BaseCtx, recipient: string | null, name: string, category: string): Promise<void> {
  const key = recipientKey(recipient);
  if (!key || !recipient) return;
  const cur = await findPayee(ctx, recipient);
  const data: Payee = { recipient_key: key, recipient_raw: recipient, name, category, count: (cur?.count ?? 0) + 1, last_used: ctx.now().getTime() };
  if (cur) await ctx.records.update(cur.id, data as unknown as Record<string, unknown>);
  else await ctx.records.add({ type: 'payee', data: data as unknown as Record<string, unknown>, key: `payee:${key}` });
}

/* ---------------- a month's figures ---------------- */

export interface MonthFigures {
  month: string;
  txns: RecordRow[];
  total: number;
  byCategory: Map<string, number>;
  /** Category limits for that month only; empty when none were entered. */
  limits: { category: string; limit: number }[];
  /** The total limit: the one I set, else the sum of category limits, else null. */
  totalLimit: number | null;
  totalLimitSet: boolean;
  unlabelled: number;
  review: number;
}

export async function monthFigures(ctx: BaseCtx, month: string, txns?: RecordRow[]): Promise<MonthFigures> {
  const rows = txns ?? await allTxns(ctx, `${month}-01`, monthEnd(month));
  const byCategory = new Map<string, number>();
  let total = 0, unlabelled = 0, review = 0;
  for (const r of rows) {
    const t = txnOf(r);
    const a = Number(t.amount) || 0;
    total += a;
    const c = t.category ?? UNCATEGORISED;
    byCategory.set(c, (byCategory.get(c) ?? 0) + a);
    if (!t.labelled) unlabelled++;
    if (t.needs_review) review++;
  }
  const limits = ((await ctx.setting<{ category: string; limit: number }[]>('limits', { period: month })) ?? []).filter(l => l.limit > 0);
  const set = await ctx.setting<number>('total_limit', { period: month });
  const sum = limits.reduce((a, l) => a + l.limit, 0);
  return {
    month, txns: rows, total: round(total), byCategory, limits,
    totalLimit: set != null && set > 0 ? set : limits.length ? sum : null, totalLimitSet: set != null && set > 0, unlabelled, review,
  };
}

export const round = (v: number): number => Math.round(v * 100) / 100;
export const spentIn = (f: MonthFigures, category: string): number =>
  round([...f.byCategory].filter(([c]) => c.toLowerCase() === category.toLowerCase()).reduce((a, [, v]) => a + v, 0));

/** One line about the month's budget, for the batch, the brief and the board. */
export function budgetLine(f: MonthFigures): string {
  if (f.totalLimit == null) return `Spent ${baht(f.total)} in ${monthName(f.month)}. No limits are set for this month, so there are no budget warnings.`;
  return `Spent ${baht(f.total)} of ${baht(f.totalLimit)} in ${monthName(f.month)} (${Math.round((f.total / f.totalLimit) * 100)}%).`;
}

/* ---------------- budget warnings ---------------- */

export type Level = '80' | '100' | 'pace';
/** Pace warnings start once this much of the month has passed, so a payment on the 1st doesn't set one off. */
export const PACE_FROM_DAY = 8;

export interface Crossing { scope: string; level: Level; spent: number; limit: number; projected: number }

/** What a month's figures cross today. `day` is the Bangkok day of month (1–31). */
export function crossings(f: MonthFigures, day: number): Crossing[] {
  const out: Crossing[] = [];
  const scopes: [string, number, number][] = f.limits.map(l => [l.category, spentIn(f, l.category), l.limit]);
  if (f.totalLimit != null) scopes.push(['total', f.total, f.totalLimit]);
  const days = monthDays(f.month);
  for (const [scope, spent, limit] of scopes) {
    const projected = round((spent / Math.max(day, 1)) * days);
    const base = { scope, spent, limit, projected };
    if (spent >= limit) out.push({ ...base, level: '100' });
    else if (spent >= 0.8 * limit) out.push({ ...base, level: '80' });
    else if (day >= PACE_FROM_DAY && projected > limit) out.push({ ...base, level: 'pace' });
  }
  return out;
}

interface Alert { month: string; scope: string; level: Level; mailed: boolean; stale: boolean; superseded: boolean; round: number }

/**
 * Looks at the current month after spending changes. Each warning (80%, 100%,
 * pace) goes out once per category and month; a jump straight past 100% skips
 * the 80% one, and a pace warning comes only before 80%. The record's key makes
 * a second check do nothing; the send_alert job mails it.
 */
export async function checkBudget(ctx: Ctx, changedDay?: string): Promise<void> {
  const today = ctx.today();
  const month = today.slice(0, 7);
  if (changedDay && changedDay.slice(0, 7) !== month) return; // Only this month warns; a closed month is in its summary.
  const f = await monthFigures(ctx, month);
  if (f.totalLimit == null) return;
  const alerts = await ctx.records.list({ type: 'budget_alert', limit: 5000 });
  const mine = alerts.filter(a => (a.data as unknown as Alert).month === month);
  const find = (scope: string, level: Level) => mine.find(a => { const d = a.data as unknown as Alert; return d.scope === scope && d.level === level; });
  for (const c of crossings(f, Number(today.slice(8, 10)))) {
    if (c.level === 'pace' && (find(c.scope, '80') || find(c.scope, '100'))) continue;
    if (c.level === '100' && !find(c.scope, '80')) {
      await ctx.records.add({ type: 'budget_alert', data: { month, scope: c.scope, level: '80', mailed: false, stale: false, superseded: true, round: 0 }, key: `alert:${month}:${c.scope}:80` });
    }
    const ex = find(c.scope, c.level);
    const ad = ex?.data as unknown as Alert | undefined;
    if (ex && !ad!.stale) continue;
    let id: string, n = 0;
    if (ex) {
      n = (ad!.round ?? 0) + 1;
      await ctx.records.update(ex.id, { ...ex.data, stale: false, round: n });
      id = ex.id;
    } else {
      id = await ctx.records.add({ type: 'budget_alert', data: { month, scope: c.scope, level: c.level, mailed: false, stale: false, superseded: false, round: 0 }, key: `alert:${month}:${c.scope}:${c.level}` });
    }
    await ctx.createJob({ type: 'send_alert', input: { alert: id }, key: `alert:${id}:${n}` });
  }
}

/** Who got the most money, by the name shown for each transaction. */
export function topRecipients(txns: { data: Record<string, unknown> }[], n: number): { name: string; total: number; count: number }[] {
  const by = new Map<string, { name: string; total: number; count: number }>();
  for (const r of txns) {
    const t = r.data as unknown as Txn;
    const name = label(t);
    const cur = by.get(name) ?? { name, total: 0, count: 0 };
    cur.total = Math.round((cur.total + (Number(t.amount) || 0)) * 100) / 100;
    cur.count++;
    by.set(name, cur);
  }
  return [...by.values()].sort((a, b) => b.total - a.total).slice(0, n);
}

/** The months before `month` that have spending, oldest first (at most two years back). */
export async function earlierMonths(ctx: BaseCtx, month: string): Promise<string[]> {
  const from = `${addMonths(month, -24)}-01`;
  const rows = await allTxns(ctx, from, `${addMonths(month, -1)}-31`);
  return [...new Set(rows.map(r => r.day.slice(0, 7)))].filter(m => m < month).sort();
}
