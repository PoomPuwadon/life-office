// Mail to Finance: free text ("120 baht at 7-Eleven"), receipt photos, or
// instructions about payments already logged ("ignore the 0.1 baht one", "the
// dates are wrong"). The model sees the thread and the recent payments, and
// answers with new payments, changes to logged ones and a short reply. New
// payments are logged unlabelled, like a slip, and go into the evening batch.

import { z } from 'zod';
import type { HandlerModule, JobCtx, JobHandler, MailInfo, RecordRow } from '@life/core';
import { allTxns, categories, checkBudget, label, round, txnOf } from '../lib/books';
import { baht, bkkDay, parseSlipDate, shortDay } from '../lib/parse';
import { slipSchema, toTxn, type SlipReading } from '../lib/reading';

/** How far back the logged payments shown to the model go. */
const KNOWN_DAYS = 45;
const DAY = 86400_000;

const newTxn = slipSchema.omit({ is_slip: true, what_it_is: true }).extend({
  date_text: z.string().nullable().describe('The day it was paid as YYYY-MM-DD, worked out from what is written ("6 oct", "yesterday") using today\'s date. Null if the mail gives no date.'),
});

const change = z.object({
  id: z.string().describe('The id of a logged payment from the list, e.g. "p3".'),
  remove: z.boolean().describe('True to remove it: the person says to ignore or delete it, or it was logged twice.'),
  amount: z.number().nullable().describe('The corrected amount in baht, or null to keep it.'),
  date: z.string().nullable().describe('The corrected day as YYYY-MM-DD, or null to keep it.'),
  name: z.string().nullable().describe('A new name for it, or null to keep it.'),
  category: z.string().nullable().describe('A category from the list, or null to keep it.'),
});

const mailSchema = z.object({
  transactions: z.array(newTxn).describe('New payments to log, from the mail and its images, that are not already in the list of logged payments. Empty if there are none.'),
  changes: z.array(change).describe('Changes the person asks for to payments already logged. A correction of a logged payment is a change here, never a new payment.'),
  answer: z.string().describe('A short reply to the person, in their language: what you did, or the answer to their question. Do not list the payments; that is added below it.'),
});
type MailReading = z.infer<typeof mailSchema>;

/**
 * The fake provider can't read. A test mail whose body is {"canned_mail": {...}}
 * gets that answer; otherwise it takes the first amount in the text, and the
 * words after "at" as the recipient.
 */
function fakeParse(body: string, text: string): MailReading {
  try {
    const v = JSON.parse(body) as { canned_mail?: MailReading };
    if (v.canned_mail) return v.canned_mail;
  } catch { /* plain text */ }
  const amount = text.match(/\d[\d,]*(?:\.\d{1,2})?/)?.[0] ?? null;
  if (!amount) return { transactions: [], changes: [], answer: 'The fake provider found no amount.' };
  const at = text.match(/(?:\bat\b|ที่)\s+([^\n,.]+)/i)?.[1]?.trim() ?? null;
  return {
    transactions: [{ amount_text: amount, amount: Number(amount.replace(/,/g, '')), amount_clear: true, recipient: at, date_text: null, ref: null, memo: null, suggested_name: at, suggested_category: null }],
    changes: [],
    answer: 'Read by the fake provider.',
  };
}

/** Recent payments plus any this thread is about (an evening batch's lines, or ones logged from it), as p1, p2, … */
async function knownPayments(ctx: JobCtx, mail: MailInfo, thread: MailInfo[]): Promise<{ ids: Map<string, RecordRow>; inThread: Set<string> }> {
  const now = ctx.now().getTime();
  const rows = await allTxns(ctx, bkkDay(now - KNOWN_DAYS * DAY), bkkDay(now + DAY));
  const threadMail = new Set(thread.map(m => m.id));
  const inThread = new Set<string>(rows.filter(r => threadMail.has(String(txnOf(r).mail))).map(r => r.id));
  for (const m of thread) for (const a of m.actions) if (a.args?.txn) inThread.add(String(a.args.txn));
  for (const id of inThread) {
    if (rows.some(r => r.id === id)) continue;
    const r = await ctx.records.get(id);
    if (r && r.type === 'txn') rows.push(r);
  }
  rows.sort((a, b) => a.occurred_at - b.occurred_at);
  const ids = new Map<string, RecordRow>();
  rows.slice(-200).forEach((r, i) => ids.set(`p${i + 1}`, r));
  return { ids, inThread };
}

function paymentLine(id: string, r: RecordRow, inThread: boolean): string {
  const t = txnOf(r);
  const named = t.labelled ? `, named "${t.name}" (${t.category})` : `, not named yet${t.suggested_name ? ` (suggested "${t.suggested_name}")` : ''}`;
  return `${id}: ${r.day}, ${baht(t.amount)}${t.recipient_raw ? ` to ${t.recipient_raw}` : ''}${t.note ? ` "${t.note}"` : ''}${named}${inThread ? ', in this conversation' : ''}`;
}

const summary = (r: RecordRow): string => `${baht(txnOf(r).amount)} ${label(txnOf(r))} on ${shortDay(r.day)}`;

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
    const thread = (await ctx.thread(mail.thread_id)).filter(m => m.id !== mail.id && m.created_at <= mail.created_at).slice(-8);
    const { ids, inThread } = await knownPayments(ctx, mail, thread);
    const today = bkkDay(ctx.now().getTime());
    const parsed = await ctx.model.object({
      prompt: [
        'The person sent you this mail. It may log new spending, correct or remove payments already logged, or ask you something. Do what it asks.',
        `Today is ${today} (Asia/Bangkok).`,
        'For new payments, copy amounts and names exactly as written.',
        cats.length ? `Categories: ${cats.join(', ')}.` : 'No categories are set yet, so give categories as null.',
        '',
        thread.length ? 'Earlier mail in this conversation, oldest first:' : 'This mail starts a new conversation.',
        ...thread.map(m => `--- ${m.from_tray === mail.to_tray ? 'You (Finance)' : 'The person'}, ${bkkDay(m.created_at)}: ${m.subject}\n${m.body.slice(0, 1500)}`),
        '',
        ids.size ? 'Payments already logged:' : 'No payments are logged yet.',
        ...[...ids].map(([id, r]) => paymentLine(id, r, inThread.has(r.id))),
        '',
        '--- The new mail:', `Subject: ${mail.subject}`, '', mail.body,
      ].join('\n'),
      images,
      schema: mailSchema,
      fake: () => fakeParse(mail.body, `${mail.subject}\n\n${mail.body}`),
    });

    const days = new Set<string>();
    const added: string[] = [];
    let i = 0;
    for (const t of parsed.transactions) {
      const reading: SlipReading = { ...t, is_slip: true, what_it_is: null };
      const { txn, at } = await toTxn(ctx, reading, mail.created_at, 'mail', { mail: mail.id, file: images[0] ?? null });
      await ctx.records.add({ type: 'txn', data: txn as unknown as Record<string, unknown>, occurredAt: at, source: 'mail', key: `mail:${mail.id}:${i++}` });
      added.push(`- ${baht(txn.amount)}${txn.recipient_raw ? ` to ${txn.recipient_raw}` : ''} on ${shortDay(bkkDay(at))}${txn.needs_review ? ` (needs a look: ${txn.review_reason})` : ''}`);
      days.add(bkkDay(at));
    }

    const changed: string[] = [];
    for (const ch of parsed.changes) {
      const row = ids.get(ch.id.trim());
      if (!row) continue;
      const t = txnOf(row);
      if (ch.remove) {
        await ctx.records.remove(row.id);
        changed.push(`- Removed ${summary(row)}`);
        days.add(row.day);
        continue;
      }
      const data: Record<string, unknown> = { ...row.data };
      const edits: string[] = [];
      if (ch.amount != null && ch.amount > 0 && round(ch.amount) !== t.amount) {
        Object.assign(data, { amount: round(ch.amount), needs_review: false, review_reason: null });
        edits.push(`amount ${baht(t.amount)} → ${baht(ch.amount)}`);
      }
      if (ch.name?.trim()) {
        data[t.labelled ? 'name' : 'suggested_name'] = ch.name.trim();
        edits.push(`name → ${ch.name.trim()}`);
      }
      const cat = ch.category && cats.find(x => x.toLowerCase() === ch.category!.trim().toLowerCase());
      if (cat) {
        data[t.labelled ? 'category' : 'suggested_category'] = cat;
        edits.push(`category → ${cat}`);
      }
      const date = parseSlipDate(ch.date, ctx.now().getTime());
      const newDay = date ? bkkDay(date.at) : row.day;
      if (newDay !== row.day) {
        // Same time of day, on the new day. The core takes occurred_at in the data as the record's new time.
        const timeOfDay = row.occurred_at - Date.parse(`${row.day}T00:00:00+07:00`);
        data.occurred_at = Date.parse(`${newDay}T00:00:00+07:00`) + timeOfDay;
        edits.push(`day ${shortDay(row.day)} → ${shortDay(newDay)}`);
        days.add(newDay);
      }
      if (edits.length) {
        await ctx.records.update(row.id, data);
        days.add(row.day);
      }
      if (edits.length) changed.push(`- ${summary(row)}: ${edits.join(', ')}`);
    }
    for (const d of days) await checkBudget(ctx, d);

    await ctx.step([
      added.length ? `Logged ${added.length} transaction${added.length === 1 ? '' : 's'}` : '',
      changed.length ? `Changed ${changed.length}` : '',
    ].filter(Boolean).join(', ') || 'Nothing to log or change');
    const body = [
      parsed.answer.trim(),
      added.length ? `Logged ${added.length === 1 ? 'this' : `these ${added.length}`}. ${added.length === 1 ? 'It goes' : 'They go'} into this evening's list for you to name and categorise.\n${added.join('\n')}` : '',
      changed.length ? `Changed:\n${changed.join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
    await ctx.send({
      to: 'me', kind: 'message', name: 'mail_reply', subject: mail.subject.startsWith('Re:') ? mail.subject : `Re: ${mail.subject}`,
      body: body || 'I found nothing to log or change in this mail.',
      thread: mail.thread_id, replyTo: mail.id, key: 'reply',
    });
    return { logged: added.length, changed: changed.length };
  },
};

export const jobs: HandlerModule['jobs'] = [handleMail];
