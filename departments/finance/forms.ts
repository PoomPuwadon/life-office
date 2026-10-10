// The spending form: amount, category, note, date. It saves a transaction at
// once, already labelled because I chose the category. No carrier, no model.

import { z } from 'zod';
import type { FormDef } from '@life/core';
import { checkBudget, checkCategory, type Txn } from './lib/books';
import { bkkDay } from './lib/parse';

export const forms: FormDef[] = [{
  id: 'spend',
  title: 'Log spending',
  schema: z.object({
    amount: z.number().positive().describe('Amount (฿)'),
    category: z.string().trim().min(1).describe('Category'),
    note: z.string().trim().max(200).optional().describe('Note'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional().describe('Date, YYYY-MM-DD (today if empty)'),
  }),
  async save(ctx, v) {
    const category = await checkCategory(ctx, String(v.category));
    const now = ctx.now().getTime();
    const day = (v.date as string | undefined) ?? ctx.today();
    // A past day is logged at noon Bangkok time; today at the current time.
    const at = day === ctx.today() ? now : Date.parse(`${day}T12:00:00+07:00`);
    if (at > now + 60_000) throw new Error('The date is in the future.');
    const note = (v.note as string | undefined) || null;
    const txn: Txn = {
      amount: Math.round(Number(v.amount) * 100) / 100, recipient_raw: null, name: note ?? category, category,
      suggested_name: null, suggested_category: null, labelled: true, labelled_at: now, needs_review: false, review_reason: null,
      ref: null, memo: null, note, input: 'form', file: null, sha256: null, mail: null,
    };
    const id = await ctx.records.add({ type: 'txn', data: txn as unknown as Record<string, unknown>, occurredAt: at, source: 'form' });
    await checkBudget(ctx, bkkDay(at));
    return id;
  },
}];
