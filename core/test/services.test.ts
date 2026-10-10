import { afterEach, describe, expect, it } from 'vitest';
import { tick } from '../src/cron';
import { all } from '../src/db';
import { serviceSecrets, setFakeService } from '../src/services';
import { inputCtx } from '../src/unitctx';
import { Harness } from './harness';

// The sample unit declares one pretend service, "example": 2 calls a minute, 3 a day.

afterEach(() => setFakeService('sample', 'example', null));

describe('outside services are read-only and stay inside their limits', () => {
  it('calls with GET, passes the query, and counts calls', async () => {
    const h = await new Harness().init();
    const seen: string[] = [];
    setFakeService('sample', 'example', url => { seen.push(url.toString()); return { ok: true, n: seen.length }; });
    const ctx = inputCtx(h.ctx, 'sample', 't');
    expect((await ctx.services.status('example')).ready).toBe(true);
    expect(await ctx.services.get('example', '/api/v1/things', { from: '2026-10-01', page: 2, skip: undefined })).toEqual({ ok: true, n: 1 });
    expect(seen[0]).toBe('https://example.test/api/v1/things?from=2026-10-01&page=2');
    const st = await ctx.services.status('example');
    expect(st).toMatchObject({ calls_today: 1, per_day: 3, last_error: null });
    expect(st.last_ok).toBe(h.t);
    // A unit has no way to send anything but GET: the context has no other method.
    expect(Object.keys(ctx.services).sort()).toEqual(['get', 'status']);
  });

  it('refuses calls over the minute and day limits', async () => {
    const h = await new Harness().init();
    setFakeService('sample', 'example', () => ({}));
    const ctx = inputCtx(h.ctx, 'sample', 't');
    await ctx.services.get('example', '/a');
    await ctx.services.get('example', '/b');
    await expect(ctx.services.get('example', '/c')).rejects.toThrow(/2 calls a minute/);
    h.advance(60_000);
    await ctx.services.get('example', '/c');
    h.advance(60_000);
    await expect(ctx.services.get('example', '/d')).rejects.toThrow(/3 calls a day/);
    // A new Bangkok day starts the count again.
    h.t = Date.parse('2026-10-13T00:00:00+07:00');
    await ctx.services.get('example', '/d');
  });

  it('never leaves the declared origin, and never calls out in demo mode', async () => {
    const h = await new Harness().init();
    setFakeService('sample', 'example', () => ({}));
    const ctx = inputCtx(h.ctx, 'sample', 't');
    await expect(ctx.services.get('example', 'https://elsewhere.test/x')).rejects.toThrow(/must stay on/);
    await expect(ctx.services.get('example', '//elsewhere.test/x')).rejects.toThrow(/must stay on/);
    await expect(ctx.services.get('nope', '/x')).rejects.toThrow(/no service called/);

    const d = await new Harness('demo').init();
    const dctx = inputCtx(d.ctx, 'sample', 't');
    expect((await dctx.services.status('example')).ready).toBe(false);
    await expect(dctx.services.get('example', '/x')).rejects.toThrow(/DEMO/);
  });

  it('says which secret is missing, and the admin panel lists it', async () => {
    const h = await new Harness().init();
    const ctx = inputCtx(h.ctx, 'sample', 't');
    expect((await ctx.services.status('example')).ready).toBe(false);
    await expect(ctx.services.get('example', '/x')).rejects.toThrow(/SAMPLE_API_KEY/);
    expect(serviceSecrets(h.ctx)).toContainEqual({ unit: 'sample', unit_name: 'Sample', service: 'example', secret: 'SAMPLE_API_KEY', set: false });
  });

  it('a failing trigger goes on the problem list, and comes off when it works again', async () => {
    const h = await new Harness().init();
    setFakeService('sample', 'example', () => { throw new Error('answered 500'); });
    await tick(h.ctx);
    const open = () => all<{ message: string }>(h.ctx, "SELECT message FROM problems WHERE kind = 'trigger_failed' AND ref_id = 'sample:poll' AND resolved_at IS NULL");
    expect((await open())[0].message).toMatch(/answered 500/);
    expect((await inputCtx(h.ctx, 'sample', 't').services.status('example')).last_error).toMatch(/answered 500/);
    setFakeService('sample', 'example', () => ({ ok: true }));
    h.advance(60_000);
    await tick(h.ctx);
    expect(await open()).toEqual([]);
    expect((await h.events('problem.resolved')).length).toBe(1);
  });
});
