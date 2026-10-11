// A test harness: a fake clock and fake queues, so trips, walks and retries can
// be run in order without real waiting. The real code runs unchanged; only the
// clock and the queue are swapped.

import { env } from 'cloudflare:test';
import type { Source } from '../src/contract';
import { makeCtx, type Ctx, type QueueLike } from '../src/ctx';
import { handleBucketEvent } from '../src/buckets';
import { all, type StoredEvent } from '../src/db';
import { handleEngine } from '../src/engine';
import type { BucketEvent, EngineMsg, Env, WorkMsg } from '../src/env';
import { runJob } from '../src/jobs/run';
import { forgetSync, ensureSynced } from '../src/sync';
import { parseJson } from '../src/util';

export const testEnv = env as unknown as Env;

const TABLES = ['units', 'agents', 'carriers', 'trips', 'mail', 'files', 'mail_files', 'jobs', 'job_steps', 'usage', 'records', 'settings',
  'memory', 'events', 'streak_periods', 'streak_runs', 'xp_awards', 'badges', 'levels', 'problems', 'notices', 'push_subscriptions',
  'push_log', 'runners', 'local_calls', 'briefs', 'once', 'models', 'machine_tokens', 'system_state'];

export async function resetDb(db: D1Database): Promise<void> {
  await db.batch(TABLES.map(t => db.prepare(`DELETE FROM ${t}`)));
  forgetSync();
}

interface Item { at: number; seq: number; kind: 'engine' | 'work' | 'uploads'; body: EngineMsg | WorkMsg | BucketEvent }

export class Harness {
  t: number;
  seq = 0;
  items: Item[] = [];
  ctx: Ctx;
  handled: Item[] = [];

  constructor(source: Source = 'live', start = Date.parse('2026-10-12T03:00:00Z')) {
    this.t = start;
    const push = (kind: Item['kind']) => ({
      send: async (body: unknown, opts?: { delaySeconds?: number }) => {
        this.items.push({ at: this.t + (opts?.delaySeconds ?? 0) * 1000, seq: this.seq++, kind, body: body as Item['body'] });
      },
    }) as QueueLike<never>;
    this.ctx = makeCtx(testEnv, source, { now: () => this.t, queues: {
      engine: push('engine') as QueueLike<EngineMsg>, work: push('work') as QueueLike<WorkMsg>, uploads: push('uploads') as QueueLike<BucketEvent>,
    } });
  }

  async init(): Promise<this> {
    await resetDb(this.ctx.db);
    await ensureSynced(this.ctx);
    return this;
  }

  private next(): Item | undefined {
    if (!this.items.length) return undefined;
    this.items.sort((a, b) => a.at - b.at || a.seq - b.seq);
    return this.items[0];
  }

  /** Delivers queued messages in time order, moving the clock forward, until nothing is left or `ms` has passed. */
  async run(ms = 10 * 60_000, opts: { duplicate?: boolean } = {}): Promise<void> {
    const end = this.t + ms;
    for (let i = 0; i < 5000; i++) {
      const it = this.next();
      if (!it || it.at > end) { this.t = Math.max(this.t, Math.min(end, it?.at ?? end)); return; }
      this.items.shift();
      if (it.at > this.t) this.t = it.at;
      await this.deliver(it);
      if (opts.duplicate) await this.deliver(it);
    }
    throw new Error('Harness ran 5000 messages without settling');
  }

  async deliver(it: Item): Promise<void> {
    this.handled.push(it);
    if (it.kind === 'work') await runJob(this.ctx, (it.body as WorkMsg).job);
    else if (it.kind === 'uploads') await handleBucketEvent(this.ctx, it.body as BucketEvent);
    else await handleEngine(this.ctx, it.body as EngineMsg);
  }

  advance(ms: number): void { this.t += ms; }

  async events(type?: string): Promise<(StoredEvent & { parsed: Record<string, unknown> })[]> {
    const rows = type
      ? await all<StoredEvent>(this.ctx, 'SELECT * FROM events WHERE type = ? ORDER BY id', type)
      : await all<StoredEvent>(this.ctx, 'SELECT * FROM events ORDER BY id');
    return rows.map(r => ({ ...r, parsed: parseJson<Record<string, unknown>>(r.data, {}) }));
  }
}
