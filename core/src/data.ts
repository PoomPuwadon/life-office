// Records, memory and files. Every change is an event. Records are facts a unit
// keeps; memory is shared knowledge and history; files are bytes in R2.

import type { FileRef, MemoryEntry, MemoryInput, MemoryQuery, NewRecord, RecordFilter, RecordRow } from './contract';
import type { Ctx } from './ctx';
import { all, first, placeholders, Tx } from './db';
import { bkkDay } from './time';
import { newId, parseJson, sha256Hex, UserError } from './util';

/* ---------------- records ---------------- */

interface RecordDb {
  id: string; unit_id: string; type: string; data: string; occurred_at: number; day: string; source: string | null;
  created_at: number; updated_at: number | null; deleted_at: number | null;
}

export const toRecord = (r: RecordDb): RecordRow => ({
  id: r.id, unit_id: r.unit_id, type: r.type, data: parseJson(r.data, {}), occurred_at: r.occurred_at, day: r.day,
  source: r.source, created_at: r.created_at, updated_at: r.updated_at,
});

/** Called after any record change, so streaks are worked out again. Set by the streaks module. */
export const recordHooks: { changed: (ctx: Ctx, unit: string, type: string) => Promise<void> } = { changed: async () => {} };

export async function addRecord(ctx: Ctx, unit: string, r: NewRecord): Promise<string> {
  if (!r.type || !/^[a-z][a-z0-9_]*$/.test(r.type)) throw new UserError('A record type is lower case letters, digits and _.');
  const key = r.key ? `${unit}:${r.key}` : null;
  if (key) {
    const ex = await first<{ id: string }>(ctx, 'SELECT id FROM records WHERE idem_key = ?', key);
    if (ex) return ex.id;
  }
  const id = newId();
  const at = r.occurredAt ?? ctx.now();
  await new Tx(ctx)
    .run(`INSERT OR IGNORE INTO records (id, unit_id, type, data, occurred_at, day, source, idem_key, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, unit, r.type, JSON.stringify(r.data), at, bkkDay(at), r.source ?? null, key, ctx.now())
    .event('record.created', { id, type: r.type, day: bkkDay(at), data: r.data }, { unit, subject: id })
    .commit();
  await recordHooks.changed(ctx, unit, r.type);
  return id;
}

export async function getRecord(ctx: Ctx, id: string): Promise<RecordRow | null> {
  const r = await first<RecordDb>(ctx, 'SELECT * FROM records WHERE id = ? AND deleted_at IS NULL', id);
  return r ? toRecord(r) : null;
}

export async function updateRecord(ctx: Ctx, id: string, data: Record<string, unknown>, onlyUnit?: string): Promise<RecordRow> {
  const cur = await first<RecordDb>(ctx, 'SELECT * FROM records WHERE id = ? AND deleted_at IS NULL', id);
  if (!cur || (onlyUnit && cur.unit_id !== onlyUnit)) throw new UserError('That record does not exist.', 404);
  const occurred = typeof data.occurred_at === 'number' ? data.occurred_at : null;
  const next = { ...data };
  delete next.occurred_at;
  await new Tx(ctx)
    .run('UPDATE records SET data = ?, occurred_at = COALESCE(?, occurred_at), day = COALESCE(?, day), updated_at = ? WHERE id = ?',
      JSON.stringify(next), occurred, occurred == null ? null : bkkDay(occurred), ctx.now(), id)
    .event('record.updated', { id, type: cur.type, old: parseJson(cur.data, {}), new: next }, { unit: cur.unit_id, subject: id })
    .commit();
  await recordHooks.changed(ctx, cur.unit_id, cur.type);
  return (await getRecord(ctx, id))!;
}

export async function removeRecord(ctx: Ctx, id: string, onlyUnit?: string): Promise<void> {
  const cur = await first<RecordDb>(ctx, 'SELECT * FROM records WHERE id = ? AND deleted_at IS NULL', id);
  if (!cur || (onlyUnit && cur.unit_id !== onlyUnit)) throw new UserError('That record does not exist.', 404);
  await new Tx(ctx)
    .run('UPDATE records SET deleted_at = ? WHERE id = ?', ctx.now(), id)
    .event('record.deleted', { id, type: cur.type, data: parseJson(cur.data, {}) }, { unit: cur.unit_id, subject: id })
    .commit();
  await recordHooks.changed(ctx, cur.unit_id, cur.type);
}

export async function listRecords(ctx: Ctx, unit: string | null, f: RecordFilter = {}, cursor?: number): Promise<RecordRow[]> {
  const where = ['deleted_at IS NULL'];
  const params: unknown[] = [];
  if (unit) { where.push('unit_id = ?'); params.push(unit); }
  if (f.type) { where.push('type = ?'); params.push(f.type); }
  if (f.from) { where.push('day >= ?'); params.push(f.from); }
  if (f.to) { where.push('day <= ?'); params.push(f.to); }
  if (cursor) { where.push('occurred_at < ?'); params.push(cursor); }
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 5000);
  const rows = await all<RecordDb>(ctx, `SELECT * FROM records WHERE ${where.join(' AND ')} ORDER BY occurred_at DESC LIMIT ${limit}`, ...params);
  return rows.map(toRecord);
}

/** Another unit's shared records. Empty, never an error, if the owner is gone or does not share the type. */
export async function sharedRecords(ctx: Ctx, owner: string, type: string, f: RecordFilter = {}): Promise<RecordRow[]> {
  if (!ctx.reg.unit(owner) || !ctx.reg.shares(owner, type)) return [];
  return listRecords(ctx, owner, { ...f, type });
}

/* ---------------- memory ---------------- */

interface MemoryDb {
  id: string; unit_id: string | null; kind: string; title: string; body: string; data: string | null; period: string | null;
  tags: string | null; ref_kind: string | null; ref_id: string | null; created_at: number;
}

export const toMemory = (m: MemoryDb): MemoryEntry & { ref_kind: string | null; ref_id: string | null } => ({
  id: m.id, unit_id: m.unit_id, kind: m.kind, title: m.title, body: m.body, data: parseJson(m.data, null), period: m.period,
  tags: parseJson<string[]>(m.tags, []), created_at: m.created_at, ref_kind: m.ref_kind, ref_id: m.ref_id,
});

export interface MemoryWrite extends MemoryInput { unit: string | null; refKind?: string; refId?: string }

export function writeMemoryIn(tx: Tx, e: MemoryWrite): string {
  const id = newId();
  tx.run(`INSERT OR IGNORE INTO memory (id, unit_id, kind, title, body, data, period, tags, ref_kind, ref_id, idem_key, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, e.unit, e.kind, e.title, e.body, e.data ? JSON.stringify(e.data) : null, e.period ?? null,
    JSON.stringify(e.tags ?? []), e.refKind ?? null, e.refId ?? null, e.key ?? null, tx.ctx.now());
  tx.event('memory.written', { id, kind: e.kind, title: e.title, period: e.period ?? null }, { unit: e.unit, subject: id });
  return id;
}

export async function writeMemory(ctx: Ctx, e: MemoryWrite): Promise<string> {
  if (e.key) {
    const ex = await first<{ id: string }>(ctx, 'SELECT id FROM memory WHERE idem_key = ?', e.key);
    if (ex) return ex.id;
  }
  const tx = new Tx(ctx);
  const id = writeMemoryIn(tx, e);
  await tx.commit();
  return id;
}

/** Plain substring search: works for Thai, which has no spaces between words. */
export async function readMemory(ctx: Ctx, q: MemoryQuery & { before?: number }): Promise<ReturnType<typeof toMemory>[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.unit) { where.push('(unit_id = ? OR unit_id IS NULL)'); params.push(q.unit); }
  if (q.kind) { where.push('kind = ?'); params.push(q.kind); }
  if (q.period) { where.push('period LIKE ?'); params.push(`${q.period}%`); }
  if (q.before) { where.push('created_at < ?'); params.push(q.before); }
  for (const term of (q.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
    where.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
    const like = `%${term.replace(/[\\%_]/g, c => '\\' + c)}%`;
    params.push(like, like, like);
  }
  const limit = Math.min(Math.max(q.limit ?? 30, 1), 200);
  const rows = await all<MemoryDb>(ctx, `SELECT * FROM memory ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${limit}`, ...params);
  return rows.map(toMemory);
}

export async function getMemory(ctx: Ctx, id: string): Promise<ReturnType<typeof toMemory> | null> {
  const r = await first<MemoryDb>(ctx, 'SELECT * FROM memory WHERE id = ?', id);
  return r ? toMemory(r) : null;
}

/* ---------------- files ---------------- */

interface FileDb { id: string; r2_key: string; name: string | null; content_type: string | null; size: number | null; sha256: string | null }

export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export async function putFile(ctx: Ctx, bytes: ArrayBuffer, meta: { name?: string | null; contentType?: string | null; source?: string }): Promise<FileRef> {
  if (bytes.byteLength === 0) throw new UserError('The file is empty.');
  if (bytes.byteLength > MAX_FILE_BYTES) throw new UserError('The file is larger than 15 MB.');
  const id = newId();
  const key = `${ctx.filePrefix}files/${id}`;
  const sha = await sha256Hex(bytes);
  await ctx.files.put(key, bytes, { httpMetadata: { contentType: meta.contentType ?? 'application/octet-stream' } });
  await new Tx(ctx)
    .run('INSERT INTO files (id, r2_key, name, content_type, size, sha256, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, key, meta.name ?? null, meta.contentType ?? null, bytes.byteLength, sha, meta.source ?? 'upload', ctx.now())
    .event('file.added', { id, name: meta.name ?? null, size: bytes.byteLength })
    .commit();
  return { id, name: meta.name ?? null, content_type: meta.contentType ?? null, size: bytes.byteLength };
}

export async function fileRow(ctx: Ctx, id: string): Promise<FileDb | null> {
  return first<FileDb>(ctx, 'SELECT * FROM files WHERE id = ?', id);
}

export async function getFile(ctx: Ctx, id: string): Promise<{ ref: FileRef; bytes: ArrayBuffer } | null> {
  const f = await fileRow(ctx, id);
  if (!f) return null;
  const obj = await ctx.files.get(f.r2_key);
  if (!obj) return null;
  return { ref: { id: f.id, name: f.name, content_type: f.content_type, size: f.size }, bytes: await obj.arrayBuffer() };
}

export async function fileRefs(ctx: Ctx, ids: string[]): Promise<FileRef[]> {
  if (!ids.length) return [];
  const rows = await all<FileDb>(ctx, `SELECT * FROM files WHERE id IN (${placeholders(ids.length)})`, ...ids);
  return rows.map(f => ({ id: f.id, name: f.name, content_type: f.content_type, size: f.size }));
}
