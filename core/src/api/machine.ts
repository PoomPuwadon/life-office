// Machine endpoints: no login, each request carries a token made in the admin
// panel. Live data only.

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { checkMachineToken } from '../auth';
import { makeCtx, type Ctx } from '../ctx';
import { fileRow } from '../data';
import { first, Tx } from '../db';
import type { Env } from '../env';
import { callSteps, checkCallToken, checkFileLink, claimCall, failCall, finishCall, heartbeat, releaseCall } from '../local';
import { handleMcp } from '../mcp';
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

  /* ---------- the local runner on my PC ---------- */

  app.use('/runner/*', async (c, next) => {
    if (!(await checkMachineToken(c.var.ctx, c.req.header('authorization') ?? null, ['runner']))) return c.json({ error: 'A valid runner token is required.' }, 401);
    await next();
  });
  const runnerId = z.string().min(1).max(100);
  const parse = async <T extends z.ZodType>(c: { req: { json(): Promise<unknown> } }, schema: T): Promise<z.infer<T>> => {
    const b = schema.safeParse(await c.req.json().catch(() => null));
    if (!b.success) throw new UserError(`Not a valid request: ${b.error.issues.map(i => `${i.path.join('.') || 'body'} ${i.message}`).join('; ')}`);
    return b.data;
  };
  const gone = { error: 'That call is no longer yours: it finished, or its time ran out.' };

  app.post('/runner/heartbeat', async c => {
    const b = await parse(c, z.object({
      runner_id: runnerId, version: z.string().max(40).optional(), limited_until: z.string().nullable().optional(),
      limits: z.object({ five_hour: z.number().nullable().optional(), seven_day: z.number().nullable().optional(), resets_at: z.string().nullable().optional() }).nullable().optional(),
    }));
    return c.json(await heartbeat(c.var.ctx, b));
  });
  app.post('/runner/claim', async c => {
    const b = await parse(c, z.object({ runner_id: runnerId }));
    const call = await claimCall(c.var.ctx, b.runner_id, new URL(c.req.url).origin);
    return call ? c.json({ call }) : c.body(null, 204);
  });
  app.post('/runner/calls/:id/steps', async c => {
    const b = await parse(c, z.object({ runner_id: runnerId, steps: z.array(z.object({ tool: z.string().max(100).nullable().optional(), label: z.string().min(1).max(500) })).max(50) }));
    return (await callSteps(c.var.ctx, c.req.param('id'), b.runner_id, b.steps)) ? c.json({ ok: true }) : c.json(gone, 409);
  });
  app.post('/runner/calls/:id/finish', async c => {
    const b = await parse(c, z.object({
      runner_id: runnerId, text: z.string().max(200_000).optional(), object: z.unknown().optional(),
      usage: z.object({ input_tokens: z.number().int().min(0).optional(), output_tokens: z.number().int().min(0).optional() }).optional(),
    }));
    if (b.text === undefined && b.object === undefined) throw new UserError('Send the answer as text or object.');
    const done = await finishCall(c.var.ctx, c.req.param('id'), b.runner_id, { value: b.object !== undefined ? b.object : b.text, input_tokens: b.usage?.input_tokens, output_tokens: b.usage?.output_tokens });
    return done ? c.json({ ok: true }) : c.json(gone, 409);
  });
  app.post('/runner/calls/:id/fail', async c => {
    const b = await parse(c, z.object({ runner_id: runnerId, error: z.string().max(2000) }));
    return (await failCall(c.var.ctx, c.req.param('id'), b.runner_id, b.error)) ? c.json({ ok: true }) : c.json(gone, 409);
  });
  app.post('/runner/calls/:id/release', async c => {
    const b = await parse(c, z.object({ runner_id: runnerId, limited_until: z.string().nullable().optional() }));
    return (await releaseCall(c.var.ctx, c.req.param('id'), b.runner_id, b.limited_until ?? null)) ? c.json({ ok: true }) : c.json(gone, 409);
  });

  /** An attachment for the runner, through a short-lived signed link. */
  app.get('/files/:id', async c => {
    const ctx = c.var.ctx;
    const id = c.req.param('id');
    if (!(await checkFileLink(ctx, id, c.req.query('exp'), c.req.query('sig')))) return c.json({ error: 'This link is not valid or has expired.' }, 403);
    const f = await fileRow(ctx, id);
    const obj = f ? await ctx.files.get(f.r2_key) : null;
    if (!f || !obj) return c.json({ error: 'That file does not exist.' }, 404);
    return new Response(obj.body, { headers: { 'content-type': f.content_type ?? 'application/octet-stream', 'cache-control': 'private, no-store' } });
  });

  /** MCP over streamable HTTP, answered as plain JSON. Only a claimed call's token gets in. */
  app.post('/mcp', async c => {
    const ctx = c.var.ctx;
    const call = await checkCallToken(ctx, c.req.header('authorization') ?? null);
    if (!call) return c.json({ error: 'A valid job token is required.' }, 401);
    let msg: unknown;
    try { msg = await c.req.json(); } catch { return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON.' } }, 400); }
    if (Array.isArray(msg)) {
      const replies = (await Promise.all(msg.map(m => handleMcp(ctx, call, m)))).filter(r => r != null);
      return replies.length ? c.json(replies) : c.body(null, 202);
    }
    const reply = await handleMcp(ctx, call, msg as Parameters<typeof handleMcp>[2]);
    return reply ? c.json(reply) : c.body(null, 202);
  });
  // No server-sent stream and no sessions: the transport says to answer 405.
  app.on(['GET', 'DELETE'], '/mcp', c => c.body(null, 405));

  return app;
}
