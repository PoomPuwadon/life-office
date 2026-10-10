// The nutritionist end to end, with the fake provider: meals by form and mail
// (never estimated), the urgent evening heads-up, TDEE recalculated in the
// weekly review from intake and the coach's shared weight, settings by mail
// with undo, the streak, the brief line and the board.

import { describe, expect, it } from 'vitest';
import { tick } from '../../../core/src/cron';
import { addRecord } from '../../../core/src/data';
import { all, first } from '../../../core/src/db';
import { sendFromMe } from '../../../core/src/mail-actions';
import { setAgentProviders } from '../../../core/src/providers/models';
import { getSetting, GLOBAL, putSetting } from '../../../core/src/settings';
import { baseCtx, inputCtx } from '../../../core/src/unitctx';
import { Harness } from '../../../core/test/harness';
import { forms } from '../forms';
import { slopePerDay, targetOf } from '../lib/food';

async function setup(opts: { tdee?: number } = {}): Promise<Harness> {
  const h = await new Harness().init(); // Monday 12 Oct 2026, 10:00 in Bangkok
  await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
  await setAgentProviders(h.ctx, 'nutrition.nutritionist', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
  await putSetting(h.ctx, { scope: 'nutrition', key: 'tdee', value: opts.tdee ?? 2500, effective_from: '2026-09-01' });
  await putSetting(h.ctx, { scope: 'nutrition', key: 'gain_rate', value: 0.5, effective_from: '2026-09-01' });
  return h;
}

const at = async (h: Harness, when: string) => { h.t = Date.parse(`${when}:00+07:00`); await tick(h.ctx); await h.run(30 * 60_000); };
const myMail = (h: Harness, name: string) => all<{ id: string; subject: string; body: string; urgency: string; status: string }>(h.ctx,
  "SELECT * FROM mail WHERE to_tray = 'hq:me' AND from_tray = 'unit:nutrition' AND name = ? ORDER BY created_at", name);
const meal = (h: Harness, kcal: number, day: string, name = 'Meal') => forms[0].save(inputCtx(h.ctx, 'nutrition', 't'), { kcal, name, date: day });
const weight = (h: Harness, kg: number, day: string) => addRecord(h.ctx, 'fitness', { type: 'weight', data: { kg, input: 'form' }, occurredAt: Date.parse(`${day}T07:00:00+07:00`) });

describe('Nutrition: the target', () => {
  it('is TDEE plus the surplus the gain rate implies', () => {
    expect(targetOf(2500, 0.5)).toEqual({ tdee: 2500, gain: 0.5, surplus: 550, target: 3050 });
    expect(targetOf(2500, null)).toBeNull();
  });

  it('reads a weight trend through the weigh-ins', () => {
    expect(slopePerDay([{ day: '2026-10-01', kg: 70 }, { day: '2026-10-08', kg: 70.5 }])).toBeCloseTo(0.5 / 7, 5);
    expect(slopePerDay([{ day: '2026-10-01', kg: 70 }])).toBeNull();
  });
});

describe('Nutrition: the evening heads-up', () => {
  it('pushes at once when the day is ending short, and stays quiet on target', async () => {
    const h = await setup();
    await meal(h, 1200, '2026-10-12', 'Lunch');
    await at(h, '2026-10-12T20:00');
    const [m] = await myMail(h, 'headsup');
    expect(m).toMatchObject({ subject: '1,850 kcal to go today', urgency: 'urgent', status: 'delivered' });
    expect(m.body).toBe('You’ve logged 1,200 kcal of 3,050 kcal today. 1,850 kcal left before bed.');

    h.t = Date.parse('2026-10-13T12:00:00+07:00');
    await meal(h, 3100, '2026-10-13');
    await at(h, '2026-10-13T20:00');
    expect((await myMail(h, 'headsup')).length).toBe(1);
  });

  it('can be made quiet by asking, and undone', async () => {
    const h = await setup();
    await sendFromMe(h.ctx, { to: 'unit:nutrition', subject: 'Settings', body: 'Heads-up at 19:30 please, and don’t buzz me for the heads-up.' });
    await h.run(10 * 60_000);
    const [rep] = await myMail(h, 'mail_reply');
    expect(rep.body).toContain('- Evening heads-up: 20:00 → 19:30');
    expect(rep.body).toContain('- Urgency: headsup: urgent → normal');
    expect(await getSetting(h.ctx, 'nutrition', 'mail.headsup.urgency')).toBe('normal');
    await at(h, '2026-10-12T19:30');
    expect((await myMail(h, 'headsup'))[0].urgency).toBe('normal');

    await sendFromMe(h.ctx, { to: 'unit:nutrition', subject: 'undo', body: '' });
    await h.run(10 * 60_000);
    expect(await getSetting(h.ctx, 'nutrition', 'mail.headsup.urgency')).toBe('urgent');
    expect(await getSetting(h.ctx, 'nutrition', 'headsup_time')).toBe('20:00');
  });
});

describe('Nutrition: meals by mail', () => {
  it('logs meals with stated calories and asks about the rest, never guessing', async () => {
    const h = await setup();
    await sendFromMe(h.ctx, { to: 'unit:nutrition', subject: 'Food', body: 'Lunch 650 kcal, 40 g protein. Dinner 900 kcal. I also ate a banana.' });
    await h.run(10 * 60_000);
    const [rep] = await myMail(h, 'mail_reply');
    expect(rep.body).toContain('- lunch: 650 kcal, 40 g protein');
    expect(rep.body).toContain('- dinner: 900 kcal');
    expect(rep.body).toContain('Today: 1,550 kcal of 3,050 kcal.');
    expect(rep.body).toContain('banana: how many calories? I don’t estimate them');
    const meals = await all<{ data: string }>(h.ctx, "SELECT data FROM records WHERE unit_id = 'nutrition' AND type = 'meal'");
    expect(meals.map(m => JSON.parse(m.data).kcal).sort()).toEqual([650, 900]);
  });
});

describe('Nutrition: the weekly review', () => {
  it('recalculates TDEE from intake and the coach’s weight, writes it as a dated setting, once', async () => {
    const h = await setup();
    for (let i = 0; i < 7; i++) await addRecord(h.ctx, 'nutrition', { type: 'meal', data: { kcal: 3000, name: null, protein_g: null, input: 'form' }, occurredAt: Date.parse(`2026-10-${String(5 + i).padStart(2, '0')}T12:00:00+07:00`) });
    // 0.2 kg a week over 14 days, against a planned 0.5.
    for (let i = 0; i < 14; i += 2) await weight(h, 70 + (0.2 / 7) * i, new Date(Date.parse('2026-09-28T00:00:00Z') + i * 86400_000).toISOString().slice(0, 10));
    await at(h, '2026-10-12T10:00');
    const [r] = await myMail(h, 'weekly_review');
    expect(r.subject).toBe('Nutrition review: week of Mon 5 Oct');
    expect(r.body).toContain('Intake: 3,000 kcal a day on average over 7 fully logged days (target 3,050 kcal); on target 0 of 7 days.');
    expect(r.body).toContain('Weight: +0.20 kg a week over the last 14 days (7 weigh-ins), against a planned +0.50 kg a week.');
    // estimate = 3,000 − (0.2 / 7) × 7,700 = 2,780; halfway from 2,500 = 2,640.
    expect(r.body).toContain('TDEE: estimated 2,780 kcal from this week; moved from 2,500 kcal to 2,640 kcal (halfway).');
    expect(r.body).toContain('From today: TDEE 2,640 kcal + 550 kcal for +0.50 kg a week = target 3,190 kcal a day.');
    expect(r.body).toContain('You are gaining slower than planned: eat to the new target (+140 kcal a day on last week’s).');
    expect(await getSetting(h.ctx, 'nutrition', 'tdee')).toBe(2640);
    expect(await getSetting(h.ctx, 'nutrition', 'tdee', { day: '2026-10-11' })).toBe(2500); // Last week keeps its own.
    expect((await h.events('setting.changed')).at(-1)!.parsed).toMatchObject({ key: 'tdee', by: 'agent:nutrition.nutritionist' });

    // A second run for the same week (say the review day changed) never moves TDEE again.
    const { createJob } = await import('../../../core/src/jobs/create');
    await createJob(h.ctx, { unit: 'nutrition', type: 'weekly_review', input: {}, key: 'again' });
    await h.run(30 * 60_000);
    expect(await getSetting(h.ctx, 'nutrition', 'tdee')).toBe(2640);
    expect((await all(h.ctx, "SELECT id FROM records WHERE unit_id = 'nutrition' AND type = 'tdee_week'")).length).toBe(1);
  });

  it('keeps TDEE when too little was logged, and says why', async () => {
    const h = await setup();
    await meal(h, 3000, '2026-10-06');
    await at(h, '2026-10-12T10:00');
    const [r] = await myMail(h, 'weekly_review');
    expect(r.body).toContain('TDEE: kept at 2,500 kcal, because only 1 fully logged day (4 needed).');
    expect(await getSetting(h.ctx, 'nutrition', 'tdee')).toBe(2500);
  });
});

describe('Nutrition: streak, brief line and board', () => {
  it('keeps days on target, and shows today against it', async () => {
    const h = await setup();
    await meal(h, 3100, '2026-10-10');
    await meal(h, 2000, '2026-10-11');
    const days = await all<{ period: string; kept: number }>(h.ctx, "SELECT period, kept FROM streak_periods WHERE unit_id = 'nutrition' AND period >= '2026-10-10' ORDER BY period");
    expect(days).toEqual([{ period: '2026-10-10', kept: 1 }, { period: '2026-10-11', kept: 0 }]);

    await putSetting(h.ctx, { scope: GLOBAL, key: 'brief.time', value: '10:30' });
    await at(h, '2026-10-12T10:00');
    await at(h, '2026-10-12T10:30');
    const brief = await first<{ body: string }>(h.ctx, "SELECT body FROM mail WHERE name = 'daily_brief'");
    expect(brief!.body).toContain('Nutrition: Yesterday: 2,000 kcal of 3,050 kcal (1,050 kcal short). Today’s target: 3,050 kcal.');

    await meal(h, 800, '2026-10-12', 'Breakfast');
    const b = await (await import('../board')).board(baseCtx(h.ctx, 'nutrition')) as { kind: string; title: string; label?: string; value?: string }[];
    expect(b.find(x => x.title === 'Today')).toMatchObject({ kind: 'progress', label: '800 kcal of 3,050 kcal' });
    expect(b.find(x => x.title === '7-day average')).toMatchObject({ value: '2,550 kcal' });
    expect(b.find(x => x.title === 'Weight')).toMatchObject({ kind: 'note' });
  });
});
