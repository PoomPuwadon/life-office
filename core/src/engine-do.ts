// The Engine Durable Object: the engine's single writer, one instance per source
// (live, demo). It handles engine messages one at a time, as the lo-engine queue
// consumer did, and times every wait with its alarm, to the millisecond. Queue
// delays were whole seconds plus pickup lag: carriers arrived 1–7 s late on the
// real account (measured 11 Oct 2026, plan §15).
//
// Timers live in this object's storage, so a wait survives a restart. A message
// that fails is tried again a few seconds later; every engine handler checks the
// current state first, so running one twice does nothing the second time.
//
// Trimmed 13 Oct 2026 (plan §18, step f): an arrival wakes 0.3 s before it is
// due (the engine already accepts an arrival that early), to make up for its own
// database reads; and the registry is checked at most once a minute here.

import { DurableObject } from 'cloudflare:workers';
import type { Source } from './contract';
import { makeCtx, type Ctx } from './ctx';
import { handleEngine } from './engine';
import type { EngineMsg, Env } from './env';

const MAX_TRIES = 10;
/** How early an arrival is handled: the most `arrive` in engine.ts accepts. */
export const ARRIVE_EARLY_MS = 300;
const SYNC_CHECK_MS = 60_000;
const pad = (n: number) => String(Math.max(0, Math.floor(n))).padStart(15, '0');

interface Timer { msg: EngineMsg; tries: number }

export class Engine extends DurableObject<Env> {
  private chain: Promise<void> = Promise.resolve();
  private syncedAt = new Map<Source, number>();

  /** Handle a message now, after any already in hand. A failure is retried here, never thrown at the sender. */
  async send(msg: EngineMsg): Promise<void> {
    await this.runOrRetry(msg, 0);
  }

  /** Handle a message at an exact moment. */
  async at(whenMs: number, msg: EngineMsg, tries = 0): Promise<void> {
    if (msg.t === 'arrive') whenMs -= ARRIVE_EARLY_MS;
    await this.ctx.storage.put(`t:${pad(whenMs)}:${crypto.randomUUID()}`, { msg, tries } satisfies Timer);
    const cur = await this.ctx.storage.getAlarm();
    if (cur == null || cur > whenMs) await this.ctx.storage.setAlarm(Math.max(whenMs, Date.now()));
  }

  async alarm(): Promise<void> {
    const due = await this.ctx.storage.list<Timer>({ prefix: 't:', end: `t:${pad(Date.now() + 1)}` });
    for (const [key, t] of due) {
      await this.ctx.storage.delete(key);
      // Not awaited one by one: run() lines them up behind each other.
      void this.runOrRetry(t.msg, t.tries);
    }
    await this.chain;
    const next = await this.ctx.storage.list<Timer>({ prefix: 't:', limit: 1 });
    const [key] = [...next.keys()];
    if (key) await this.ctx.storage.setAlarm(Math.max(Number(key.split(':')[1]), Date.now()));
  }

  private async runOrRetry(msg: EngineMsg, tries: number): Promise<void> {
    try {
      await this.run(msg);
    } catch (e) {
      console.error('engine message failed', msg, e);
      if (tries + 1 < MAX_TRIES) await this.at(Date.now() + 5000 * (tries + 1), msg, tries + 1);
    }
  }

  /** One message at a time: each waits for the one before it. */
  private run(msg: EngineMsg): Promise<void> {
    const p = this.chain.then(() => {
      // A deploy restarts this object, and every web request checks too, so once a minute is enough here.
      const synced = Date.now() - (this.syncedAt.get(msg.source) ?? -Infinity) < SYNC_CHECK_MS;
      return handleEngine(this.engineCtx(msg.source), msg, { synced }).then(() => {
        if (!synced) this.syncedAt.set(msg.source, Date.now());
      });
    });
    this.chain = p.catch(() => {});
    return p;
  }

  private engineCtx(source: Source): Ctx {
    const env = this.env;
    return makeCtx(env, source, {
      waitUntil: p => this.ctx.waitUntil(p),
      queues: {
        // From inside the engine, a new message joins the line here; it is not
        // awaited, or the engine would wait for itself.
        engine: {
          send: async (m, o) => {
            if (o?.delaySeconds) return this.at(Date.now() + o.delaySeconds * 1000, m);
            void this.runOrRetry(m, 0);
          },
        },
        work: env.WORK_Q,
        uploads: env.UPLOADS_Q,
      },
      engineAt: (when, m) => this.at(when, m),
    });
  }
}
