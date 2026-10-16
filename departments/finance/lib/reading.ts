// Turning what a model read (from a slip, a receipt or a mail) into a
// transaction. The amount and date are checked in code, not trusted.

import { z } from 'zod';
import type { BaseCtx } from '@life/core';
import { categories, findPayee, type Txn } from './books';
import { baht, parseAmount, parseSlipDate } from './parse';

export const slipSchema = z.object({
  is_slip: z.boolean().describe('True if this is a payment or transfer slip (or a receipt) showing money paid out.'),
  what_it_is: z.string().nullable().describe('If is_slip is false: what the image shows instead, in a few words (e.g. "a QR code for receiving money"). Otherwise null.'),
  amount_text: z.string().nullable().describe('The amount paid, exactly as printed, e.g. "1,250.00". Null if there is none.'),
  amount: z.number().nullable().describe('The same amount as a number of baht. Null if unclear.'),
  amount_clear: z.boolean().describe('False if any digit of the amount is hard to read or there are several candidate amounts.'),
  recipient: z.string().nullable().describe('Who was paid, exactly as printed (often Thai). Leave out the account number.'),
  date_text: z.string().nullable().describe('The transaction date and time exactly as printed, e.g. "10 ต.ค. 69 14:32 น.".'),
  ref: z.string().nullable().describe('The reference number (เลขที่รายการ), exactly as printed. Null if there is none.'),
  memo: z.string().nullable().describe('The memo or note (บันทึกช่วยจำ), if any.'),
  suggested_name: z.string().nullable().describe('A short, plain name for the recipient, e.g. a shop or person.'),
  suggested_category: z.string().nullable().describe('The best category from the list given, or null if none fits.'),
});
export type SlipReading = z.infer<typeof slipSchema>;

/**
 * The fake provider (tests, demo, local dev) can't see images. A test "slip" is
 * a JSON file {"canned_slip": {...}} holding what a model would answer; any
 * other file gets a reading that is plainly marked as fake.
 */
export function cannedReading(bytes: ArrayBuffer | null): SlipReading {
  if (bytes) {
    try {
      const v = JSON.parse(new TextDecoder().decode(bytes)) as { canned_slip?: SlipReading };
      if (v.canned_slip) return v.canned_slip;
    } catch { /* a real image */ }
  }
  return {
    is_slip: true, what_it_is: null, amount_text: null, amount: null, amount_clear: false, recipient: 'FAKE PROVIDER: this slip was not really read',
    date_text: null, ref: null, memo: null, suggested_name: null, suggested_category: null,
  };
}


/** The reading becomes a transaction. Pure apart from the payee lookup, so mail parsing shares it. */
export async function toTxn(ctx: BaseCtx, r: SlipReading, near: number, input: Txn['input'], extra: Partial<Txn>): Promise<{ txn: Txn; at: number }> {
  const reasons: string[] = [];
  const fromText = parseAmount(r.amount_text);
  const amount = fromText ?? (r.amount != null && r.amount > 0 ? Math.round(r.amount * 100) / 100 : null);
  if (amount == null) reasons.push('no amount could be read');
  else if (!r.amount_clear) reasons.push('the amount is hard to read');
  else if (fromText != null && r.amount != null && Math.abs(fromText - r.amount) > 0.005) reasons.push(`the amount reads as ${baht(fromText)} or ${baht(r.amount)}`);
  const date = parseSlipDate(r.date_text, near);
  if (!date && input === 'slip') reasons.push('no date could be read, so the upload time is used');
  else if (!date && r.date_text) reasons.push(`the date "${r.date_text}" could not be read, so the mail's date is used`);
  const payee = await findPayee(ctx, r.recipient);
  const cats = await categories(ctx);
  const suggestedCat = r.suggested_category && cats.find(c => c.toLowerCase() === r.suggested_category!.toLowerCase());
  return {
    at: date?.at ?? near,
    txn: {
      amount: amount ?? 0, recipient_raw: r.recipient?.trim() || null, name: null, category: null,
      suggested_name: payee?.name ?? (r.suggested_name?.trim() || r.recipient?.trim() || null),
      suggested_category: payee?.category ?? suggestedCat ?? null,
      labelled: false, labelled_at: null, needs_review: reasons.length > 0, review_reason: reasons.join('; ') || null,
      ref: r.ref?.replace(/\s+/g, '') || null, memo: r.memo?.trim() || null, note: null, input,
      file: null, sha256: null, mail: null, ...extra,
    },
  };
}

