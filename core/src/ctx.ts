// The context every core function runs in: live or demo, which database and
// file prefix, the clock and the queues. Demo never touches live data: it has
// its own database, its own file prefix and only the fake provider.

import { registry as registryData } from '@life/registry';
import type { Source } from './contract';
import type { BucketEvent, EngineBody, EngineMsg, Env, WorkMsg } from './env';
import { Registry } from './registry';

export interface QueueLike<T> {
  send(body: T, opts?: { delaySeconds?: number }): Promise<unknown>;
}

export interface Ctx {
  env: Env;
  source: Source;
  db: D1Database;
  files: R2Bucket;
  filePrefix: string;
  reg: Registry;
  now(): number;
  queues: { engine: QueueLike<EngineMsg>; work: QueueLike<WorkMsg>; uploads?: QueueLike<BucketEvent> };
  /** Engine messages at an exact moment (the Engine Durable Object's alarms). Without it, waits are queue delays. */
  engineAt?: (whenMs: number, msg: EngineMsg) => Promise<unknown>;
  /** All model calls use the fake provider (tests and demo). */
  fake: boolean;
  waitUntil(p: Promise<unknown>): void;
}

let sharedRegistry: Registry | null = null;
export function getRegistry(): Registry {
  sharedRegistry ??= new Registry(registryData);
  return sharedRegistry;
}

export interface CtxOptions {
  now?: () => number;
  queues?: Ctx['queues'];
  engineAt?: Ctx['engineAt'];
  waitUntil?: (p: Promise<unknown>) => void;
}

export function makeCtx(env: Env, source: Source, opts: CtxOptions = {}): Ctx {
  const db = source === 'demo' ? env.DEMO_DB : env.DB;
  if (!db) throw new Error(`No database bound for ${source}`);
  let queues = opts.queues;
  let engineAt = opts.engineAt;
  if (!queues) {
    queues = { engine: env.ENGINE_Q, work: env.WORK_Q, uploads: env.UPLOADS_Q };
    // Where the Engine Durable Object is bound, engine messages go straight to it
    // and timed waits are its alarms (to the millisecond, unlike queue delays).
    if (env.ENGINE) {
      const stub = env.ENGINE.get(env.ENGINE.idFromName(source));
      queues = { ...queues, engine: { send: (msg, o) => (o?.delaySeconds ? stub.at(Date.now() + o.delaySeconds * 1000, msg) : stub.send(msg)) } };
      engineAt = engineAt ?? ((when, msg) => stub.at(when, msg));
    }
  }
  return {
    env,
    source,
    db,
    files: env.FILES,
    filePrefix: source === 'demo' ? 'demo/' : '',
    reg: getRegistry(),
    now: opts.now ?? (() => Date.now()),
    queues,
    engineAt,
    fake: source === 'demo' || env.FAKE_PROVIDER === '1',
    waitUntil: opts.waitUntil ?? (p => { p.catch(e => console.error('background task failed', e)); }),
  };
}

/** Ask the engine to do something now. */
export function kick(ctx: Ctx, body: EngineBody): Promise<unknown> {
  return ctx.queues.engine.send({ ...body, source: ctx.source } as EngineMsg);
}

/** Ask the engine to do something at a moment. Waits use queue delays, never a sleeping request. */
export function kickAt(ctx: Ctx, whenMs: number, body: EngineBody): Promise<unknown> {
  if (ctx.engineAt) return ctx.engineAt(whenMs, { ...body, source: ctx.source } as EngineMsg);
  const delay = Math.max(0, Math.ceil((whenMs - ctx.now()) / 1000));
  return ctx.queues.engine.send({ ...body, source: ctx.source } as EngineMsg, { delaySeconds: Math.min(delay, 86400) });
}

export function queueWork(ctx: Ctx, job: string, delaySeconds = 0): Promise<unknown> {
  return ctx.queues.work.send({ job, source: ctx.source }, delaySeconds ? { delaySeconds } : undefined);
}
