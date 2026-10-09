import { describe, expect, it } from 'vitest';
import { all } from '../src/db';
import { demoStart } from '../src/demo';
import { Harness, resetDb, testEnv } from './harness';

describe('demo mode is a separate sandbox', () => {
  it('runs its scenario in the demo database only, labelled DEMO, with canned replies', async () => {
    await resetDb(testEnv.DB);
    const h = await new Harness('demo').init();
    await demoStart(h.ctx);
    await h.run(4 * 60_000);

    const events = await h.events();
    expect(events.length).toBeGreaterThan(20);
    expect(events.every(e => e.source === 'demo')).toBe(true);
    const types = new Set(events.map(e => e.type));
    for (const t of ['mail.delivered', 'agent.called', 'agent.moved', 'job.started', 'job.step', 'job.failed', 'streak.extended']) expect(types).toContain(t);

    const subjects = (await all<{ subject: string }>(h.ctx, 'SELECT subject FROM mail')).map(m => m.subject);
    expect(subjects.some(s => s.startsWith('DEMO'))).toBe(true);
    // What I send in demo mode gets an answer (canned, or the fake provider's).
    const mine = await all<{ thread_id: string }>(h.ctx, "SELECT thread_id FROM mail WHERE from_tray = 'hq:me'");
    expect(mine.length).toBeGreaterThan(0);
    const answered = await all(h.ctx, "SELECT id FROM mail WHERE to_tray = 'hq:me' AND thread_id = ?", mine[0].thread_id);
    expect(answered.length).toBeGreaterThan(0);

    // Live data was never read or written.
    for (const t of ['events', 'mail', 'jobs', 'settings', 'records', 'agents']) {
      const n = await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>();
      expect(n!.n, t).toBe(0);
    }
  });
});
