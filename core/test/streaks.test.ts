import { describe, expect, it } from 'vitest';
import { addRecord, removeRecord } from '../src/data';
import { all, first } from '../src/db';
import { putSetting } from '../src/settings';
import { atRiskAll, streakSummary } from '../src/streaks';
import { Harness } from './harness';

// The harness clock is Monday 12 Oct 2026, 10:00 in Bangkok.
const at = (day: string) => Date.parse(`${day}T05:00:00Z`);

describe('streaks are worked out from records, never counted up', () => {
  it('extends, earns XP and a badge, recalculates when the past changes, and never takes XP back', async () => {
    const h = await new Harness().init();
    const c = h.ctx;
    // Weeks before a goal was set are skipped.
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-09-22') });
    await putSetting(c, { scope: 'sample', key: 'target', value: 2, effective_from: '2026-09-28' });
    const first1 = await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-09-29') });
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-01') });
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-06') });
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-08') });

    const run = () => first<{ current_run: number; best_run: number }>(c, "SELECT * FROM streak_runs WHERE unit_id = 'sample' AND streak_id = 'weekly'");
    expect(await run()).toMatchObject({ current_run: 2, best_run: 2 });
    expect((await h.events('badge.earned')).map(e => e.parsed.badge)).toContain('two_weeks');
    const xp = async () => (await first<{ s: number }>(c, "SELECT SUM(xp) AS s FROM xp_awards WHERE unit_id = 'sample'"))!.s;
    expect(await xp()).toBe(20);

    // This week has no sessions yet, so the streak is at risk today.
    expect((await atRiskAll(c)).map(r => r.streak)).toContain('weekly');

    // Meeting this week's target extends the run.
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-12') });
    await addRecord(c, 'sample', { type: 'session', data: { minutes: 30 }, occurredAt: at('2026-10-12') + 3600_000 });
    expect(await run()).toMatchObject({ current_run: 3, best_run: 3 });
    expect((await h.events('streak.extended')).at(-1)!.parsed.current).toBe(3);
    expect(await xp()).toBe(30);
    expect((await atRiskAll(c)).map(r => r.streak)).not.toContain('weekly');

    // A late correction: one session from the first week is deleted.
    const recalcBefore = (await h.events('streak.recalculated')).length;
    await removeRecord(c, first1);
    expect(await run()).toMatchObject({ current_run: 2, best_run: 2 });
    expect((await h.events('streak.recalculated')).length).toBe(recalcBefore + 1);
    expect(await xp()).toBe(30);
    expect((await all(c, "SELECT badge_id FROM badges WHERE unit_id = 'sample'")).length).toBe(1);

    const summary = await streakSummary(c);
    const s = summary.units.find(u => u.unit === 'sample')!;
    expect(s.streaks[0]).toMatchObject({ id: 'weekly', current: 2, best: 2, at_risk: false });
    expect(s.xp).toBe(30);
  });

  it('breaks a run when a week is missed, keeping the best run', async () => {
    const h = await new Harness().init();
    const c = h.ctx;
    await putSetting(c, { scope: 'sample', key: 'target', value: 1, effective_from: '2026-09-21' });
    await addRecord(c, 'sample', { type: 'session', data: {}, occurredAt: at('2026-09-22') });
    await addRecord(c, 'sample', { type: 'session', data: {}, occurredAt: at('2026-09-29') });
    // Week of 5 Oct is empty: missed.
    await addRecord(c, 'sample', { type: 'session', data: {}, occurredAt: at('2026-10-12') });
    const r = await first<{ current_run: number; best_run: number }>(c, "SELECT * FROM streak_runs WHERE unit_id = 'sample'");
    expect(r).toMatchObject({ current_run: 1, best_run: 2 });
  });
});
