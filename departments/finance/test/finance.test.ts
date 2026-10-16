// Finance, end to end, with the fake provider. A "slip" here is a JSON file
// holding the model's canned reading (lib/reading.ts), uploaded to the slips
// bucket; local dev gets no R2 events, so the test hands the event R2 would
// send to the core's entry point, exactly as the uploads queue does.

import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { handleBucketEvent } from '../../../core/src/buckets';
import { tick } from '../../../core/src/cron';
import { all, first } from '../../../core/src/db';
import { createJob } from '../../../core/src/jobs/create';
import { createMail } from '../../../core/src/mail';
import { answerMail } from '../../../core/src/mail-actions';
import { setAgentProviders } from '../../../core/src/providers/models';
import { GLOBAL, putSetting } from '../../../core/src/settings';
import { streakSummary } from '../../../core/src/streaks';
import { baseCtx, inputCtx } from '../../../core/src/unitctx';
import { Harness, testEnv } from '../../../core/test/harness';
import { forms } from '../forms';
import type { SlipReading } from '../lib/reading';

const slips = () => (testEnv as unknown as { BUCKET_SLIPS: R2Bucket }).BUCKET_SLIPS;
let n = 0;

const reading = (o: Partial<SlipReading>): SlipReading => ({
  is_slip: true, what_it_is: null, amount_text: '250.00', amount: 250, amount_clear: true, recipient: 'นาย สมชาย ใจดี',
  date_text: '10 ต.ค. 69 12:15 น.', ref: null, memo: null, suggested_name: 'Somchai', suggested_category: 'Food', ...o,
});

/** Puts a canned slip in the bucket and delivers the event R2 would send. */
async function upload(h: Harness, r: SlipReading, key = `KPlus/slip-${++n}-${Math.random().toString(36).slice(2)}.jpg`): Promise<void> {
  const o = await slips().put(key, JSON.stringify({ canned_slip: r }));
  await handleBucketEvent(h.ctx, { action: 'PutObject', bucket: 'life-office-slips', object: { key, size: o!.size, eTag: o!.etag } });
  await h.run(5 * 60_000);
}

async function setup(opts: { limits?: boolean } = {}): Promise<Harness> {
  const h = await new Harness().init(); // Monday 12 Oct 2026, 10:00 in Bangkok
  const l = await slips().list();
  if (l.objects.length) await slips().delete(l.objects.map(o => o.key));
  await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
  await setAgentProviders(h.ctx, 'finance.bookkeeper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
  // Dated early, so requests through the API (real clock) see them too.
  await putSetting(h.ctx, { scope: 'finance', key: 'categories', value: ['Food', 'Transport', 'Bills'], effective_from: '2026-01-01' });
  if (opts.limits !== false) {
    await putSetting(h.ctx, { scope: 'finance', key: 'limits', value: [{ category: 'Food', limit: 1000 }, { category: 'Transport', limit: 500 }], period: '2026-10' });
  }
  return h;
}

const txns = async (h: Harness) => (await all<{ id: string; day: string; data: string }>(h.ctx,
  "SELECT id, day, data FROM records WHERE unit_id = 'finance' AND type = 'txn' AND deleted_at IS NULL ORDER BY occurred_at")).map(r => ({ id: r.id, day: r.day, ...JSON.parse(r.data) }));
const myMail = (h: Harness, name: string) => all<{ id: string; subject: string; body: string; urgency: string; status: string; actions: string; push: string }>(h.ctx,
  "SELECT * FROM mail WHERE to_tray = 'hq:me' AND from_tray = 'unit:finance' AND name = ? ORDER BY created_at", name);
const board = async (h: Harness) => (await import('../board')).board(baseCtx(h.ctx, 'finance')) as Promise<{ kind: string; title: string; value?: string; sub?: string; bars?: { label: string; value: number; max?: number }[]; items?: { text: string; sub?: string }[] }[]>;

/** A mail body the fake provider answers with, as a model would (handlers/mail.ts). */
const canned = (o: Record<string, unknown>) => JSON.stringify({ canned_mail: { transactions: [], changes: [], answer: 'Done.', ...o } });
const mtx = (amount: number, date_text: string | null, recipient = 'Grab') => ({
  amount_text: String(amount), amount, amount_clear: true, recipient, date_text, ref: null, memo: null, suggested_name: recipient, suggested_category: null,
});
const change = (id: string, o: Record<string, unknown>) => ({ id, remove: false, amount: null, date: null, name: null, category: null, ...o });

/** Moves the clock to a Bangkok time today and runs the minute tick (schedules), then the queues. */
async function at(h: Harness, hhmm: string): Promise<void> {
  h.t = Date.parse(`2026-10-12T${hhmm}:00+07:00`);
  await tick(h.ctx);
  await h.run(10 * 60_000);
}

describe('Finance: a slip becomes a transaction, shows in the evening batch and moves the budget', () => {
  it('runs the whole way', async () => {
    const h = await setup();

    // 1. The slip arrives, the bookkeeper is called back from its break, reads it and logs it.
    await upload(h, reading({ ref: '015285091512ABC1234', memo: 'ข้าวมันไก่' }));
    expect((await h.events('agent.called')).some(e => e.agent_id === 'finance.bookkeeper')).toBe(true);
    let t = await txns(h);
    expect(t.length).toBe(1);
    expect(t[0]).toMatchObject({
      day: '2026-10-10', amount: 250, recipient_raw: 'นาย สมชาย ใจดี', labelled: false, category: null,
      suggested_name: 'Somchai', suggested_category: 'Food', needs_review: false, ref: '015285091512ABC1234', memo: 'ข้าวมันไก่', input: 'slip',
    });

    // 2. It counts toward the total straight away.
    let w = await board(h);
    expect(w.find(x => x.title === 'Spent this month')).toMatchObject({ value: '฿250', sub: 'of ฿1,500 (17%)' });
    expect(w.find(x => x.title === 'By category')!.bars).toContainEqual({ label: 'Uncategorised', value: 250, max: undefined });
    expect(w.find(x => x.title === 'Waiting to be labelled')).toMatchObject({ kind: 'list', items: [{ text: '10 Oct · ฿250 · Somchai', sub: 'Suggested category: Food' }] });

    // 3. At 21:00 the evening batch lists it, pre-filled, with a routine push.
    await at(h, '21:00');
    const [batch] = await myMail(h, 'evening_batch');
    expect(batch.status).toBe('delivered');
    expect(batch.push).toBe('routine');
    const actions = JSON.parse(batch.actions);
    expect(actions[0]).toMatchObject({ use: 'label', args: { txn: t[0].id, defaults: { name: 'Somchai', category: 'Food' } } });
    expect(actions[0].args.choices.category.map((c: { id: string }) => c.id)).toEqual(['Food', 'Transport', 'Bills']);

    // 4. I confirm it; the recipient is remembered.
    await answerMail(h.ctx, batch.id, { action: 'a0', input: { name: 'Khao man gai', category: 'Food' } });
    t = await txns(h);
    expect(t[0]).toMatchObject({ labelled: true, name: 'Khao man gai', category: 'Food' });
    expect((await first<{ status: string }>(h.ctx, 'SELECT status FROM mail WHERE id = ?', batch.id))!.status).toBe('handled');
    w = await board(h);
    expect(w.find(x => x.title === 'By category')!.bars).toContainEqual({ label: 'Food', value: 250, max: 1000 });
    expect(w.find(x => x.title === 'Waiting to be labelled')).toBeUndefined();

    // 5. A repeat to the same recipient arrives pre-filled from what I said, and 85% of Food sends a warning.
    await upload(h, reading({ recipient: 'สมชาย ใจดี', amount_text: '600.00', amount: 600, suggested_name: 'S.', suggested_category: 'Bills' }));
    t = await txns(h);
    expect(t[1]).toMatchObject({ suggested_name: 'Khao man gai', suggested_category: 'Food', labelled: false });
    await answerMail(h.ctx, (await createBatch(h)).id, { action: 'a0', input: { name: 'Khao man gai', category: 'Food' } });
    await h.run(5 * 60_000);
    const warn = await myMail(h, 'budget_warning');
    // ฿850 by day 12 also puts the total on pace for about ฿2,196 against ฿1,500.
    expect(warn.map(m => m.subject).sort()).toEqual(['85% of Food used (October 2026)', 'On pace to go over: total (October 2026)']);
    expect(warn.every(m => m.urgency === 'normal' && m.status === 'delivered')).toBe(true);

    // 6. Past 100%: "limit reached" is urgent, and the 80% warning is not repeated.
    await upload(h, reading({ amount_text: '200.00', amount: 200, recipient: 'Cafe', suggested_category: 'Food' }));
    const anyBatch = await createBatch(h);
    const acts = JSON.parse(anyBatch.actions) as { key: string; args: { txn: string } }[];
    const last = (await txns(h)).pop()!;
    await answerMail(h.ctx, anyBatch.id, { action: acts.find(a => a.args.txn === last.id)!.key, input: { name: 'Cafe', category: 'Food' } });
    await h.run(5 * 60_000);
    const reached = await myMail(h, 'budget_reached');
    expect(reached.length).toBe(1);
    expect(reached[0]).toMatchObject({ urgency: 'urgent', status: 'delivered' });
    expect(reached[0].body).toContain('฿1,050 of your ฿1,000 limit for Food');
    expect((await myMail(h, 'budget_warning')).length).toBe(2);
  });
});

/** Runs the evening batch now (as the schedule would) and returns its mail once delivered. */
async function createBatch(h: Harness): Promise<{ id: string; actions: string }> {
  const id = await createJob(h.ctx, { unit: 'finance', type: 'evening_batch', input: { day: '2026-10-12' }, key: `test-batch:${++n}` });
  await h.run(5 * 60_000);
  const m = await first<{ id: string; actions: string }>(h.ctx, "SELECT m.id, m.actions FROM mail m WHERE m.created_by_job = ?", id);
  return m!;
}

describe('Finance: slips', () => {
  it('reads an image once, and a transaction once even from two different images', async () => {
    const h = await setup();
    const body = JSON.stringify({ canned_slip: reading({ ref: 'REF-1' }) });
    for (const key of ['a.jpg', 'b.jpg']) {
      const o = await slips().put(key, body);
      await handleBucketEvent(h.ctx, { action: 'PutObject', bucket: 'life-office-slips', object: { key, size: o!.size, eTag: o!.etag } });
    }
    await h.run(5 * 60_000);
    expect((await all(h.ctx, "SELECT id FROM jobs WHERE type = 'read_slip'")).length).toBe(1);
    await upload(h, reading({ ref: 'REF-1', memo: 'a screenshot of the same slip' }));
    expect((await txns(h)).length).toBe(1);
  });

  it('flags an unclear amount, and the batch lets me correct it', async () => {
    const h = await setup();
    await upload(h, reading({ amount_text: '1,2?5.00', amount: 1250, amount_clear: false }));
    const [t] = await txns(h);
    expect(t).toMatchObject({ needs_review: true, amount: 1250 });
    expect(t.review_reason).toContain('hard to read');
    const batch = await createBatch(h);
    const a = JSON.parse(batch.actions)[0];
    expect(a).toMatchObject({ use: 'label_review', args: { defaults: { amount: 1250 } } });
    await answerMail(h.ctx, batch.id, { action: 'a0', input: { amount: 125, name: 'Somchai', category: 'Food' } });
    expect((await txns(h))[0]).toMatchObject({ amount: 125, needs_review: false, labelled: true });
  });

  it('uses the upload time and flags it when the slip has no readable date', async () => {
    const h = await setup();
    await upload(h, reading({ date_text: null }));
    const [t] = await txns(h);
    expect(t.needs_review).toBe(true);
    expect(t.review_reason).toContain('no date');
  });

  it('tells me about a file that is not a slip, and logs nothing', async () => {
    const h = await setup();
    await upload(h, reading({ is_slip: false, what_it_is: 'a QR code for receiving money' }));
    expect((await txns(h)).length).toBe(0);
    const [m] = await myMail(h, 'slip_unreadable');
    expect(m.subject).toMatch(/^Not a slip/);
    expect(m.body).toContain("doesn't look like a payment slip: it looks like a QR code for receiving money. Nothing was logged.");
  });
});

describe('Finance: budget rules', () => {
  it('gives a month with no limits no warnings, and says so', async () => {
    const h = await setup({ limits: false });
    await upload(h, reading({ amount_text: '99,000.00', amount: 99000 }));
    expect((await all(h.ctx, "SELECT id FROM records WHERE type = 'budget_alert'")).length).toBe(0);
    const w = await board(h);
    expect(w[0]).toMatchObject({ kind: 'note', title: 'No limits for October 2026' });
    const batch = await createBatch(h);
    expect((await first<{ body: string }>(h.ctx, 'SELECT body FROM mail WHERE id = ?', batch.id))!.body).toContain('No limits are set for this month, so there are no budget warnings.');
  });

  it('never carries limits into the next month', async () => {
    const h = await setup();
    h.t = Date.parse('2026-11-03T03:00:00Z');
    expect((await board(h))[0]).toMatchObject({ kind: 'note', title: 'No limits for November 2026' });
  });

  it('warns when the pace would overshoot, once', async () => {
    const h = await setup();
    // Day 12 of 31: ฿300 on Transport is 60% of ฿500, but heading for about ฿775.
    // (The total, ฿300 of ฿1,500, is not on pace to go over.)
    await forms[0].save(inputCtx(h.ctx, 'finance', 'form:test'), { amount: 300, category: 'transport' });
    await h.run(5 * 60_000);
    await forms[0].save(inputCtx(h.ctx, 'finance', 'form:test2'), { amount: 10, category: 'Transport' });
    await h.run(5 * 60_000);
    const m = await myMail(h, 'budget_warning');
    expect(m.length).toBe(1);
    expect(m[0].subject).toBe('On pace to go over: Transport (October 2026)');
    expect(m[0].body).toContain('about ฿775');
    expect((await txns(h))[0]).toMatchObject({ category: 'Transport', labelled: true, input: 'form' });
  });

  it('refuses a category that is not mine, with a message', async () => {
    await setup();
    const res = await SELF.fetch('https://life.test/api/forms/finance/spend', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount: 10, category: 'Toys' }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('"Toys" is not one of your categories: Food, Transport, Bills.');
  });
});

describe('Finance: mail, month close, brief and streaks', () => {
  it('parses my mail into a transaction and replies', async () => {
    const h = await setup();
    await createMail(h.ctx, { fromTray: 'hq:me', toTray: 'unit:finance', kind: 'message', subject: 'Lunch', body: 'Paid 120 baht at Cafe Amazon' });
    await h.run(5 * 60_000);
    const [t] = await txns(h);
    expect(t).toMatchObject({ amount: 120, recipient_raw: 'Cafe Amazon', input: 'mail', labelled: false });
    const [reply] = await myMail(h, 'mail_reply');
    expect(reply.body).toContain('฿120 to Cafe Amazon');
  });

  it('logs dates written without a year on the right days', async () => {
    const h = await setup();
    await createMail(h.ctx, { fromTray: 'hq:me', toTray: 'unit:finance', kind: 'message', subject: 'Add these',
      body: canned({ transactions: [mtx(89, '6 oct'), mtx(225, '9 oct'), mtx(160, '11 oct')] }) });
    await h.run(5 * 60_000);
    expect((await txns(h)).map(t => [t.day, t.amount])).toEqual([['2026-10-06', 89], ['2026-10-09', 225], ['2026-10-11', 160]]);
    const [reply] = await myMail(h, 'mail_reply');
    expect(reply.body).toContain('฿89 to Grab on 6 Oct');
  });

  it('corrects logged payments when I reply, instead of logging them again', async () => {
    const h = await setup();
    const first = await createMail(h.ctx, { fromTray: 'hq:me', toTray: 'unit:finance', kind: 'message', subject: 'Add these',
      body: canned({ transactions: [mtx(89, '12 oct 08:00'), mtx(225, '12 oct 08:01'), mtx(160, '12 oct 08:02')] }) });
    await h.run(5 * 60_000);
    await createMail(h.ctx, { fromTray: 'hq:me', toTray: 'unit:finance', kind: 'message', subject: 'Re: Add these', thread: first, replyTo: first,
      body: canned({ changes: [change('p1', { date: '2026-10-06' }), change('p2', { date: '2026-10-09' }), change('p3', { date: '2026-10-11' })], answer: 'Sorry, moved them to your dates.' }) });
    await h.run(5 * 60_000);
    expect((await txns(h)).map(t => [t.day, t.amount])).toEqual([['2026-10-06', 89], ['2026-10-09', 225], ['2026-10-11', 160]]);
    const replies = await myMail(h, 'mail_reply');
    expect(replies[1].subject).toBe('Re: Add these');
    expect(replies[1].body).toContain('Sorry, moved them to your dates.');
    expect(replies[1].body).toContain('฿89 Grab on 12 Oct: day 12 Oct → 6 Oct');
  });

  it('removes a batch line when I reply to the batch to ignore it', async () => {
    const h = await setup();
    await upload(h, reading({ amount_text: '0.10', amount: 0.1, ref: 'R-TEST-1', date_text: '12 ต.ค. 69 09:00 น.' }));
    await upload(h, reading({ ref: 'R-TEST-2' }));
    const batch = await createBatch(h);
    await createMail(h.ctx, { fromTray: 'hq:me', toTray: 'unit:finance', kind: 'message', subject: 'Re: To label', thread: batch.id, replyTo: batch.id,
      body: canned({ changes: [change('p2', { remove: true })], answer: 'Removed the 0.10 baht one; the rest stay in your list.' }) });
    await h.run(5 * 60_000);
    expect((await txns(h)).map(t => t.amount)).toEqual([250]);
    const [reply] = await myMail(h, 'mail_reply');
    expect(reply.body).toContain('Removed ฿0.10');
  });

  it('closes last month into memory with that month’s own limits and actuals', async () => {
    const h = await setup();
    await putSetting(h.ctx, { scope: 'finance', key: 'limits', value: [{ category: 'Food', limit: 300 }], period: '2026-09' });
    await upload(h, reading({ date_text: '15 ก.ย. 69 08:00', amount_text: '400.00', amount: 400 }));
    await createJob(h.ctx, { unit: 'finance', type: 'month_close', input: { day: '2026-10-01' }, key: 'test-close' });
    await h.run(5 * 60_000);
    const mem = await first<{ title: string; body: string; data: string; period: string }>(h.ctx, "SELECT * FROM memory WHERE kind = 'month_close' AND unit_id = 'finance'");
    expect(mem!.title).toBe('Finance, September 2026');
    expect(JSON.parse(mem!.data)).toMatchObject({ month: '2026-09', total: 400, total_limit: 300, limits: [{ category: 'Food', limit: 300 }], under_budget: false });
    expect(mem!.body).toContain('Over budget by ฿100.');
  });

  it('writes a brief line, and keeps the labelling streak from records', async () => {
    const h = await setup();
    await upload(h, reading({}));
    const id = await createJob(h.ctx, { unit: 'finance', type: 'brief_line', key: 'test-brief' });
    await h.run(5 * 60_000);
    const job = await first<{ result: string }>(h.ctx, 'SELECT result FROM jobs WHERE id = ?', id);
    expect(JSON.parse(job!.result)).toBe('Spent ฿250 of ฿1,500 in October 2026 (17%). 1 to label.');
    const batch = await createBatch(h);
    await answerMail(h.ctx, batch.id, { action: 'a0', input: { name: 'Somchai', category: 'Food' } });
    const s = (await streakSummary(h.ctx)).units.find(u => u.unit === 'finance')!;
    expect(s.streaks.find(x => x.id === 'all_labelled')!.current).toBe(1);
  });
});
