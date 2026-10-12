// "Rests when idle": an agent with it off (the chief, by default) waits at its
// desk between jobs, starts new jobs there without a call, and moves when the
// setting changes.

import { describe, expect, it } from 'vitest';
import { first } from '../src/db';
import { handleEngine, putRestsWhenIdle } from '../src/engine';
import { sendFromMe } from '../src/mail-actions';
import { setAgentProviders } from '../src/providers/models';
import { putSetting, GLOBAL } from '../src/settings';
import { Harness } from './harness';

const where = (h: Harness, id: string) =>
  first<{ state: string; place_id: string | null; trip_id: string | null }>(h.ctx, 'SELECT state, place_id, trip_id FROM agents WHERE id = ?', id);

async function setRests(h: Harness, id: string, on: boolean): Promise<void> {
  await putRestsWhenIdle(h.ctx, id, on);
  await handleEngine(h.ctx, { t: 'wake', agent: id, source: 'live' });
}

describe('an agent that does not rest when idle', () => {
  it('starts at its desk, works there without being called, and stays there after', async () => {
    const h = await new Harness().init();
    expect(await where(h, 'hq.chief')).toMatchObject({ state: 'resting', place_id: 'hq', trip_id: null });
    await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
    await setAgentProviders(h.ctx, 'hq.chief', [{ provider: 'anthropic-api', model: 'claude-sonnet-5-5' }]);
    await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
    await sendFromMe(h.ctx, { to: 'office', subject: 'Sample hobby practice', body: 'How many should I do?' });
    await h.run(10 * 60_000);
    expect((await h.events('job.started')).some(e => e.parsed.agent === 'hq.chief')).toBe(true);
    expect((await h.events('agent.called')).some(e => e.parsed.agent === 'hq.chief')).toBe(false);
    expect(await where(h, 'hq.chief')).toMatchObject({ state: 'resting', place_id: 'hq', trip_id: null });
  });

  it('goes to rest when the setting is turned on, and walks back when it is turned off', async () => {
    const h = await new Harness().init();
    await setRests(h, 'hq.chief', true);
    await h.run(60_000);
    const rested = await where(h, 'hq.chief');
    expect(['lounge', 'gym']).toContain(rested!.place_id);

    await setRests(h, 'hq.chief', false);
    await h.run(60_000);
    expect(await where(h, 'hq.chief')).toMatchObject({ state: 'resting', place_id: 'hq', trip_id: null });
  });

  it('turned off on the way to a rest place: back to the desk on arrival', async () => {
    const h = await new Harness().init();
    await setRests(h, 'hq.chief', true); // walking to rest now
    expect((await where(h, 'hq.chief'))!.trip_id).not.toBeNull();
    await putRestsWhenIdle(h.ctx, 'hq.chief', false);
    await h.run(60_000);
    expect(await where(h, 'hq.chief')).toMatchObject({ state: 'resting', place_id: 'hq', trip_id: null });
  });

  it('other agents still rest away from their desk', async () => {
    const h = await new Harness().init();
    expect(['lounge', 'gym']).toContain((await where(h, 'sample.helper'))!.place_id);
  });
});
