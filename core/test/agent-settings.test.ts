import { describe, expect, it } from 'vitest';
import { tick } from '../src/cron';
import { addRecord } from '../src/data';
import { all, first } from '../src/db';
import { getSetting, putSetting } from '../src/settings';
import { inputCtx } from '../src/unitctx';
import { Harness } from './harness';

// The harness clock is Monday 12 Oct 2026, 10:00 in Bangkok.
const at = (day: string) => Date.parse(`${day}T05:00:00Z`);

describe('agents can change the settings their unit allows', () => {
  it('changes an editable setting from today, as an event, and refuses the rest', async () => {
    const h = await new Harness().init();
    const s = inputCtx(h.ctx, 'sample', 't').settings;
    expect((await s.editable()).map(e => e.def.key)).toEqual(['target', 'note_day', 'note_time', 'mail.question.urgency', 'mail.alarm.urgency']);

    const c = await s.set('target', 4);
    expect(c).toMatchObject({ key: 'target', label: 'Sessions per week', old: null, new: 4, effective_from: '2026-10-12' });
    expect(await getSetting(h.ctx, 'sample', 'target')).toBe(4);
    expect((await h.events('setting.changed')).at(-1)!.parsed).toMatchObject({ key: 'target', new: 4, by: 'unit:sample' });

    await expect(s.set('budget', 100)).rejects.toThrow(/only be changed in the admin panel/);
    await expect(s.set('target', -1)).rejects.toThrow(/Sessions per week/);
    await expect(s.set('nope', 1)).rejects.toThrow(/no setting called nope/);
  });

  it('takes a change back, and refuses once the setting has moved on', async () => {
    const h = await new Harness().init();
    const s = inputCtx(h.ctx, 'sample', 't').settings;
    await putSetting(h.ctx, { scope: 'sample', key: 'target', value: 3, effective_from: '2026-10-01' });
    const c = await s.set('target', 5);
    expect(c.old).toBe(3);
    const back = await s.revert(c.id);
    expect(back).toMatchObject({ key: 'target', old: 5, new: 3 });
    expect(await getSetting(h.ctx, 'sample', 'target')).toBe(3);
    expect(await s.revert(c.id)).toBeNull(); // Already gone.

    // With no value before, undo removes the value again.
    const n = await s.set('note_day', 'fri');
    await s.revert(n.id);
    expect(await getSetting(h.ctx, 'sample', 'note_day')).toBeNull();

    // A later change wins: the earlier one can't be undone any more.
    const a = await s.set('note_time', '10:00');
    h.advance(86400_000);
    await s.set('note_time', '11:00');
    await expect(s.revert(a.id)).rejects.toThrow(/changed again/);
  });

  it('a new weekly goal counts from this week on, and past weeks keep theirs', async () => {
    const h = await new Harness().init();
    const c = h.ctx;
    await putSetting(c, { scope: 'sample', key: 'target', value: 2, effective_from: '2026-10-05' });
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-06') });
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-07') });
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-12') });
    const run = () => first<{ current_run: number }>(c, "SELECT current_run FROM streak_runs WHERE unit_id = 'sample' AND streak_id = 'weekly'");
    expect((await run())!.current_run).toBe(1);
    await inputCtx(c, 'sample', 't').settings.set('target', 1);
    expect((await run())!.current_run).toBe(2); // This week now meets its goal…
    const weeks = await all<{ period: string; kept: number }>(c, "SELECT period, kept FROM streak_periods WHERE unit_id = 'sample' AND streak_id = 'weekly' ORDER BY period");
    expect(weeks).toEqual([{ period: '2026-10-05', kept: 1 }, { period: '2026-10-12', kept: 1 }]); // …and last week was judged against 2.
  });
});

describe('the urgency of each kind of mail is a setting', () => {
  it('defaults to department.yaml, and a change applies to the next mail', async () => {
    const h = await new Harness().init();
    const u = inputCtx(h.ctx, 'sample', 't');
    const send = (key: string) => u.send({ to: 'me', kind: 'message', name: 'question', subject: 'A question', body: '?', key });
    const urgency = async (id: string) => (await first<{ urgency: string }>(h.ctx, 'SELECT urgency FROM mail WHERE id = ?', id))!.urgency;
    expect(await urgency(await send('one'))).toBe('normal');
    await u.settings.set('mail.question.urgency', 'urgent');
    expect(await urgency(await send('two'))).toBe('urgent');
    await expect(u.settings.set('mail.question.urgency', 'loud')).rejects.toThrow();
  });
});

describe('a schedule can read its day from a setting', () => {
  it('runs on the chosen weekday only, and not at all until one is chosen', async () => {
    const h = await new Harness().init(); // Monday 10:00
    const jobs = async () => (await all(h.ctx, "SELECT id FROM jobs WHERE unit_id = 'sample' AND type = 'weekly_note'")).length;
    await tick(h.ctx);
    expect(await jobs()).toBe(0);
    await inputCtx(h.ctx, 'sample', 't').settings.set('note_day', 'tue');
    await tick(h.ctx);
    expect(await jobs()).toBe(0);
    h.t = Date.parse('2026-10-13T08:59:00+07:00');
    await tick(h.ctx);
    expect(await jobs()).toBe(0); // Before note_time (09:00).
    h.t = Date.parse('2026-10-13T09:00:00+07:00');
    await tick(h.ctx);
    expect(await jobs()).toBe(1);
  });
});
