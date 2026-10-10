// What my answers to Finance's mail do. Each line of the evening batch is one
// action: name and categorise a transaction (and correct a flagged amount).

import { z } from 'zod';
import type { ActionDef, InputCtx } from '@life/core';
import { checkBudget, checkCategory, rememberPayee, txnOf } from './lib/books';

async function labelTxn(ctx: InputCtx, args: Record<string, unknown> | null, v: { name: string; category: string; amount?: number }): Promise<void> {
  const rec = await ctx.records.get(String(args?.txn ?? ''));
  if (!rec) return; // Deleted since the mail was sent: nothing to label.
  const category = await checkCategory(ctx, v.category);
  const t = txnOf(rec);
  const corrected = v.amount != null && v.amount > 0;
  await ctx.records.update(rec.id, {
    ...rec.data, name: v.name.trim(), category, labelled: true, labelled_at: ctx.now().getTime(),
    ...(corrected ? { amount: Math.round(v.amount! * 100) / 100, needs_review: false, review_reason: null } : {}),
  });
  await rememberPayee(ctx, t.recipient_raw, v.name.trim(), category);
  await checkBudget(ctx, rec.day);
}

const name = z.string().trim().min(1).max(120).describe('Name');
const category = z.string().trim().min(1).describe('Category');

export const actions: ActionDef[] = [
  {
    id: 'label',
    label: 'Name and categorise',
    input: z.object({ name, category }),
    apply: (ctx, _mail, input, args) => labelTxn(ctx, args, input as { name: string; category: string }),
  },
  {
    id: 'label_review',
    label: 'Check the amount, then name and categorise',
    input: z.object({ amount: z.number().positive().describe('Amount (฿)'), name, category }),
    apply: (ctx, _mail, input, args) => labelTxn(ctx, args, input as { name: string; category: string; amount: number }),
  },
];
