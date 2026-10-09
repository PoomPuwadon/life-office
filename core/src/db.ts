// Small helpers over D1. A Tx collects statements and events and writes them in
// one batch, so a change and its event are stored together or not at all.

import type { Ctx } from './ctx';

export type Row = Record<string, unknown>;

export async function all<T = Row>(ctx: Ctx, sql: string, ...params: unknown[]): Promise<T[]> {
  const r = await ctx.db.prepare(sql).bind(...params).all<T>();
  return r.results ?? [];
}

export async function first<T = Row>(ctx: Ctx, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await ctx.db.prepare(sql).bind(...params).first<T>()) ?? null;
}

export async function run(ctx: Ctx, sql: string, ...params: unknown[]): Promise<D1Result> {
  return ctx.db.prepare(sql).bind(...params).run();
}

export const placeholders = (n: number): string => Array(n).fill('?').join(',');

export interface EventRefs { unit?: string | null; agent?: string | null; subject?: string | null }

export interface StoredEvent {
  id: number;
  at: number;
  type: string;
  source: string;
  unit_id: string | null;
  agent_id: string | null;
  subject_id: string | null;
  data: string;
}

export class Tx {
  readonly ctx: Ctx;
  private stmts: D1PreparedStatement[] = [];
  private after: (() => Promise<unknown>)[] = [];
  eventCount = 0;

  constructor(ctx: Ctx) { this.ctx = ctx; }

  run(sql: string, ...params: unknown[]): this {
    this.stmts.push(this.ctx.db.prepare(sql).bind(...params.map(p => (p === undefined ? null : p))));
    return this;
  }

  event(type: string, data: Record<string, unknown>, refs: EventRefs = {}): this {
    this.eventCount++;
    return this.run(
      'INSERT INTO events (at, type, source, unit_id, agent_id, subject_id, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
      this.ctx.now(), type, this.ctx.source, refs.unit ?? null, refs.agent ?? null, refs.subject ?? null, JSON.stringify(data),
    );
  }

  /** Runs after the batch is stored, e.g. queue sends. */
  onCommit(fn: () => Promise<unknown>): this {
    this.after.push(fn);
    return this;
  }

  get size(): number { return this.stmts.length; }

  async commit(): Promise<void> {
    if (this.stmts.length) await this.ctx.db.batch(this.stmts);
    this.stmts = [];
    const after = this.after;
    this.after = [];
    for (const fn of after) await fn();
  }
}

/** Write one event on its own. */
export async function emit(ctx: Ctx, type: string, data: Record<string, unknown>, refs: EventRefs = {}): Promise<void> {
  await new Tx(ctx).event(type, data, refs).commit();
}

/** Marks a key as done. Returns false if it was already done. */
export async function once(ctx: Ctx, key: string): Promise<boolean> {
  const r = await run(ctx, 'INSERT OR IGNORE INTO once (key, at) VALUES (?, ?)', key, ctx.now());
  return (r.meta.changes ?? 0) > 0;
}

export async function getState(ctx: Ctx, key: string): Promise<string | null> {
  const r = await first<{ value: string }>(ctx, 'SELECT value FROM system_state WHERE key = ?', key);
  return r?.value ?? null;
}

export async function setState(ctx: Ctx, key: string, value: string): Promise<void> {
  await run(ctx, 'INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    key, value, ctx.now());
}
