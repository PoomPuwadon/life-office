import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { all, first, run } from '../src/db';
import { handleEngine } from '../src/engine';
import { ARRIVE_EARLY_MS, type Engine } from '../src/engine-do';
import { sendFromMe } from '../src/mail-actions';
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

  it('wakes an arrival 0.3 s before it is due, and nothing else', async () => {
    await new Harness().init();
    const stub = ns().get(ns().idFromName('live'));
    await runInDurableObject(stub, async (_obj: Engine, state) => { await state.storage.deleteAll(); });
    const due = Date.now() + 60_000;
    await stub.at(due, { t: 'arrive', trip: 'later-trip', source: 'live' });
    await stub.at(due + 1000, { t: 'reeval', source: 'live' });
    await runInDurableObject(stub, async (_obj: Engine, state) => {
      const keys = [...(await state.storage.list<{ msg: { t: string } }>({ prefix: 't:' })).entries()]
        .map(([k, t]) => [t.msg.t, Number(k.split(':')[1])]);
      expect(keys).toEqual([['arrive', due - ARRIVE_EARLY_MS], ['reeval', due + 1000]]);
      expect(await state.storage.getAlarm()).toBe(due - ARRIVE_EARLY_MS);
      await state.storage.deleteAll();
    });
  });

  it('checks the registry once, not before every message', async () => {
    const h = await new Harness().init();
    const stub = ns().get(ns().idFromName('live'));
    await stub.send({ t: 'dispatch', source: 'live' }); // checks (or has checked within the minute)
    await run(h.ctx, "UPDATE system_state SET value = 'stale' WHERE key = 'registry_hash'");
    await stub.send({ t: 'dispatch', source: 'live' });
    expect((await first<{ value: string }>(h.ctx, "SELECT value FROM system_state WHERE key = 'registry_hash'"))?.value).toBe('stale');
  });
});

describe('the engine reads less', () => {
  it('reads a travel time once per message, however many trips it starts', async () => {
    const h = await new Harness().init();
    await sendFromMe(h.ctx, { to: 'unit:education', subject: 'One', body: '1' });
    await sendFromMe(h.ctx, { to: 'unit:extracurricular', subject: 'Two', body: '2' });
    let reads = 0;
    const db = h.ctx.db;
    h.ctx.db = new Proxy(db, {
      get(t, k) {
        if (k === 'prepare') return (sql: string) => { if (/FROM settings/.test(sql)) reads++; return t.prepare(sql); };
        const v = Reflect.get(t, k);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    await handleEngine(h.ctx, { t: 'dispatch', source: 'live' });
    h.ctx.db = db;
    expect((await h.events('carrier.alerted')).length).toBe(2); // two trips started
    expect(reads).toBe(1);
  });
});
