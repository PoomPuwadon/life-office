// The local runner and the MCP endpoint. The runner is played by calling the
// same functions its machine endpoints call, on the harness clock.

import { afterEach, describe, expect, it } from 'vitest';
import { machineRouter } from '../src/api/machine';
import { createMachineToken } from '../src/auth';
import { putFile } from '../src/data';
import { all, first } from '../src/db';
import { createJob } from '../src/jobs/create';
import { checkFileLink, claimCall, failCall, fileLink, finishCall, heartbeat, releaseCall } from '../src/local';
import { createMail } from '../src/mail';
import { fakeHooks } from '../src/providers/call';
import { setAgentProviders } from '../src/providers/models';
import { putSetting, GLOBAL } from '../src/settings';
import { Harness, testEnv } from './harness';

afterEach(() => { fakeHooks.outcome = () => 'ok'; });

const BASE = 'https://machine.test';
type JobRow = { id: string; status: string; wait_reason: string | null; provider: string | null; result: string | null; deadline_at: number | null };
const jobRow = (h: Harness, id: string) => first<JobRow>(h.ctx, 'SELECT * FROM jobs WHERE id = ?', id);
const steps = async (h: Harness, id: string) => (await all<{ label: string }>(h.ctx, 'SELECT label FROM job_steps WHERE job_id = ? ORDER BY id', id)).map(s => s.label);
const reeval = (h: Harness) => h.ctx.queues.engine.send({ t: 'reeval', source: 'live' });

/** My PC first, then the API; the runner is on unless told otherwise. */
async function setup(h: Harness, opts: { online?: boolean } = {}): Promise<void> {
  await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
  await putSetting(h.ctx, { scope: GLOBAL, key: 'local.enabled', value: true });
  await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'claude-local', model: 'haiku' }, { provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
  if (opts.online !== false) await heartbeat(h.ctx, { runner_id: 'pc', version: 'test' });
}

const laterJob = (h: Harness, key = 'one') => createJob(h.ctx, { unit: 'sample', type: 'later', key });

describe('the local runner', () => {
  it('runs a job that can wait on my PC, and the agent works at its desk meanwhile', async () => {
    const h = await new Harness().init();
    await setup(h);
    const id = await laterJob(h);
    await h.run(2 * 60_000);
    let j = (await jobRow(h, id))!;
    expect(j.status).toBe('running');
    expect(j.wait_reason).toBe('runner');
    const agent = await first<{ state: string; current_job_id: string }>(h.ctx, "SELECT state, current_job_id FROM agents WHERE id = 'sample.helper'");
    expect(agent).toMatchObject({ state: 'working', current_job_id: id });

    const call = (await claimCall(h.ctx, 'pc', BASE))!;
    expect(call).toMatchObject({ job: id, model: 'haiku', prompt: 'later', tools: ['add_record', 'query_records'], json_schema: null });
    expect(call.mcp.url).toBe(`${BASE}/mcp`);
    expect(await claimCall(h.ctx, 'pc2', BASE)).toBeNull(); // never handed out twice

    expect(await finishCall(h.ctx, call.id, 'pc', { value: 'done on my PC', input_tokens: 50, output_tokens: 7 })).toBe(true);
    expect(await finishCall(h.ctx, call.id, 'pc', { value: 'again' })).toBe(false);
    await h.run(2 * 60_000);
    j = (await jobRow(h, id))!;
    expect(j.status).toBe('done');
    expect(j.provider).toBe('claude-local');
    expect(JSON.parse(j.result!)).toBe('done on my PC');
    const usage = await all<{ provider: string; cost_usd: number; input_tokens: number }>(h.ctx, 'SELECT provider, cost_usd, input_tokens FROM usage');
    expect(usage).toEqual([{ provider: 'claude-local', cost_usd: 0, input_tokens: 50 }]);
    expect(await steps(h, id)).toEqual(expect.arrayContaining(['Sent to your PC (Haiku, in Claude Code)', 'Your PC started on it', 'Your PC answered']));
    expect((await h.events('local_call.finished')).length).toBe(1);
  });

  it('holds the same job while the PC is off, then falls back to the API at its deadline', async () => {
    const h = await new Harness().init();
    await setup(h, { online: false });
    const id = await laterJob(h);
    await h.run(2 * 60_000);
    let j = (await jobRow(h, id))!;
    expect(j.status).toBe('deferred');
    expect(j.wait_reason).toBe('provider_offline');
    expect((await h.events('agent.called')).length).toBe(0);

    h.advance(j.deadline_at! - h.t + 1000);
    await reeval(h);
    await h.run(5 * 60_000);
    j = (await jobRow(h, id))!;
    expect(j.status).toBe('done');
    expect(j.provider).toBe('anthropic-api');
    expect((await all(h.ctx, 'SELECT id FROM local_calls')).length).toBe(0);
  });

  it('starts the waiting job as soon as the PC comes online', async () => {
    const h = await new Harness().init();
    await setup(h, { online: false });
    const id = await laterJob(h);
    await h.run(60_000);
    expect((await jobRow(h, id))!.status).toBe('deferred');
    await heartbeat(h.ctx, { runner_id: 'pc', version: 'test' });
    await h.run(2 * 60_000);
    expect((await jobRow(h, id))!.wait_reason).toBe('runner');
    expect((await h.events('provider.online')).length).toBe(1);
  });

  it('moves a job the PC does not finish in time to the next provider', async () => {
    const h = await new Harness().init();
    await setup(h);
    const id = await laterJob(h);
    await h.run(60_000);
    const call = (await claimCall(h.ctx, 'pc', BASE))!;
    h.advance(11 * 60_000); // past runner.time_limit_minutes (10)
    await h.ctx.queues.work.send({ job: id, source: 'live' }); // what the once-a-minute sweep does
    await h.run(5 * 60_000);
    const j = (await jobRow(h, id))!;
    expect(j.status).toBe('done');
    expect(j.provider).toBe('anthropic-api');
    expect((await first<{ status: string }>(h.ctx, 'SELECT status FROM local_calls WHERE id = ?', call.id))!.status).toBe('expired');
    expect(await steps(h, id)).toContain('Haiku, in Claude Code: Your PC did not finish in time.');
    expect(await finishCall(h.ctx, call.id, 'pc', { value: 'too late' })).toBe(false);
  });

  it('falls through to the API when the PC reports a failure', async () => {
    const h = await new Harness().init();
    await setup(h);
    const id = await laterJob(h);
    await h.run(60_000);
    const call = (await claimCall(h.ctx, 'pc', BASE))!;
    expect(await failCall(h.ctx, call.id, 'pc', 'Claude Code exited with code 1')).toBe(true);
    await h.run(5 * 60_000);
    expect((await jobRow(h, id))!).toMatchObject({ status: 'done', provider: 'anthropic-api' });
  });

  it('at the limit: mail I am waiting on goes to the API now; a job that can wait waits for the PC', async () => {
    const h = await new Harness().init();
    await setup(h);
    const mail = await createMail(h.ctx, { fromTray: 'hq:chief', toTray: 'unit:sample', kind: 'request', subject: 'Now please', body: 'Answer.' });
    await h.run(2 * 60_000);
    const now = (await first<{ id: string }>(h.ctx, 'SELECT id FROM jobs WHERE origin_mail_id = ?', mail))!.id;
    const c1 = (await claimCall(h.ctx, 'pc', BASE))!;
    expect(c1.job).toBe(now);
    const resets = new Date(h.t + 2 * 3600_000).toISOString();
    expect(await releaseCall(h.ctx, c1.id, 'pc', resets)).toBe(true);
    await h.run(5 * 60_000);
    expect((await jobRow(h, now))!).toMatchObject({ status: 'done', provider: 'anthropic-api' });

    const later = await laterJob(h, 'two');
    await h.run(2 * 60_000);
    expect((await jobRow(h, later))!).toMatchObject({ status: 'deferred', wait_reason: 'provider_offline' });

    // The limit resets: the job goes back to the PC.
    h.advance(2 * 3600_000 + 1000);
    await heartbeat(h.ctx, { runner_id: 'pc', version: 'test' });
    await h.run(2 * 60_000);
    const c2 = (await claimCall(h.ctx, 'pc', BASE))!;
    expect(c2.job).toBe(later);
    await finishCall(h.ctx, c2.id, 'pc', { value: 'after the reset' });
    await h.run(2 * 60_000);
    expect((await jobRow(h, later))!).toMatchObject({ status: 'done', provider: 'claude-local' });
  });

  it('hands out nothing while "Use your PC first" is off, and jobs use the API', async () => {
    const h = await new Harness().init();
    await setup(h);
    await putSetting(h.ctx, { scope: GLOBAL, key: 'local.enabled', value: false });
    const id = await laterJob(h);
    await h.run(5 * 60_000);
    expect(await claimCall(h.ctx, 'pc', BASE)).toBeNull();
    expect((await jobRow(h, id))!).toMatchObject({ status: 'done', provider: 'anthropic-api' });
  });

  it('signs attachment links that expire and cannot be changed', async () => {
    const h = await new Harness().init();
    const f = await putFile(h.ctx, new TextEncoder().encode('slip').buffer as ArrayBuffer, { name: 'slip.png', contentType: 'image/png' });
    const url = new URL(await fileLink(h.ctx, BASE, f.id));
    const exp = url.searchParams.get('exp')!, sig = url.searchParams.get('sig')!;
    expect(await checkFileLink(h.ctx, f.id, exp, sig)).toBe(true);
    expect(await checkFileLink(h.ctx, 'other', exp, sig)).toBe(false);
    expect(await checkFileLink(h.ctx, f.id, String(Number(exp) + 1), sig)).toBe(false);
    h.advance(11 * 60_000);
    expect(await checkFileLink(h.ctx, f.id, exp, sig)).toBe(false);
  });
});

describe('machine endpoints for the runner', () => {
  const machine = (path: string, init: RequestInit & { json?: unknown } = {}) => machineRouter().fetch(new Request(`${BASE}${path}`, {
    ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }, body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  }), testEnv);

  it('needs a runner token, and serves only a claimed call’s tools over MCP', async () => {
    // Real time here: the machine router makes its own context with the real clock.
    const h = await new Harness('live', Date.now()).init();
    await setup(h);
    expect((await machine('/runner/heartbeat', { method: 'POST', json: { runner_id: 'pc' } })).status).toBe(401);
    const bridge = (await createMachineToken(h.ctx, 'Phone', 'bridge')).token;
    expect((await machine('/runner/heartbeat', { method: 'POST', headers: { authorization: `Bearer ${bridge}` }, json: { runner_id: 'pc' } })).status).toBe(401);
    const token = (await createMachineToken(h.ctx, 'PC', 'runner')).token;
    const auth = { authorization: `Bearer ${token}` };
    const hb = await machine('/runner/heartbeat', { method: 'POST', headers: auth, json: { runner_id: 'pc', version: '1', limits: { five_hour: 0.1, seven_day: 0.8 } } });
    expect(await hb.json()).toEqual({ local_enabled: true, links_ready: true });
    expect((await machine('/runner/claim', { method: 'POST', headers: auth, json: { runner_id: 'pc' } })).status).toBe(204);

    const id = await laterJob(h);
    await h.run(60_000);
    const claimed = await machine('/runner/claim', { method: 'POST', headers: auth, json: { runner_id: 'pc' } });
    const { call } = await claimed.json() as { call: { id: string; mcp: { token: string } } };
    const mcp = (body: unknown, tok = call.mcp.token) => machine('/mcp', { method: 'POST', headers: { authorization: `Bearer ${tok}`, accept: 'application/json, text/event-stream' }, json: body });

    expect((await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, token)).status).toBe(401);
    expect((await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, call.mcp.token.slice(0, -2) + 'xx')).status).toBe(401);
    const init = await (await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })).json() as any;
    expect(init.result.protocolVersion).toBe('2025-11-25');
    expect((await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const list = await (await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json() as any;
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(['add_record', 'query_records']);
    const add = await (await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'add_record', arguments: { type: 'session', data: { minutes: 30 } } } })).json() as any;
    expect(add.result.isError).toBeUndefined();
    expect((await all(h.ctx, "SELECT id FROM records WHERE unit_id = 'sample' AND type = 'session'")).length).toBe(1);
    const nope = await (await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'send_mail', arguments: {} } })).json() as any;
    expect(nope.error.code).toBe(-32602);
    expect((await machine('/mcp', { method: 'GET' })).status).toBe(405);

    const steps = await machine(`/runner/calls/${call.id}/steps`, { method: 'POST', headers: auth, json: { runner_id: 'pc', steps: [{ tool: 'add_record', label: 'Used add_record' }] } });
    expect(steps.status).toBe(200);
    const fin = await machine(`/runner/calls/${call.id}/finish`, { method: 'POST', headers: auth, json: { runner_id: 'pc', text: 'Logged it.', usage: { input_tokens: 10, output_tokens: 3 } } });
    expect(fin.status).toBe(200);
    expect((await machine(`/runner/calls/${call.id}/finish`, { method: 'POST', headers: auth, json: { runner_id: 'pc', text: 'again' } })).status).toBe(409);
    // A finished call's token no longer opens the tools.
    expect((await mcp({ jsonrpc: '2.0', id: 5, method: 'tools/list' })).status).toBe(401);
    expect((await first<{ limits: string }>(h.ctx, "SELECT limits FROM runners WHERE id = 'pc'"))!.limits).toContain('0.8');
    expect(id).toBeTruthy();
  });
});
