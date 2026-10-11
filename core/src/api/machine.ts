// Machine endpoints: no login, each request carries a token made in the admin
// panel. Live data only.

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { checkMachineToken } from '../auth';
import { makeCtx, type Ctx } from '../ctx';
import { first, Tx } from '../db';
import type { Env } from '../env';
import { ensureSynced } from '../sync';
import { inputCtx } from '../unitctx';
import { sha256Hex, UserError } from '../util';

type Vars = { ctx: Ctx };

export function machineRouter(): Hono<{ Bindings: Env; Variables: Vars }> {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>();

  app.onError((e, c) => {
    if (e instanceof UserError) return c.json({ error: e.message }, e.status as 400);
    console.error(e);
    return c.json({ error: 'Server error.' }, 500);
  });

  app.use('*', async (c, next) => {
    let waitUntil: (p: Promise<unknown>) => void;
    try { const ec = c.executionCtx; waitUntil = p => ec.waitUntil(p); } catch { waitUntil = p => { p.catch(console.error); }; }
    const ctx = makeCtx(c.env, 'live', { waitUntil });
    await ensureSynced(ctx);
    c.set('ctx', ctx);
    await next();
  });

  // The service worker renews a push subscription from the web app's origin.
  app.use('/push/*', cors({ origin: '*', allowMethods: ['POST', 'OPTIONS'], allowHeaders: ['content-type'] }));

  app.get('/health', c => c.json({ ok: true }));

  /** Input from the phone bridge (and other machine sources). Each unit that declared the source handles it. */
  app.post('/ingest/:source', async c => {
    const ctx = c.var.ctx;
    if (!(await checkMachineToken(ctx, c.req.header('authorization') ?? null, ['bridge']))) return c.json({ error: 'A valid bridge token is required.' }, 401);
    const source = c.req.param('source');
    const handlers = ctx.reg.inputHandlers(source);
    if (!handlers.length) return c.json({ error: `No unit takes input from "${source}".` }, 404);
    let b: unknown;
    try { b = await c.req.json(); } catch { return c.json({ error: 'Send JSON: {"items": [...]}.' }, 400); }
    // An app that sends its own shape (e.g. HC Webhook's one object per sync)
    // is passed on whole, as a single item.
    if (b && typeof b === 'object' && !Array.isArray(b) && !('items' in b)) b = { items: [b] };
    const items = z.object({ items: z.array(z.unknown()).max(1000) }).safeParse(b);
    if (!items.success) return c.json({ error: 'Send JSON: {"items": [...]}.' }, 400);
    let accepted = 0, duplicates = 0;
    for (const item of items.data.items) {
      const key = await sha256Hex(JSON.stringify(item));
      for (const { unit, handler } of handlers) {
        const r = await handler.handle(inputCtx(ctx, unit.id, `ingest:${source}:${key}`), item);
        if (r.accepted) accepted++;
        if (r.duplicate) duplicates++;
      }
    }
    await new Tx(ctx).event('ingest.received', { source, items: items.data.items.length, accepted, duplicates }).commit();
    return c.json({ accepted, duplicates });
  });

  /** A browser rotated its push subscription; the service worker sends the new one with its device token. */
  app.post('/push/renew', async c => {
    const ctx = c.var.ctx;
    const b = z.object({
      device_token: z.string().min(10),
      subscription: z.object({ endpoint: z.string().url().startsWith('https://'), keys: z.object({ p256dh: z.string(), auth: z.string() }) }),
    }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: 'Not a valid renewal.' }, 400);
    const row = await first<{ id: string }>(ctx, 'SELECT id FROM push_subscriptions WHERE device_token_hash = ?', await sha256Hex(b.data.device_token));
    if (!row) return c.json({ error: 'Unknown device. Add it again from the admin panel.' }, 401);
    await new Tx(ctx)
      .run('UPDATE push_subscriptions SET endpoint = ?, p256dh = ?, auth = ?, failures = 0 WHERE id = ?', b.data.subscription.endpoint, b.data.subscription.keys.p256dh, b.data.subscription.keys.auth, row.id)
      .event('push.device_renewed', { id: row.id })
      .commit();
    return c.json({ ok: true });
  });

  app.all('/runner/*', c => c.json({ error: 'The local runner arrives in phase 5.' }, 501));
  app.all('/mcp', c => c.json({ error: 'The MCP endpoint arrives in phase 5.' }, 501));

  return app;
}
