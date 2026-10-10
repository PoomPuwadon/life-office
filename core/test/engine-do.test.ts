import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { all } from '../src/db';
import type { Engine } from '../src/engine-do';
import type { Env } from '../src/env';
import { Harness } from './harness';

const ns = () => (env as unknown as Env).ENGINE!;

describe('the Engine Durable Object', () => {
  it('keeps timed messages in storage and handles each when it is due', async () => {
    await new Harness().init();
    const stub = ns().get(ns().idFromName('live'));
    const later = Date.now() + 60_000;
    await stub.at(later, { t: 'reeval', source: 'live' });
    await stub.at(Date.now() - 1, { t: 'dispatch', source: 'live' });
    // The due one fires on its own, at once; give it a moment (or fire it, if it hasn't yet).
    for (let i = 0; i < 20; i++) {
      const n = await runInDurableObject(stub, async (_obj: Engine, state) => (await state.storage.list({ prefix: 't:' })).size);
      if (n === 1) break;
      if (i === 10) await runDurableObjectAlarm(stub);
      await new Promise(r => setTimeout(r, 50));
    }
    await runInDurableObject(stub, async (_obj: Engine, state) => {
      const left = [...(await state.storage.list<{ msg: { t: string } }>({ prefix: 't:' })).values()];
      expect(left.map(t => t.msg.t)).toEqual(['reeval']); // the due one ran; the later one waits
      expect(await state.storage.getAlarm()).toBe(later);
    });
  });

  it('handles a message sent now, through the engine, without throwing at the sender', async () => {
    const h = await new Harness().init();
    const stub = ns().get(ns().idFromName('live'));
    await stub.send({ t: 'dispatch', source: 'live' });
    await stub.send({ t: 'arrive', trip: 'no-such-trip', source: 'live' });
    expect(await all(h.ctx, "SELECT id FROM problems WHERE resolved_at IS NULL")).toEqual([]);
  });
});
