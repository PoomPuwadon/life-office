// Mail to Finance: free text ("120 baht at 7-Eleven") or a receipt photo,
// parsed into transactions. Each is logged unlabelled, like a slip, and goes
// into the evening batch for me to confirm.

import { z } from 'zod';
import type { HandlerModule, JobHandler } from '@life/core';
import { categories, checkBudget } from '../lib/books';
import { baht, bkkDay } from '../lib/parse';
import { slipSchema, toTxn, type SlipReading } from '../lib/reading';

const mailSchema = z.object({
  transactions: z.array(slipSchema.omit({ is_slip: true, what_it_is: true })).describe('Every payment or purchase in the mail and its images. Empty if there is none.'),
  note: z.string().describe('One short sentence: what you found, or why there is nothing to log.'),
});

/** The fake provider can't read: it takes the first amount in the text, and the words after "at" as the recipient. */
function fakeParse(text: string): z.infer<typeof mailSchema> {
  const amount = text.match(/\d[\d,]*(?:\.\d{1,2})?/)?.[0] ?? null;
  if (!amount) return { transactions: [], note: 'The fake provider found no amount.' };
  const at = text.match(/(?:\bat\b|ที่)\s+([^\n,.]+)/i)?.[1]?.trim() ?? null;
  return {
    transactions: [{ amount_text: amount, amount: Number(amount.replace(/,/g, '')), amount_clear: true, recipient: at, date_text: null, ref: null, memo: null, suggested_name: at, suggested_category: null }],
    note: 'Read by the fake provider.',
  };
}

const handleMail: JobHandler = {
  type: 'handle_mail',
  usesModel: true,
  patience: 'now',
  label: 'Reading your mail',
  async run(ctx) {
    const mail = ctx.mail;
    if (!mail) return null;
    const images = mail.files.filter(f => (f.content_type ?? '').startsWith('image/')).map(f => f.id);
    await ctx.step(`Read "${mail.subject}"${images.length ? ` and ${images.length} image${images.length === 1 ? '' : 's'}` : ''}`);
    const cats = await categories(ctx);
    const text = `${mail.subject}\n\n${mail.body}`;
    const parsed = await ctx.model.object({
      prompt: [
        'The person sent this to log their spending. Find every payment or purchase in the text and in any receipt images.',
        'Copy amounts, names and dates exactly as written. Leave date_text null if no date is given.',
        cats.length ? `Categories to choose from for suggested_category: ${cats.join(', ')}.` : 'No categories are set yet, so give suggested_category as null.',
        '', `Subject: ${mail.subject}`, '', mail.body,
      ].join('\n'),
      images,
      schema: mailSchema,
      fake: () => fakeParse(text),
    });
    const lines: string[] = [];
    let i = 0;
    for (const t of parsed.transactions) {
      const reading: SlipReading = { ...t, is_slip: true, what_it_is: null };
      const { txn, at } = await toTxn(ctx, reading, mail.created_at, 'mail', { mail: mail.id, file: images[0] ?? null });
      await ctx.records.add({ type: 'txn', data: txn as unknown as Record<string, unknown>, occurredAt: at, source: 'mail', key: `mail:${mail.id}:${i++}` });
      lines.push(`- ${baht(txn.amount)}${txn.recipient_raw ? ` to ${txn.recipient_raw}` : ''} on ${bkkDay(at)}${txn.needs_review ? ` (needs a look: ${txn.review_reason})` : ''}`);
      await checkBudget(ctx, bkkDay(at));
    }
    await ctx.step(lines.length ? `Logged ${lines.length} transaction${lines.length === 1 ? '' : 's'}` : 'Found nothing to log');
    await ctx.send({
      to: 'me', kind: 'message', name: 'mail_reply', subject: `Re: ${mail.subject}`,
      body: lines.length
        ? `Logged ${lines.length === 1 ? 'this' : `these ${lines.length}`}. ${lines.length === 1 ? 'It goes' : 'They go'} into this evening's list for you to name and categorise.\n\n${lines.join('\n')}`
        : `I found no spending to log in this mail. ${parsed.note}`.trim(),
      thread: mail.thread_id, replyTo: mail.id, key: 'reply',
    });
    return { logged: lines.length };
  },
};

export const jobs: HandlerModule['jobs'] = [handleMail];
