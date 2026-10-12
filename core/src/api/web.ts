// The web API, behind the login. The same routes serve live data under /api and
// the demo sandbox under /demo/api.

import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { checkAccess, createMachineToken, listMachineTokens, revokeMachineToken, type Identity } from '../auth';
import { bucketList, scanBucket } from '../buckets';
import type { MailInfo, Source } from '../contract';
import { kick, makeCtx, type Ctx } from '../ctx';
import { fileRow, getMemory, listRecords, putFile, readMemory, removeRecord, updateRecord } from '../data';
import { all, first, Tx } from '../db';
import { demoReset, demoSeen, demoStart } from '../demo';
import type { Env } from '../env';
import { putRestsWhenIdle } from '../engine';
import { getMail, threadMail, trayExists } from '../mail';
import { answerMail, sendFromMe } from '../mail-actions';
import { resolveProblemsIn, sendPush } from '../notify';
import { addModel, agentsUsing, editModel, getModel, listModels, retireModel, setAgentProviders, type ModelRow } from '../providers/models';
import { tryModel } from '../providers/call';
import { cancelScheduled, GLOBAL, GLOBAL_SETTINGS, putSetting, settingViews } from '../settings';
import { recomputeForSetting, streakSummary } from '../streaks';
import { ensureSynced, syncCarriers } from '../sync';
import { iso } from '../time';
import { baseCtx, inputCtx } from '../unitctx';
import { newId, parseJson, randomToken, sha256Hex, unitError, UserError } from '../util';
import { activityView, adminStatus, agentView, briefView, mailList, setupView, stateView, trayView } from '../views';

type Vars = { ctx: Ctx; identity: Identity };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const body = async (c: C): Promise<Record<string, unknown>> => {
  try { return (await c.req.json()) as Record<string, unknown>; } catch { return {}; }
};
const num = (v: string | undefined): number | undefined => (v == null || v === '' ? undefined : Number(v));

export const mailOut = (m: MailInfo & Record<string, unknown>) => ({
  ...m,
  created_at: iso(m.created_at), delivered_at: iso(m.delivered_at),
  picked_up_at: iso(m.picked_up_at as number | null), handled_at: iso(m.handled_at as number | null),
});

const modelOut = async (ctx: Ctx, m: ModelRow) => ({
  ...m, images: !!m.images, tools: !!m.tools, created_at: iso(m.created_at), updated_at: iso(m.updated_at), retired_at: iso(m.retired_at),
  used_by: await agentsUsing(ctx, m.provider, m.model),
});

function settingDefsOut(defs: { key: string }[]) {
  return defs.map(d => ({ ...d }));
}

export function apiRouter(source: Source): Hono<{ Bindings: Env; Variables: Vars }> {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>();

  app.onError((e, c) => {
    if (e instanceof UserError) return c.json({ error: e.message }, e.status as 400);
    console.error(e);
    return c.json({ error: 'Something went wrong on the server. Try again; if it keeps happening, check the problem list.' }, 500);
  });

  app.use('*', async (c, next) => {
    const id = await checkAccess(c.req.raw, c.env);
    if (!id) return c.json({ error: 'Sign in again through Cloudflare Access.', code: 'signin' }, 401);
    let waitUntil: (p: Promise<unknown>) => void;
    try { const ec = c.executionCtx; waitUntil = p => ec.waitUntil(p); } catch { waitUntil = p => { p.catch(console.error); }; }
    const ctx = makeCtx(c.env, source, { waitUntil });
    await ensureSynced(ctx);
    if (source === 'demo') waitUntil(demoSeen(ctx));
    c.set('ctx', ctx);
    c.set('identity', id);
    await next();
  });

  /* ---------- state and events ---------- */

  app.get('/config', c => c.json({
    source, identity: c.var.identity.email, dev: c.var.identity.dev,
    machine_url: c.env.MACHINE_URL || null, vapid_key: c.env.VAPID_PUBLIC_KEY || null,
  }));
  app.get('/state', async c => c.json(await stateView(c.var.ctx)));
  app.get('/events', async c => {
    const since = num(c.req.query('since')) ?? 0;
    const limit = Math.min(num(c.req.query('limit')) ?? 200, 1000);
    const rows = await all<{ id: number; at: number; type: string; source: string; unit_id: string | null; agent_id: string | null; subject_id: string | null; data: string }>(
      c.var.ctx, `SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ${limit}`, since);
    return c.json({
      events: rows.map(r => ({ id: r.id, at: iso(r.at), type: r.type, source: r.source, unit: r.unit_id, agent: r.agent_id, subject: r.subject_id, data: parseJson(r.data, {}) })),
      cursor: rows.length ? rows[rows.length - 1].id : since,
    });
  });
  app.get('/activity', async c => c.json(await activityView(c.var.ctx, {
    since: num(c.req.query('before')), agent: c.req.query('agent'), unit: c.req.query('unit'), limit: num(c.req.query('limit')),
  })));

  /* ---------- agents ---------- */

  app.get('/agents/:id', async c => {
    const v = await agentView(c.var.ctx, c.req.param('id'));
    return v ? c.json(v) : c.json({ error: 'There is no such agent.' }, 404);
  });
  // "Rests when idle": off keeps the agent at its desk between jobs (the chief's default).
  app.put('/agents/:id/rest', async c => {
    const ctx = c.var.ctx;
    const id = c.req.param('id');
    await putRestsWhenIdle(ctx, id, (await body(c)).rests_when_idle);
    await kick(ctx, { t: 'wake', agent: id });
    return c.json(await agentView(ctx, id));
  });
  app.put('/agents/:id/providers', async c => {
    const ctx = c.var.ctx;
    await setAgentProviders(ctx, c.req.param('id'), (await body(c)).providers);
    await kick(ctx, { t: 'reeval' });
    return c.json(await agentView(ctx, c.req.param('id')));
  });

  /* ---------- mail ---------- */

  app.get('/trays/:id', async c => {
    const ctx = c.var.ctx;
    const tray = c.req.param('id');
    if (!trayExists(ctx, tray)) return c.json({ error: 'That tray does not exist.' }, 404);
    const t = await trayView(ctx, tray);
    const load = async (ids: string[]) => Promise.all(ids.map(async id => mailOut((await getMail(ctx, id))! as MailInfo & Record<string, unknown>)));
    return c.json({ id: tray, incoming: await load(t.incoming), outgoing: await load(t.outgoing) });
  });
  app.get('/mail', async c => {
    const ctx = c.var.ctx;
    const ids = await mailList(ctx, {
      tray: c.req.query('tray'), status: c.req.query('status'), pile: c.req.query('pile'), thread: c.req.query('thread'),
      limit: num(c.req.query('limit')), before: num(c.req.query('before')),
    });
    const rows = await Promise.all(ids.map(async r => mailOut((await getMail(ctx, r.id))! as MailInfo & Record<string, unknown>)));
    return c.json({ mail: rows });
  });
  app.get('/mail/:id', async c => {
    const m = await getMail(c.var.ctx, c.req.param('id'));
    return m ? c.json(mailOut(m as MailInfo & Record<string, unknown>)) : c.json({ error: 'That mail does not exist.' }, 404);
  });
  app.get('/threads/:id', async c => c.json({ mail: (await threadMail(c.var.ctx, c.req.param('id'))).map(m => mailOut(m as MailInfo & Record<string, unknown>)) }));
  app.post('/mail', async c => {
    const b = await body(c);
    const id = await sendFromMe(c.var.ctx, {
      to: String(b.to ?? ''), subject: String(b.subject ?? ''), body: String(b.body ?? ''),
      kind: b.kind === 'request' ? 'request' : 'message', urgency: (['low', 'normal', 'urgent'] as const).find(u => u === b.urgency),
      files: Array.isArray(b.files) ? b.files.map(String) : [], reply_to: b.reply_to ? String(b.reply_to) : undefined,
    });
    return c.json(mailOut((await getMail(c.var.ctx, id))! as MailInfo & Record<string, unknown>), 201);
  });
  app.post('/mail/:id/actions', async c => {
    const b = await body(c);
    const m = await answerMail(c.var.ctx, c.req.param('id'), { action: b.action ? String(b.action) : undefined, input: b.input, dismiss: b.dismiss === true });
    return c.json(mailOut(m as MailInfo & Record<string, unknown>));
  });

  /* ---------- files ---------- */

  app.post('/files', async c => {
    const bytes = await c.req.arrayBuffer();
    const name = c.req.header('x-filename') ? decodeURIComponent(c.req.header('x-filename')!) : null;
    return c.json(await putFile(c.var.ctx, bytes, { name, contentType: c.req.header('content-type') ?? null, source: 'upload' }), 201);
  });
  app.get('/files/:id', async c => {
    const ctx = c.var.ctx;
    const f = await fileRow(ctx, c.req.param('id'));
    const obj = f ? await ctx.files.get(f.r2_key) : null;
    if (!f || !obj) return c.json({ error: 'That file does not exist.' }, 404);
    return new Response(obj.body, { headers: { 'content-type': f.content_type ?? 'application/octet-stream', 'cache-control': 'private, max-age=3600', 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name ?? f.id)}` } });
  });

  /* ---------- upload buckets ---------- */

  app.get('/buckets', c => c.json({ buckets: c.var.ctx.source === 'live' ? bucketList(c.var.ctx) : [] }));
  /** Lists a bucket and reads anything not read yet: for local dev (no R2 events there) and after a lost event. */
  app.post('/buckets/:input/scan', async c => c.json(await scanBucket(c.var.ctx, c.req.param('input'))));

  /* ---------- units, forms, records, boards ---------- */

  app.get('/units', async c => {
    const ctx = c.var.ctx;
    return c.json({
      units: ctx.reg.units.map(u => ({
        id: u.id, name: u.name, color: u.color, description: u.description, parent: u.parent, folder: u.folder, is_hq: u.isHq,
        has_tray: u.agents.length > 0, agents: u.agents.map(a => ({ id: a.id, name: a.name, kind: a.kind, needs: a.needs, file: a.file })),
        mail_kinds: u.mail_kinds, shares: u.shares, schedule: u.schedule,
        forms: ctx.reg.forms(u.id).map(f => ({ id: f.id, title: f.title })),
        settings: settingDefsOut(ctx.reg.settings(u.id)),
        streaks: ctx.reg.streaks(u.id).map(s => ({ id: s.id, name: s.name, period: s.period })),
        badges: ctx.reg.badges(u.id), has_board: !!ctx.reg.board(u.id),
      })),
    });
  });
  app.get('/units/:id/board', async c => {
    const ctx = c.var.ctx;
    const u = ctx.reg.unit(c.req.param('id'));
    if (!u) return c.json({ error: 'There is no such unit.' }, 404);
    const board = ctx.reg.board(u.id);
    if (!board) return c.json({ widgets: [{ kind: 'note', title: u.name, text: 'This unit has no board yet.' }] });
    const b = await board(baseCtx(ctx, u.id));
    return c.json(Array.isArray(b) ? { widgets: b } : b);
  });
  app.get('/forms', async c => {
    const ctx = c.var.ctx;
    return c.json({ forms: ctx.reg.units.flatMap(u => ctx.reg.forms(u.id).map(f => ({ unit: u.id, unit_name: u.name, id: f.id, title: f.title, schema: z.toJSONSchema(f.schema) }))) });
  });
  app.post('/forms/:unit/:form', async c => {
    const ctx = c.var.ctx;
    const unit = c.req.param('unit');
    const f = ctx.reg.forms(unit).find(x => x.id === c.req.param('form'));
    if (!f) return c.json({ error: 'There is no such form.' }, 404);
    const parsed = f.schema.safeParse(await body(c));
    if (!parsed.success) throw new UserError(parsed.error.issues.map(i => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '));
    const id = await f.save(inputCtx(ctx, unit, `form:${newId()}`), parsed.data as Record<string, unknown>).catch(unitError);
    return c.json({ record: id }, 201);
  });
  app.get('/records', async c => {
    const rows = await listRecords(c.var.ctx, c.req.query('unit') ?? null, {
      type: c.req.query('type'), from: c.req.query('from'), to: c.req.query('to'), limit: num(c.req.query('limit')),
    }, num(c.req.query('before')));
    return c.json({ records: rows.map(r => ({ ...r, occurred_at: iso(r.occurred_at), created_at: iso(r.created_at), updated_at: iso(r.updated_at) })) });
  });
  app.patch('/records/:id', async c => {
    const b = await body(c);
    if (!b.data || typeof b.data !== 'object') throw new UserError('Send the new data as {"data": {...}}.');
    const r = await updateRecord(c.var.ctx, c.req.param('id'), b.data as Record<string, unknown>);
    return c.json({ ...r, occurred_at: iso(r.occurred_at) });
  });
  app.delete('/records/:id', async c => { await removeRecord(c.var.ctx, c.req.param('id')); return c.json({ ok: true }); });

  /* ---------- settings ---------- */

  app.get('/settings', async c => c.json({ defs: GLOBAL_SETTINGS, values: await settingViews(c.var.ctx, GLOBAL, GLOBAL_SETTINGS) }));
  app.put('/settings', async c => {
    const ctx = c.var.ctx;
    const b = await body(c);
    const key = String(b.key ?? '');
    await putSetting(ctx, { scope: GLOBAL, key, value: b.value, effective_from: b.effective_from ? String(b.effective_from) : undefined });
    if (key === 'carriers.count') { await syncCarriers(ctx); await kick(ctx, { t: 'dispatch' }); }
    await kick(ctx, { t: 'reeval' });
    return c.json({ values: await settingViews(ctx, GLOBAL, GLOBAL_SETTINGS) });
  });
  app.get('/units/:id/settings', async c => {
    const ctx = c.var.ctx;
    const u = ctx.reg.unit(c.req.param('id'));
    if (!u) return c.json({ error: 'There is no such unit.' }, 404);
    const defs = ctx.reg.settings(u.id);
    return c.json({ defs: settingDefsOut(defs), values: await settingViews(ctx, u.id, defs) });
  });
  app.put('/units/:id/settings', async c => {
    const ctx = c.var.ctx;
    const u = ctx.reg.unit(c.req.param('id'));
    if (!u) return c.json({ error: 'There is no such unit.' }, 404);
    const b = await body(c);
    await putSetting(ctx, { scope: u.id, key: String(b.key ?? ''), value: b.value, effective_from: b.effective_from ? String(b.effective_from) : undefined, period: b.period ? String(b.period) : null });
    await recomputeForSetting(ctx, u.id, String(b.key));
    await kick(ctx, { t: 'reeval' });
    const defs = ctx.reg.settings(u.id);
    return c.json({ values: await settingViews(ctx, u.id, defs) });
  });
  app.delete('/settings/entries/:id', async c => { await cancelScheduled(c.var.ctx, Number(c.req.param('id'))); return c.json({ ok: true }); });
  app.get('/setup', async c => c.json(await setupView(c.var.ctx)));
  app.get('/changes', async c => {
    const before = num(c.req.query('before')) ?? Number.MAX_SAFE_INTEGER;
    const rows = await all<{ id: number; at: number; type: string; unit_id: string | null; data: string }>(c.var.ctx,
      `SELECT id, at, type, unit_id, data FROM events WHERE id < ? AND (type = 'setting.changed' OR type LIKE 'model.%' OR type LIKE 'token.%') ORDER BY id DESC LIMIT 100`, before);
    return c.json({ changes: rows.map(r => ({ id: r.id, at: iso(r.at), type: r.type, unit: r.unit_id, data: parseJson(r.data, {}) })) });
  });

  /* ---------- models ---------- */

  app.get('/models', async c => {
    const ctx = c.var.ctx;
    const rows = await listModels(ctx, c.req.query('retired') !== '0');
    return c.json({ models: await Promise.all(rows.map(m => modelOut(ctx, m))) });
  });
  app.post('/models', async c => c.json(await modelOut(c.var.ctx, await addModel(c.var.ctx, await body(c))), 201));
  app.patch('/models/:id', async c => {
    const ctx = c.var.ctx;
    const m = await editModel(ctx, c.req.param('id'), await body(c));
    await kick(ctx, { t: 'reeval' });
    return c.json(await modelOut(ctx, m));
  });
  app.post('/models/:id/retire', async c => { await retireModel(c.var.ctx, c.req.param('id'), true); return c.json({ ok: true }); });
  app.post('/models/:id/restore', async c => { await retireModel(c.var.ctx, c.req.param('id'), false); await kick(c.var.ctx, { t: 'reeval' }); return c.json({ ok: true }); });
  app.post('/models/:id/try', async c => {
    const ctx = c.var.ctx;
    const [provider, ...rest] = c.req.param('id').split(':');
    const m = await getModel(ctx, provider, rest.join(':'));
    if (!m) return c.json({ error: 'That model is not listed.' }, 404);
    return c.json(await tryModel(ctx, m));
  });
  app.get('/usage', async c => {
    const by = c.req.query('by') === 'model' ? 'model' : 'day';
    const from = c.req.query('from') ?? '0000-00-00';
    const to = c.req.query('to') ?? '9999-99-99';
    const key = by === 'model' ? "provider || ':' || model" : 'day';
    const rows = await all(c.var.ctx, `SELECT ${key} AS key, COUNT(*) AS calls, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
      SUM(cost_usd) AS cost_usd FROM usage WHERE day >= ? AND day <= ? GROUP BY ${key} ORDER BY key`, from, to);
    return c.json({ rows });
  });

  /* ---------- brief, streaks, memory ---------- */

  app.get('/brief/today', async c => c.json(await briefView(c.var.ctx)));
  app.get('/brief/:day', async c => c.json(await briefView(c.var.ctx, c.req.param('day'))));
  app.get('/streaks', async c => c.json(await streakSummary(c.var.ctx)));
  app.get('/memory', async c => {
    const rows = await readMemory(c.var.ctx, {
      q: c.req.query('q'), unit: c.req.query('unit'), kind: c.req.query('kind'), period: c.req.query('period'),
      limit: num(c.req.query('limit')), before: num(c.req.query('before')),
    });
    return c.json({ memory: rows.map(m => ({ ...m, created_at: iso(m.created_at) })) });
  });
  app.get('/memory/:id', async c => {
    const m = await getMemory(c.var.ctx, c.req.param('id'));
    return m ? c.json({ ...m, created_at: iso(m.created_at) }) : c.json({ error: 'Not found.' }, 404);
  });

  /* ---------- problems and notices ---------- */

  app.get('/problems', async c => {
    const open = c.req.query('all') !== '1';
    const rows = await all<Record<string, unknown> & { created_at: number; resolved_at: number | null }>(c.var.ctx,
      `SELECT * FROM problems ${open ? 'WHERE resolved_at IS NULL' : ''} ORDER BY created_at DESC LIMIT 200`);
    return c.json({ problems: rows.map(p => ({ ...p, created_at: iso(p.created_at), resolved_at: iso(p.resolved_at) })) });
  });
  app.post('/problems/:id/resolve', async c => {
    const ctx = c.var.ctx;
    const p = await first<{ id: string; kind: string }>(ctx, 'SELECT id, kind FROM problems WHERE id = ? AND resolved_at IS NULL', c.req.param('id'));
    if (!p) return c.json({ error: 'That problem is already resolved.' }, 404);
    await new Tx(ctx).run('UPDATE problems SET resolved_at = ? WHERE id = ?', ctx.now(), p.id).event('problem.resolved', { id: p.id, kind: p.kind }).commit();
    return c.json({ ok: true });
  });
  app.post('/problems/:id/retry', async c => {
    const ctx = c.var.ctx;
    const p = await first<{ id: string; kind: string; ref_id: string | null }>(ctx, 'SELECT * FROM problems WHERE id = ? AND resolved_at IS NULL', c.req.param('id'));
    if (!p || p.kind !== 'job_failed' || !p.ref_id) throw new UserError('Only a failed job can be retried.');
    const job = await first<{ id: string; agent_id: string; unit_id: string; status: string }>(ctx, 'SELECT id, agent_id, unit_id, status FROM jobs WHERE id = ?', p.ref_id);
    if (!job || job.status !== 'failed') throw new UserError('That job is no longer failed.');
    const tx = new Tx(ctx)
      .run("UPDATE jobs SET status = 'ready', outcome = NULL, error = NULL, provider_state = NULL, attempts = 0, ready_at = ?, finished_at = NULL WHERE id = ?", ctx.now(), job.id)
      .event('job.ready', { job: job.id, retry: true }, { unit: job.unit_id, agent: job.agent_id, subject: job.id });
    resolveProblemsIn(tx, 'job_failed', job.id);
    tx.event('problem.resolved', { id: p.id, kind: p.kind, retried: true });
    await tx.commit();
    await kick(ctx, { t: 'wake', agent: job.agent_id });
    return c.json({ ok: true });
  });
  app.get('/notices', async c => c.json({ notices: (await all<{ created_at: number }>(c.var.ctx, 'SELECT * FROM notices WHERE cleared_at IS NULL ORDER BY created_at DESC')).map(n => ({ ...n, created_at: iso(n.created_at) })) }));

  /* ---------- push ---------- */

  app.get('/push/key', c => c.json({ key: c.env.VAPID_PUBLIC_KEY || null }));
  app.post('/push/subscriptions', async c => {
    const ctx = c.var.ctx;
    const b = await body(c);
    const s = z.object({ endpoint: z.string().url().startsWith('https://'), keys: z.object({ p256dh: z.string().min(10), auth: z.string().min(4) }) }).safeParse(b.subscription);
    if (!s.success) throw new UserError('That push subscription is not valid.');
    const deviceToken = randomToken('lo_device_');
    const id = newId();
    const name = String(b.name ?? 'This device').slice(0, 80);
    await new Tx(ctx)
      .run(`INSERT INTO push_subscriptions (id, name, endpoint, p256dh, auth, device_token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, device_token_hash = excluded.device_token_hash, name = excluded.name`,
        id, name, s.data.endpoint, s.data.keys.p256dh, s.data.keys.auth, await sha256Hex(deviceToken), ctx.now())
      .event('push.device_added', { name })
      .commit();
    return c.json({ device_token: deviceToken }, 201);
  });
  app.get('/push/devices', async c => c.json({ devices: (await all<{ id: string; name: string; created_at: number; last_ok_at: number | null; failures: number; endpoint: string }>(c.var.ctx,
    'SELECT id, name, created_at, last_ok_at, failures, endpoint FROM push_subscriptions ORDER BY created_at')).map(d => ({
    id: d.id, name: d.name, created_at: iso(d.created_at), last_ok_at: iso(d.last_ok_at), failures: d.failures, service: new URL(d.endpoint).host,
  })) }));
  app.delete('/push/devices/:id', async c => {
    await new Tx(c.var.ctx).run('DELETE FROM push_subscriptions WHERE id = ?', c.req.param('id')).event('push.device_removed', { id: c.req.param('id') }).commit();
    return c.json({ ok: true });
  });
  app.post('/push/test', async c => {
    if (source === 'demo') return c.json({ error: 'Demo mode never pushes.' }, 400);
    const n = await sendPush(c.var.ctx, 'test', { title: 'Life Office', body: 'Test push: notifications work.', tag: 'test', url: '/' });
    return c.json({ delivered: n });
  });
  app.get('/push/log', async c => c.json({ pushes: (await all<{ at: number }>(c.var.ctx, 'SELECT * FROM push_log ORDER BY id DESC LIMIT 30')).map(p => ({ ...p, at: iso(p.at) })) }));

  /* ---------- admin ---------- */

  app.get('/admin/status', async c => c.json(await adminStatus(c.var.ctx, c.var.identity.email)));
  app.get('/admin/tokens', async c => c.json({ tokens: (await listMachineTokens(c.var.ctx)).map(t => ({ ...t, created_at: iso(t.created_at), last_used_at: iso(t.last_used_at) })) }));
  app.post('/admin/tokens', async c => {
    if (source === 'demo') return c.json({ error: 'Machine tokens are made in live mode only.' }, 400);
    const b = await body(c);
    const { token, record } = await createMachineToken(c.var.ctx, String(b.name ?? ''), String(b.kind ?? ''));
    return c.json({ token, record: { ...record, created_at: iso(record.created_at) } }, 201);
  });
  app.delete('/admin/tokens/:id', async c => { await revokeMachineToken(c.var.ctx, c.req.param('id')); return c.json({ ok: true }); });

  /** Backup: every table as newline-delimited JSON. */
  app.get('/export', async c => {
    const ctx = c.var.ctx;
    const tables = (await all<{ name: string }>(ctx, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name")).map(t => t.name);
    const lines: string[] = [JSON.stringify({ type: 'header', app: 'life-office', source, at: iso(ctx.now()), tables })];
    for (const t of tables) for (const row of await all(ctx, `SELECT * FROM "${t}"`)) lines.push(JSON.stringify({ table: t, row }));
    return new Response(lines.join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson', 'content-disposition': `attachment; filename="life-office-${source}-${iso(ctx.now())!.slice(0, 10)}.ndjson"` } });
  });

  /* ---------- demo ---------- */

  if (source === 'demo') {
    app.post('/scenario/start', async c => { await demoStart(c.var.ctx); return c.json({ ok: true }); });
    app.post('/scenario/reset', async c => { await demoReset(c.var.ctx); return c.json({ ok: true }); });
  }

  return app;
}
