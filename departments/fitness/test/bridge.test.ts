// Sleep from the phone bridge: HC Webhook's payload (shaped as in its
// docs/webhook.md) handed to the coach's `health` input, as POST /ingest/health
// does with a body that has no "items" list.

import { describe, expect, it } from 'vitest';
import { all } from '../../../core/src/db';
import { inputCtx } from '../../../core/src/unitctx';
import { Harness } from '../../../core/test/harness';
import { inputs } from '../handlers/health';
import { nightsFrom } from '../lib/bridge';

const stage = (name: string | number, from: string, to: string) => ({
  stage: name, start_time: from, end_time: to, duration_seconds: (Date.parse(to) - Date.parse(from)) / 1000,
});
// Bangkok 23:40 Sun 11 Oct to 06:50 Mon 12 Oct = 16:40Z to 23:50Z.
const night = {
  session_end_time: '2026-10-11T23:50:00Z', duration_seconds: 430 * 60,
  stages: [
    stage('LIGHT', '2026-10-11T16:40:00Z', '2026-10-11T18:10:00Z'),
    stage('DEEP', '2026-10-11T18:10:00Z', '2026-10-11T19:20:00Z'),
    stage('AWAKE', '2026-10-11T19:20:00Z', '2026-10-11T19:30:00Z'),
    stage('REM', '2026-10-11T19:30:00Z', '2026-10-11T20:30:00Z'),
    stage('LIGHT', '2026-10-11T20:30:00Z', '2026-10-11T23:50:00Z'),
  ],
};
const payload = (...sleep: object[]) => ({ timestamp: '2026-10-12T03:00:00.000Z', app_version: '1.0.0', steps: [{ count: 900 }], sleep });

const health = inputs![0];
const ingest = (h: Harness, item: unknown) => health.handle(inputCtx(h.ctx, 'fitness', 'ingest:health:t'), item);
const sleeps = async (h: Harness) => (await all<{ day: string; data: string }>(h.ctx, "SELECT day, data FROM records WHERE unit_id = 'fitness' AND type = 'sleep' AND deleted_at IS NULL ORDER BY day"))
  .map(r => ({ day: r.day, ...JSON.parse(r.data) }));

describe('Fitness: reading HC Webhook sleep', () => {
  it('adds up stage minutes, by name or Health Connect number', () => {
    const [n] = nightsFrom(payload(night));
    expect(n).toMatchObject({ minutes: 430, light: 290, deep: 70, rem: 60, awake: 10, input: 'bridge' });
    expect(n.bed_at).toBe(Date.parse('2026-10-11T16:40:00Z'));
    const numbered = { ...night, stages: [stage(5, '2026-10-11T18:10:00Z', '2026-10-11T19:20:00Z'), stage('STAGE_TYPE_REM', '2026-10-11T19:30:00Z', '2026-10-11T20:30:00Z')] };
    expect(nightsFrom(payload(numbered))[0]).toMatchObject({ deep: 70, rem: 60, light: 0, awake: 0 });
  });

  it('keeps a night without stages, and skips what it cannot read', () => {
    const [n] = nightsFrom(payload({ session_end_time: '2026-10-11T23:50:00Z', duration_seconds: 430 * 60 }));
    expect(n).toMatchObject({ minutes: 430, deep: null, light: null, rem: null, awake: null });
    expect(nightsFrom(payload({ duration_seconds: 60 }, { session_end_time: 'soon' }, { session_end_time: '2026-10-11T23:50:00Z', duration_seconds: 20 * 3600 }))).toEqual([]);
    expect(nightsFrom({ steps: [] })).toEqual([]);
    expect(nightsFrom(null)).toEqual([]);
  });
});

describe('Fitness: sleep from the phone bridge', () => {
  it('saves a night under the day I woke up, and a re-sent night is a duplicate', async () => {
    const h = await new Harness().init(); // Monday 12 Oct 2026, 10:00 in Bangkok
    expect(await ingest(h, payload(night))).toEqual({ accepted: true, duplicate: false });
    expect(await sleeps(h)).toMatchObject([{ day: '2026-10-12', minutes: 430, deep: 70, input: 'bridge' }]);
    expect(await ingest(h, payload(night))).toEqual({ accepted: false, duplicate: true });
    expect((await h.events('record.created')).filter(e => e.parsed.type === 'sleep')).toHaveLength(1);
    expect(await ingest(h, { steps: [{ count: 1 }] })).toEqual({ accepted: false, duplicate: false });
  });

  it('replaces the same night when it changes, and the form entry for it', async () => {
    const h = await new Harness().init();
    const { forms } = await import('../forms');
    await forms[1].save(inputCtx(h.ctx, 'fitness', 't'), { bed: '00:10', wake: '06:20' });
    await ingest(h, payload({ session_end_time: '2026-10-11T23:50:00Z', duration_seconds: 430 * 60 }));
    expect(await sleeps(h)).toMatchObject([{ day: '2026-10-12', minutes: 430, deep: null, input: 'bridge' }]);
    expect(await ingest(h, payload(night))).toEqual({ accepted: true, duplicate: false });
    expect(await sleeps(h)).toHaveLength(1);
    expect((await sleeps(h))[0]).toMatchObject({ deep: 70 });
  });

  it('keeps the night when a nap ends the same day, and skips future days', async () => {
    const h = await new Harness().init();
    const nap = { session_end_time: '2026-10-12T02:30:00Z', duration_seconds: 40 * 60 }; // 08:50 to 09:30
    const tomorrow = { session_end_time: '2026-10-12T23:50:00Z', duration_seconds: 7 * 3600 };
    expect(await ingest(h, payload(nap, night, tomorrow))).toEqual({ accepted: true, duplicate: false });
    expect(await sleeps(h)).toMatchObject([{ day: '2026-10-12', minutes: 430 }]);
    expect(await ingest(h, payload(nap))).toEqual({ accepted: false, duplicate: true });
  });
});
