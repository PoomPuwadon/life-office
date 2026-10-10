import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { handleBucketEvent, scanBucket } from '../src/buckets';
import { all, first } from '../src/db';
import { createMail } from '../src/mail';
import { Harness, testEnv } from './harness';

// The sample fixture declares `inputs: [{bucket: sample_inbox}]`, bound as
// BUCKET_SAMPLE_INBOX (core/test/fixtures/r2.json). Local dev never sends R2
// events, so these tests make the event R2 would send and hand it to the same
// entry point the uploads queue uses.
const bucket = () => (testEnv as unknown as { BUCKET_SAMPLE_INBOX: R2Bucket }).BUCKET_SAMPLE_INBOX;
const NAME = 'lo-test-sample-inbox';

async function clearBucket(): Promise<void> {
  const l = await bucket().list();
  if (l.objects.length) await bucket().delete(l.objects.map(o => o.key));
}

async function put(key: string, text: string) {
  const o = await bucket().put(key, text);
  return { action: 'PutObject', bucket: NAME, object: { key, size: o!.size, eTag: o!.etag }, eventTime: new Date().toISOString() };
}

const uploads = (h: Harness) => all<{ id: string; data: string }>(h.ctx, "SELECT id, data FROM records WHERE unit_id = 'sample' AND type = 'upload'");

describe('upload buckets', () => {
  it('copies a new object into files and hands it to the unit that declared the bucket', async () => {
    const h = await new Harness().init();
    await clearBucket();
    await handleBucketEvent(h.ctx, await put('phone/slip-1.jpg', 'first slip'));
    const recs = await uploads(h);
    expect(recs.length).toBe(1);
    const data = JSON.parse(recs[0].data);
    expect(data.key).toBe('phone/slip-1.jpg');
    const file = await first<{ name: string; content_type: string; source: string; sha256: string }>(h.ctx, 'SELECT * FROM files WHERE id = ?', data.file);
    expect(file).toMatchObject({ name: 'slip-1.jpg', content_type: 'image/jpeg', source: 'bucket:sample_inbox', sha256: data.sha256 });
    expect((await h.ctx.files.get(`files/${data.file}`)) !== null).toBe(true);
    expect((await h.events('bucket.received')).length).toBe(1);
    // A new input creates a job for the unit's agent.
    expect((await first<{ type: string }>(h.ctx, "SELECT type FROM jobs WHERE unit_id = 'sample'"))!.type).toBe('later');
  });

  it('hands an object over once, even if the event comes twice or the same bytes arrive under another name', async () => {
    const h = await new Harness().init();
    await clearBucket();
    const ev = await put('a.png', 'same bytes');
    await handleBucketEvent(h.ctx, ev);
    await handleBucketEvent(h.ctx, ev);
    expect((await h.events('bucket.received')).length).toBe(1);
    await handleBucketEvent(h.ctx, await put('copy-of-a.png', 'same bytes'));
    expect((await all(h.ctx, "SELECT id FROM files WHERE source = 'bucket:sample_inbox'")).length).toBe(1);
    expect((await uploads(h)).length).toBe(1);
  });

  it('ignores deletions, unknown buckets and the demo sandbox', async () => {
    const h = await new Harness().init();
    await clearBucket();
    const ev = await put('b.jpg', 'bytes');
    await handleBucketEvent(h.ctx, { ...ev, action: 'DeleteObject' });
    await handleBucketEvent(h.ctx, { ...ev, bucket: 'someone-elses-bucket' });
    expect((await h.events('bucket.ignored')).length).toBe(2);
    const demo = await new Harness('demo').init();
    await handleBucketEvent(demo.ctx, ev);
    expect((await all(demo.ctx, 'SELECT id FROM files')).length).toBe(0);
    expect((await uploads(h)).length).toBe(0);
  });

  it('scans the bucket and reads only what was not read yet, through the uploads queue', async () => {
    const h = await new Harness().init();
    await clearBucket();
    await handleBucketEvent(h.ctx, await put('one.jpg', 'one'));
    await put('two.jpg', 'two');
    await put('three.jpg', 'three');
    expect(await scanBucket(h.ctx, 'sample_inbox')).toEqual({ listed: 3, queued: 2 });
    await h.run(1000);
    expect((await uploads(h)).length).toBe(3);
    expect(await scanBucket(h.ctx, 'sample_inbox')).toEqual({ listed: 3, queued: 0 });
    await expect(scanBucket(h.ctx, 'nope')).rejects.toThrow(/No unit takes uploads/);
  });

  it('lists declared buckets and refuses a scan in demo', async () => {
    const live = await (await SELF.fetch('https://life.test/api/buckets')).json() as { buckets: { input: string; bound: boolean; units: string[] }[] };
    expect(live.buckets).toEqual(expect.arrayContaining([expect.objectContaining({ input: 'sample_inbox', bound: true, units: ['sample'] })]));
    const res = await SELF.fetch('https://life.test/demo/api/buckets/sample_inbox/scan', { method: 'POST' });
    expect(res.status).toBe(400);
  });
});

describe('errors from unit code', () => {
  it('shows an error a unit’s action throws as a message, not a server error', async () => {
    const h = await new Harness().init();
    const id = await createMail(h.ctx, {
      fromTray: 'hq:chief', toTray: 'hq:me', kind: 'action_request', subject: 'Where should this go?', body: '',
      actions: [{ key: 'a0', use: 'choose_unit', label: 'Send it to', args: { subject: 'x' }, input_schema: {} }],
    });
    await h.ctx.db.prepare("UPDATE mail SET status = 'delivered', delivered_at = ? WHERE id = ?").bind(h.t, id).run();
    const res = await SELF.fetch(`https://life.test/api/mail/${id}/actions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'a0', input: { unit: 'no_such_unit' } }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('Choose one of the listed units.');
  });
});
