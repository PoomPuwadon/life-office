import { SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { machineRouter } from '../src/api/machine';
import { getRegistry } from '../src/ctx';
import { resetDb, testEnv } from './harness';

const api = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const res = await SELF.fetch(`https://life.test${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });
  const text = await res.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body };
};
const machine = (path: string, init: RequestInit = {}) => machineRouter().fetch(new Request(`https://machine.test${path}`, init), testEnv);

beforeAll(async () => {
  await resetDb(testEnv.DB);
  await resetDb(testEnv.DEMO_DB!);
});

describe('web API', () => {
  it('sets whether an agent rests when idle (the chief does not, by default)', async () => {
    expect((await api('/api/agents/hq.chief')).body.agent.rests_when_idle).toBe(false);
    const on = await api('/api/agents/hq.chief/rest', { method: 'PUT', json: { rests_when_idle: true } });
    expect(on.status).toBe(200);
    expect(on.body.agent.rests_when_idle).toBe(true);
    expect((await api('/api/agents/hq.chief/rest', { method: 'PUT', json: { rests_when_idle: 'yes' } })).status).toBe(400);
    expect((await api('/api/agents/nobody/rest', { method: 'PUT', json: { rests_when_idle: true } })).status).toBe(404);
    await api('/api/agents/hq.chief/rest', { method: 'PUT', json: { rests_when_idle: false } });
  });

  it('serves the whole state, with every unit folder present', async () => {
    const { status, body } = await api('/api/state');
    expect(status).toBe(200);
    expect(body.source).toBe('live');
    // Every folder (whatever departments exist) plus the test fixture.
    expect(body.units.map((u: { id: string }) => u.id).sort()).toEqual(getRegistry().units.map(u => u.id).sort());
    expect(body.units.map((u: { id: string }) => u.id)).toEqual(expect.arrayContaining(['hq', 'sample']));
    expect(body.places.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining(['hq', 'lounge', 'gym', 'archive', 'unit:sample']));
    expect(body.carriers.length).toBe(2);
    expect(body.agents.every((a: { state: string }) => a.state === 'resting')).toBe(true);
    expect(body.trays.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining(['hq:me', 'hq:chief', 'unit:sample']));
    expect(body.spend).toMatchObject({ cap_usd: null, capped: true });
  });

  it('serves each unit’s board as widgets', async () => {
    const board = await api('/api/units/sample/board');
    expect(board.body.widgets[0]).toMatchObject({ kind: 'number', title: 'Sessions' });
    expect((await api('/api/units/education/board')).body.widgets[0].kind).toBe('note');
  });

  it('takes my mail into my outgoing pile and refuses unknown trays', async () => {
    const ok = await api('/api/mail', { method: 'POST', json: { to: 'unit:education', subject: 'Hello', body: 'Test' } });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ from_tray: 'hq:me', to_tray: 'unit:education', status: 'waiting' });
    expect((await api('/api/mail', { method: 'POST', json: { to: 'unit:nowhere', subject: 'x' } })).status).toBe(404);
    expect((await api('/api/mail', { method: 'POST', json: { to: 'office', subject: '' } })).status).toBe(400);
  });

  it('keeps settings effective-dated: schedule, cancel, per-month values', async () => {
    expect((await api('/api/units/sample/settings', { method: 'PUT', json: { key: 'target', value: 3 } })).status).toBe(200);
    const later = await api('/api/units/sample/settings', { method: 'PUT', json: { key: 'target', value: 5, effective_from: '2099-01-05' } });
    expect(later.body.values.target.current.value).toBe(3);
    expect(later.body.values.target.scheduled[0]).toMatchObject({ value: 5, effective_from: '2099-01-05' });
    expect((await api(`/api/settings/entries/${later.body.values.target.scheduled[0].id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await api('/api/units/sample/settings', { method: 'PUT', json: { key: 'target', value: 'lots' } })).status).toBe(400);
    expect((await api('/api/units/sample/settings', { method: 'PUT', json: { key: 'budget', value: 100 } })).status).toBe(400);
    const month = await api('/api/units/sample/settings', { method: 'PUT', json: { key: 'budget', value: 100, period: '2026-10' } });
    expect(month.body.values.budget.periods[0]).toMatchObject({ value: 100, period: '2026-10' });
    // Since phase 5 the local switch can be turned on.
    const local = await api('/api/settings', { method: 'PUT', json: { key: 'local.enabled', value: true } });
    expect(local.status).toBe(200);
    await api('/api/settings', { method: 'PUT', json: { key: 'local.enabled', value: false } });
  });

  it('manages models and refuses a model an agent cannot use', async () => {
    const added = await api('/api/models', { method: 'POST', json: { provider: 'openrouter-api', model: 'text-only', name: 'Text only', images: false, tools: true, input_usd_per_m: 0.2, output_usd_per_m: 0.8 } });
    expect(added.status).toBe(201);
    expect((await api('/api/models', { method: 'POST', json: { provider: 'openrouter-api', model: 'text-only', images: false, tools: true, input_usd_per_m: 0, output_usd_per_m: 0 } })).status).toBe(409);
    const bad = await api('/api/agents/sample.helper/providers', { method: 'PUT', json: { providers: [{ provider: 'openrouter-api', model: 'text-only' }] } });
    expect(bad.status).toBe(422);
    const good = await api('/api/agents/sample.helper/providers', { method: 'PUT', json: { providers: [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }] } });
    expect(good.status).toBe(200);
    expect(good.body.providers[0]).toMatchObject({ provider: 'anthropic-api', model: 'claude-haiku-5-5' });
    expect((await api('/api/models/anthropic-api:claude-haiku-5-5/retire', { method: 'POST' })).status).toBe(409);
    expect((await api('/api/models/openrouter-api:text-only/retire', { method: 'POST' })).status).toBe(200);
    const tried = await api('/api/models/anthropic-api:claude-sonnet-5-5/try', { method: 'POST' });
    expect(tried.body.ok).toBe(false); // no cap set yet, so paid calls are off
  });

  it('lists everything only I can enter, including the sample unit’s settings', async () => {
    const { body } = await api('/api/setup');
    const keys = body.items.map((i: { key: string }) => i.key);
    expect(keys).toEqual(expect.arrayContaining(['spend.daily_cap_usd', 'hq.chief', 'sample.helper', 'target', 'budget', 'push']));
    expect(body.items.find((i: { key: string }) => i.key === 'sample.helper').done).toBe(true);
  });

  it('saves a form straight to a record, with no carrier and no model', async () => {
    const forms = await api('/api/forms');
    const f = forms.body.forms.find((x: { unit: string; id: string }) => x.unit === 'sample' && x.id === 'session');
    expect(f.schema.properties.minutes).toBeTruthy();
    expect((await api('/api/forms/sample/session', { method: 'POST', json: { minutes: -5 } })).status).toBe(400);
    const saved = await api('/api/forms/sample/session', { method: 'POST', json: { minutes: 25 } });
    expect(saved.status).toBe(201);
    const records = await api('/api/records?unit=sample&type=session');
    expect(records.body.records[0].data).toMatchObject({ minutes: 25 });
    const edited = await api(`/api/records/${saved.body.record}`, { method: 'PATCH', json: { data: { minutes: 26 } } });
    expect(edited.body.data.minutes).toBe(26);
    expect((await api(`/api/records/${saved.body.record}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('keeps demo data apart from live data', async () => {
    await api('/demo/api/mail', { method: 'POST', json: { to: 'unit:education', subject: 'Demo only', body: '' } });
    const live = await api('/api/mail?limit=200');
    expect(live.body.mail.some((m: { subject: string }) => m.subject === 'Demo only')).toBe(false);
    const demo = await api('/demo/api/mail?limit=200');
    expect(demo.body.mail.some((m: { subject: string }) => m.subject === 'Demo only')).toBe(true);
    expect((await api('/demo/api/state')).body.source).toBe('demo');
  });

  it('exports every table', async () => {
    const res = await SELF.fetch('https://life.test/api/export');
    const lines = (await res.text()).trim().split('\n').map(l => JSON.parse(l));
    expect(lines[0].type).toBe('header');
    expect(lines.some(l => l.table === 'units')).toBe(true);
  });
});

describe('machine endpoints use their own tokens', () => {
  it('accepts ingest only with a live bridge token', async () => {
    expect((await machine('/ingest/sample', { method: 'POST', body: '{"items":[]}' })).status).toBe(401);
    const made = await api('/api/admin/tokens', { method: 'POST', json: { name: 'Phone', kind: 'bridge' } });
    expect(made.status).toBe(201);
    const token = made.body.token as string;
    const listed = await api('/api/admin/tokens');
    expect(JSON.stringify(listed.body)).not.toContain(token);
    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const item = { minutes: 40, at: '2026-10-10T05:00:00Z' };
    const first = await machine('/ingest/sample', { method: 'POST', headers: auth, body: JSON.stringify({ items: [item] }) });
    expect(await first.json()).toMatchObject({ accepted: 1, duplicates: 0 });
    const again = await machine('/ingest/sample', { method: 'POST', headers: auth, body: JSON.stringify({ items: [item] }) });
    expect(await again.json()).toMatchObject({ accepted: 0, duplicates: 1 });
    // A body without "items" is one item.
    const bare = await machine('/ingest/sample', { method: 'POST', headers: auth, body: JSON.stringify({ minutes: 25, at: '2026-10-10T06:00:00Z' }) });
    expect(await bare.json()).toMatchObject({ accepted: 1, duplicates: 0 });
    expect((await machine('/ingest/sample', { method: 'POST', headers: auth, body: '[1]' })).status).toBe(400);
    expect((await machine('/ingest/nothing', { method: 'POST', headers: auth, body: '{"items":[]}' })).status).toBe(404);
    const runnerToken = (await api('/api/admin/tokens', { method: 'POST', json: { name: 'PC', kind: 'runner' } })).body.token;
    expect((await machine('/ingest/sample', { method: 'POST', headers: { authorization: `Bearer ${runnerToken}` }, body: '{"items":[]}' })).status).toBe(401);
    await api(`/api/admin/tokens/${made.body.record.id}`, { method: 'DELETE' });
    expect((await machine('/ingest/sample', { method: 'POST', headers: auth, body: '{"items":[]}' })).status).toBe(401);
  });
});
