// The bookkeeper's script jobs: no model, no cost. The evening batch, budget
// warnings, the month close and the brief line.

import type { HandlerModule, JobHandler } from '@life/core';
import { allTxns, budgetLine, categories, crossings, earlierMonths, monthFigures, spentIn, topRecipients, txnOf, type Level, UNCATEGORISED } from '../lib/books';
import { addMonths, baht, monthDays, monthName, shortDay } from '../lib/parse';

/** One mail listing every transaction still unlabelled, older ones included, each with its own action. */
const eveningBatch: JobHandler = {
  type: 'evening_batch',
  usesModel: false,
  patience: 'now',
  label: 'Compiling the evening batch',
  async run(ctx) {
    const open = (await allTxns(ctx)).filter(r => !txnOf(r).labelled).sort((a, b) => a.occurred_at - b.occurred_at);
    if (!open.length) {
      await ctx.step('Nothing to label today');
      return { listed: 0 };
    }
    const cats = await categories(ctx);
    const choices = cats.map(c => ({ id: c, name: c }));
    const month = await monthFigures(ctx, ctx.today().slice(0, 7));
    const review = open.filter(r => txnOf(r).needs_review).length;
    const lines = open.map(r => {
      const t = txnOf(r);
      return `- ${shortDay(r.day)}: ${baht(t.amount)} to ${t.recipient_raw ?? t.note ?? 'unknown'}${t.memo ? ` ("${t.memo}")` : ''}${t.needs_review ? `. Needs a look: ${t.review_reason}` : ''}`;
    });
    const body = [
      `${open.length} transaction${open.length === 1 ? '' : 's'} to name and categorise${review ? `, ${review} with an amount or date to check` : ''}. Suggestions are filled in; confirm or change each one.`,
      '', ...lines, '', budgetLine(month),
      ...(cats.length ? [] : ['', 'You have no spending categories yet. Add them in the admin panel (Units, Finance) before answering.']),
    ].join('\n');
    await ctx.send({
      to: 'me', kind: 'action_request', name: 'evening_batch',
      subject: `To label: ${open.length} transaction${open.length === 1 ? '' : 's'}`, body,
      actions: open.map(r => {
        const t = txnOf(r);
        return {
          use: t.needs_review ? 'label_review' : 'label',
          label: `${shortDay(r.day)} · ${baht(t.amount)} · ${t.recipient_raw ?? t.note ?? 'unknown'}`,
          args: {
            txn: r.id,
            defaults: { name: t.name ?? t.suggested_name ?? undefined, category: t.category ?? t.suggested_category ?? undefined, ...(t.needs_review ? { amount: t.amount || undefined } : {}) },
            choices: { category: choices },
          },
        };
      }),
      key: 'batch',
    });
    await ctx.step(`Listed ${open.length} to label`);
    return { listed: open.length, review };
  },
};

interface AlertData { month: string; scope: string; level: Level; mailed: boolean; stale: boolean; superseded: boolean }

/** Mails one budget warning, unless it went already or is no longer true. */
const sendAlert: JobHandler = {
  type: 'send_alert',
  usesModel: false,
  patience: 'now',
  label: 'Sending a budget warning',
  async run(ctx, input) {
    const rec = await ctx.records.get((input as { alert: string }).alert);
    if (!rec) return null;
    const a = rec.data as unknown as AlertData;
    if (a.mailed || a.superseded) return { sent: false };
    const today = ctx.today();
    const f = await monthFigures(ctx, a.month);
    const now = a.month === today.slice(0, 7) ? crossings(f, Number(today.slice(8, 10))) : [];
    const c = now.find(x => x.scope === a.scope && (x.level === a.level || (a.level !== '100' && x.level === '100') || (a.level === 'pace' && x.level === '80')));
    if (!c) {
      await ctx.records.update(rec.id, { ...rec.data, stale: true });
      await ctx.step('No longer true; not sent');
      return { sent: false };
    }
    const what = a.scope === 'total' ? 'your total' : a.scope;
    const pct = Math.round((c.spent / c.limit) * 100);
    const day = Number(today.slice(8, 10));
    const m = monthName(a.month);
    const mail = a.level === '100'
      ? { name: 'budget_reached', subject: `Limit reached: ${a.scope === 'total' ? 'total' : a.scope} (${m})`,
          body: `You have spent ${baht(c.spent)} of your ${baht(c.limit)} limit for ${what} in ${m} (${pct}%).` }
      : a.level === '80'
        ? { name: 'budget_warning', subject: `${pct}% of ${a.scope === 'total' ? 'the total' : a.scope} used (${m})`,
            body: `You have spent ${baht(c.spent)} of your ${baht(c.limit)} limit for ${what} in ${m}, with ${monthDays(a.month) - day} days left.` }
        : { name: 'budget_warning', subject: `On pace to go over: ${a.scope === 'total' ? 'total' : a.scope} (${m})`,
            body: `You have spent ${baht(c.spent)} on ${what} by day ${day} of ${monthDays(a.month)}. At this pace that is about ${baht(c.projected)} by the end of ${m}, against a limit of ${baht(c.limit)}.` };
    await ctx.send({ to: 'me', kind: 'report', name: mail.name, subject: mail.subject, body: mail.body, meta: { month: a.month, scope: a.scope, level: a.level }, key: 'alert' });
    await ctx.records.update(rec.id, { ...rec.data, mailed: true });
    await ctx.step(`Warned: ${mail.subject}`);
    return { sent: true };
  },
};

/** On the 1st: a summary of last month (and any earlier month not closed yet) in memory, with that month's own limits. */
const monthClose: JobHandler = {
  type: 'month_close',
  usesModel: false,
  patience: 'can_wait',
  label: 'Closing the month',
  async run(ctx, input) {
    const day = (input as { day?: string } | null)?.day ?? ctx.today();
    const current = day.slice(0, 7);
    const months = [...new Set([...(await earlierMonths(ctx, current)), addMonths(current, -1)])].sort();
    const closed: string[] = [];
    for (const month of months) {
      if ((await ctx.memory.read({ kind: 'month_close', period: month, limit: 1 })).some(e => e.period === month && e.unit_id === ctx.unit)) continue;
      const f = await monthFigures(ctx, month);
      const cats = [...new Set([...f.limits.map(l => l.category), ...f.byCategory.keys()])];
      const rows = cats.map(c => {
        const limit = f.limits.find(l => l.category.toLowerCase() === c.toLowerCase())?.limit ?? null;
        return { category: c, spent: spentIn(f, c), limit };
      }).sort((a, b) => b.spent - a.spent);
      const top = topRecipients(f.txns, 5);
      const under = f.totalLimit == null ? null : f.total <= f.totalLimit;
      const body = [
        budgetLine(f),
        f.totalLimit == null ? '' : under ? 'Under budget.' : `Over budget by ${baht(f.total - f.totalLimit)}.`,
        '', 'By category:',
        ...rows.map(r => `- ${r.category}: ${baht(r.spent)}${r.limit != null ? ` of ${baht(r.limit)}` : r.category === UNCATEGORISED ? '' : ' (no limit)'}`),
        ...(top.length ? ['', 'Top recipients:', ...top.map(t => `- ${t.name}: ${baht(t.total)} (${t.count}×)`)] : []),
        '', `${f.txns.length} transactions${f.unlabelled ? `, ${f.unlabelled} still unlabelled at close` : ''}.`,
      ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
      await ctx.memory.write({
        kind: 'month_close', title: `Finance, ${monthName(month)}`, body, period: month, tags: ['finance', 'budget'],
        data: { month, total: f.total, total_limit: f.totalLimit, total_limit_set: f.totalLimitSet, limits: f.limits, categories: rows, top, under_budget: under, transactions: f.txns.length, unlabelled: f.unlabelled },
        key: `month_close:${month}`,
      });
      closed.push(month);
      await ctx.step(`Closed ${monthName(month)}`);
    }
    return { closed };
  },
};

const briefLine: JobHandler = {
  type: 'brief_line',
  usesModel: false,
  patience: 'can_wait',
  label: 'Writing a brief line',
  async run(ctx) {
    const f = await monthFigures(ctx, ctx.today().slice(0, 7));
    const open = (await allTxns(ctx)).filter(r => !txnOf(r).labelled);
    const review = open.filter(r => txnOf(r).needs_review).length;
    return `${budgetLine(f)}${open.length ? ` ${open.length} to label${review ? `, ${review} to check` : ''}.` : ''}`;
  },
};

export const jobs: HandlerModule['jobs'] = [eveningBatch, sendAlert, monthClose, briefLine];
