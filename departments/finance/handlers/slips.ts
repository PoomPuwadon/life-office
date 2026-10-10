// K PLUS slips. The phone's folder sync uploads each slip image to the slips
// bucket; the core hands the new file to this input, which creates a job; the
// bookkeeper is called, walks back and reads the slip with a vision model.

import type { BucketItem, HandlerModule, InputHandler, JobHandler } from '@life/core';
import { allTxns, categories, checkBudget, type Txn } from '../lib/books';
import { baht, bkkDay } from '../lib/parse';
import { cannedReading, slipSchema, toTxn } from '../lib/reading';

const slipInput: InputHandler = {
  source: 'bucket:slips',
  async handle(ctx, item) {
    const i = item as BucketItem;
    // The job key is the file's hash: the same image uploaded again is not read twice.
    const job = await ctx.createJob({
      type: 'read_slip', key: `slip:${i.sha256}`,
      input: { file: i.file.id, name: i.file.name, sha256: i.sha256, key: i.key, uploaded_at: i.uploaded_at },
    });
    return { accepted: job != null };
  },
};

interface SlipJob { file: string; name: string | null; sha256: string; key: string; uploaded_at: number }

const readSlip: JobHandler = {
  type: 'read_slip',
  usesModel: true,
  patience: 'now',
  label: 'Reading a slip',
  async run(ctx, input) {
    const j = input as SlipJob;
    const f = await ctx.files.get(j.file);
    if (!f) throw new Error(`The slip file ${j.name ?? j.file} is missing.`);
    await ctx.step(`Looked at ${j.name ?? 'the slip'}`);
    const cats = await categories(ctx);
    const reading = await ctx.model.object({
      prompt: [
        'This image was saved from a Thai banking app (usually K PLUS). Read the payment slip.',
        cats.length ? `Categories to choose from for suggested_category: ${cats.join(', ')}.` : 'No categories are set yet, so give suggested_category as null.',
        'Copy text exactly as printed. If it is not a payment slip or receipt, set is_slip to false.',
      ].join('\n'),
      images: [j.file],
      schema: slipSchema,
      fake: () => cannedReading(f.bytes),
    });
    if (!reading.is_slip) {
      await ctx.step(`It is not a payment slip${reading.what_it_is ? ` (${reading.what_it_is})` : ''}`);
      await ctx.send({
        to: 'me', kind: 'message', name: 'slip_unreadable', subject: `Not a slip: ${j.name ?? 'an upload'}`,
        body: `${j.name ?? 'This file'} came from the slips folder, but it doesn't look like a payment slip${reading.what_it_is ? `: it looks like ${reading.what_it_is.trim().replace(/\.$/, '')}` : ''}. Nothing was logged. If it was a payment, log it with the spending form.`,
        files: [j.file], key: 'not-a-slip',
      });
      return { logged: false };
    }
    const { txn, at } = await toTxn(ctx, reading, j.uploaded_at, 'slip', { file: j.file, sha256: j.sha256 });
    if (txn.ref) {
      const dup = (await allTxns(ctx)).find(r => (r.data as unknown as Txn).ref === txn.ref);
      if (dup) {
        await ctx.step(`Already logged (same reference number ${txn.ref})`);
        return { logged: false, duplicate: dup.id };
      }
    }
    const id = await ctx.records.add({ type: 'txn', data: txn as unknown as Record<string, unknown>, occurredAt: at, source: 'slip', key: txn.ref ? `ref:${txn.ref}` : `sha:${j.sha256}` });
    await ctx.step(`Logged ${baht(txn.amount)} to ${txn.recipient_raw ?? 'an unknown recipient'}${txn.needs_review ? ' (needs a look)' : ''}`);
    await checkBudget(ctx, bkkDay(at));
    return { logged: true, txn: id, needs_review: txn.needs_review };
  },
};

export const jobs: HandlerModule['jobs'] = [readSlip];
export const inputs: HandlerModule['inputs'] = [slipInput];
