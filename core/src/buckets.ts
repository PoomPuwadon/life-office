// Upload buckets: R2 buckets that units declare as inputs (`inputs: [{bucket:
// <name>}]`). Something outside writes an object (the phone's folder sync);
// R2's object-created event reaches the uploads queue; the object is copied into
// the core's files and handed to every unit that declared the bucket. The core
// never knows what the objects are. Local dev gets no R2 events, so the scan
// (also useful after a lost event) queues the same events by listing the bucket.

import type { BucketItem } from './contract';
import type { Ctx } from './ctx';
import { putFile } from './data';
import { all, emit, first, run } from './db';
import type { BucketEvent } from './env';
import { openProblem } from './notify';
import type { BucketDef } from './registry/types';
import { inputCtx } from './unitctx';
import { sha256Hex, UserError } from './util';

/** R2 actions that mean a new or replaced object. Deletions are only logged. */
const CREATED = new Set(['PutObject', 'CopyObject', 'CompleteMultipartUpload']);

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf', txt: 'text/plain', json: 'application/json',
};

/** Folder-sync apps often send no content type, so fall back to the file's extension. */
function contentType(key: string, given: string | undefined): string {
  if (given && given !== 'application/octet-stream') return given;
  return TYPES[key.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

function bindingOf(ctx: Ctx, def: BucketDef): R2Bucket | null {
  return ((ctx.env as unknown as Record<string, unknown>)[def.binding] as R2Bucket | undefined) ?? null;
}

const doneKey = (def: BucketDef, key: string, etag: string) => `bucket:${def.input}:${key}:${etag}`;

/** One event from the uploads queue. Safe to repeat: an object is handed over once. */
export async function handleBucketEvent(ctx: Ctx, ev: BucketEvent): Promise<void> {
  if (ctx.source !== 'live') return; // Upload buckets hold live data only.
  const def = ctx.reg.bucketByName(ev.bucket);
  const key = ev.object?.key;
  if (!def || !key) {
    await emit(ctx, 'bucket.ignored', { bucket: ev.bucket ?? null, key: key ?? null, reason: 'No unit takes uploads from this bucket.' });
    return;
  }
  if (!CREATED.has(ev.action)) {
    await emit(ctx, 'bucket.ignored', { bucket: def.input, key, action: ev.action, reason: 'Only new objects are read.' });
    return;
  }
  await ingestObject(ctx, def, key);
}

/** Copies one object into the files and hands it to each unit that declared the bucket. */
export async function ingestObject(ctx: Ctx, def: BucketDef, key: string): Promise<{ accepted: number; duplicates: number } | null> {
  const handlers = ctx.reg.inputHandlers(`bucket:${def.input}`);
  if (!handlers.length) {
    await emit(ctx, 'bucket.ignored', { bucket: def.input, key, reason: 'No unit has a handler for this bucket.' });
    return null;
  }
  const bucket = bindingOf(ctx, def);
  if (!bucket) throw new Error(`The R2 binding ${def.binding} is missing from wrangler.jsonc.`);
  const obj = await bucket.get(key);
  if (!obj) {
    await emit(ctx, 'bucket.ignored', { bucket: def.input, key, reason: 'The object was gone before it could be read.' });
    return null;
  }
  const done = doneKey(def, key, obj.etag);
  if (await first(ctx, 'SELECT key FROM once WHERE key = ?', done)) return null;

  const bytes = await obj.arrayBuffer();
  const sha256 = await sha256Hex(bytes);
  const source = `bucket:${def.input}`;
  const name = key.split('/').pop() ?? key;
  const type = contentType(key, obj.httpMetadata?.contentType);
  // The same bytes uploaded again (another name, a re-sync) reuse the stored copy.
  let file = await first<{ id: string; name: string | null; content_type: string | null; size: number | null }>(ctx,
    'SELECT id, name, content_type, size FROM files WHERE sha256 = ? AND source = ?', sha256, source);
  if (!file) {
    try {
      file = await putFile(ctx, bytes, { name, contentType: type, source });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      await openProblem(ctx, { kind: 'upload_refused', refKind: 'bucket', refId: `${def.input}:${key}`, message: `${key} in the ${def.input} bucket was not read: ${e.message}` });
      await run(ctx, 'INSERT OR IGNORE INTO once (key, at) VALUES (?, ?)', done, ctx.now());
      return null;
    }
  }

  const item: BucketItem = {
    bucket: def.input, key, size: obj.size, etag: obj.etag, uploaded_at: obj.uploaded.getTime(),
    file: { id: file.id, name: file.name, content_type: file.content_type, size: file.size }, sha256,
  };
  let accepted = 0, duplicates = 0;
  for (const { unit, handler } of handlers) {
    const r = await handler.handle(inputCtx(ctx, unit.id, `${source}:${sha256}`), item);
    if (r.accepted) accepted++;
    if (r.duplicate) duplicates++;
  }
  await run(ctx, 'INSERT OR IGNORE INTO once (key, at) VALUES (?, ?)', done, ctx.now());
  await emit(ctx, 'bucket.received', {
    bucket: def.input, key, size: obj.size, file: file.id, units: handlers.map(h => h.unit.id), accepted, duplicates,
  }, { subject: file.id });
  return { accepted, duplicates };
}

/** Lists a declared bucket and queues an event for every object not handed over yet. */
export async function scanBucket(ctx: Ctx, input: string): Promise<{ listed: number; queued: number }> {
  if (ctx.source !== 'live') throw new UserError('Upload buckets hold live data only; the demo sandbox has none.');
  const def = ctx.reg.bucket(input);
  if (!def) throw new UserError(`No unit takes uploads from a bucket called "${input}".`, 404);
  const bucket = bindingOf(ctx, def);
  if (!bucket) throw new UserError(`The R2 binding ${def.binding} is missing from wrangler.jsonc.`);
  const queue = ctx.queues.uploads;
  if (!queue) throw new UserError('The uploads queue is not bound. Check wrangler.jsonc.');
  const seen = new Set((await all<{ key: string }>(ctx, 'SELECT key FROM once WHERE key LIKE ?', `bucket:${def.input}:%`)).map(r => r.key));
  let listed = 0, queued = 0;
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const res = await bucket.list({ cursor, limit: 1000 });
    for (const o of res.objects) {
      listed++;
      if (seen.has(doneKey(def, o.key, o.etag))) continue;
      await queue.send({ action: 'PutObject', bucket: def.bucket_name, object: { key: o.key, size: o.size, eTag: o.etag }, eventTime: o.uploaded.toISOString(), scan: true });
      queued++;
    }
    if (!res.truncated) break;
    cursor = res.cursor;
  }
  await emit(ctx, 'bucket.scanned', { bucket: def.input, listed, queued });
  return { listed, queued };
}

/** The declared buckets, for the admin panel. */
export function bucketList(ctx: Ctx): { input: string; bucket_name: string; bound: boolean; units: string[] }[] {
  return ctx.reg.buckets().map(b => ({
    input: b.input, bucket_name: b.bucket_name, bound: !!bindingOf(ctx, b),
    units: ctx.reg.inputHandlers(`bucket:${b.input}`).map(h => h.unit.id),
  }));
}
