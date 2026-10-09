import { afterEach, describe, expect, it } from 'vitest';
import { all, first } from '../src/db';
import { createMail } from '../src/mail';
import { fakeHooks } from '../src/providers/call';
import { addModel, setAgentProviders } from '../src/providers/models';
import { putSetting, GLOBAL } from '../src/settings';
import { Harness } from './harness';

afterEach(() => { fakeHooks.outcome = () => 'ok'; });

async function mailToSample(h: Harness, subject = 'Question'): Promise<string> {
  return createMail(h.ctx, { fromTray: 'hq:chief', toTray: 'unit:sample', kind: 'request', subject, body: 'Please answer.' });
}
const job = (h: Harness, mail: string) => first<{ id: string; status: string; wait_reason: string | null; provider: string | null; error: string | null }>(h.ctx, 'SELECT * FROM jobs WHERE origin_mail_id = ?', mail);
const notices = async (h: Harness) => (await all<{ kind: string }>(h.ctx, 'SELECT kind FROM notices WHERE cleared_at IS NULL')).map(n => n.kind);

describe('jobs and providers', () => {
  it('holds jobs with a notice until a model is chosen, then runs them', async () => {
    const h = await new Harness().init();
    await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
    const m = await mailToSample(h);
    await h.run(60_000);
    expect((await job(h, m))!.status).toBe('deferred');
    expect((await job(h, m))!.wait_reason).toBe('no_model');
    expect(await notices(h)).toContain('no_model:sample.helper');
    expect((await h.events('agent.called')).length).toBe(0);

    await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
    await h.ctx.queues.engine.send({ t: 'reeval', source: 'live' });
    await h.run(5 * 60_000);
    expect((await job(h, m))!.status).toBe('done');
    expect(await notices(h)).not.toContain('no_model:sample.helper');
  });

  it('treats an unset spend cap as zero: paid jobs wait, never fail', async () => {
    const h = await new Harness().init();
    await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
    const m = await mailToSample(h);
    await h.run(60_000);
    expect((await job(h, m))!.wait_reason).toBe('spend_cap');
    expect(await notices(h)).toContain('spend_cap');
    expect((await all(h.ctx, 'SELECT id FROM problems')).length).toBe(0);

    await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 1 });
    await h.ctx.queues.engine.send({ t: 'reeval', source: 'live' });
    await h.run(5 * 60_000);
    expect((await job(h, m))!.status).toBe('done');
    expect((await all(h.ctx, 'SELECT id FROM usage')).length).toBeGreaterThan(0);
  });

  it('stops paid calls once the cap is reached, and the next job waits', async () => {
    const h = await new Harness().init();
    await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
    await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 0.000001 });
    const a = await mailToSample(h, 'First');
    await h.run(5 * 60_000);
    expect((await job(h, a))!.status).toBe('done');
    expect(await notices(h)).toContain('spend_cap');
    const b = await mailToSample(h, 'Second');
    await h.run(5 * 60_000);
    expect((await job(h, b))!.wait_reason).toBe('spend_cap');
  });

  it('retries a busy provider with queue delays, then falls through to the next', async () => {
    const h = await new Harness().init();
    await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
    await addModel(h.ctx, { provider: 'openai-api', model: 'test-vision', name: 'Test vision', images: true, tools: true, input_usd_per_m: 1, output_usd_per_m: 2 });
    await setAgentProviders(h.ctx, 'sample.helper', [
      { provider: 'anthropic-api', model: 'claude-haiku-5-5' },
      { provider: 'openai-api', model: 'test-vision' },
    ]);
    fakeHooks.outcome = p => (p === 'anthropic-api' ? 'retryable' : 'ok');
    const m = await mailToSample(h);
    await h.run(10 * 60_000);
    const j = (await job(h, m))!;
    expect(j.status).toBe('done');
    expect(j.provider).toBe('openai-api');
    const steps = await all<{ label: string }>(h.ctx, 'SELECT label FROM job_steps WHERE job_id = ? ORDER BY id', j.id);
    expect(steps.filter(s => s.label.startsWith('Busy provider')).length).toBe(2);
    expect(steps.filter(s => s.label.includes('failed')).length).toBe(3);
  });

  it('puts a job that no provider can do on the problem list, flags the agent, and recovers on retry', async () => {
    const h = await new Harness().init();
    await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
    await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
    fakeHooks.outcome = () => 'fatal';
    const m = await mailToSample(h);
    await h.run(5 * 60_000);
    const j = (await job(h, m))!;
    expect(j.status).toBe('failed');
    expect((await all(h.ctx, "SELECT id FROM problems WHERE kind = 'job_failed' AND resolved_at IS NULL")).length).toBe(1);
    expect((await first<{ attention: string }>(h.ctx, "SELECT attention FROM agents WHERE id = 'sample.helper'"))!.attention).toBe('error');
    const mail = await first<{ status: string }>(h.ctx, 'SELECT status FROM mail WHERE id = ?', m);
    expect(mail!.status).toBe('delivered'); // not handled: the job did not finish

    fakeHooks.outcome = () => 'ok';
    await h.ctx.db.prepare("UPDATE jobs SET status = 'ready', outcome = NULL, error = NULL, provider_state = NULL WHERE id = ?").bind(j.id).run();
    await h.ctx.queues.engine.send({ t: 'wake', agent: 'sample.helper', source: 'live' });
    await h.run(5 * 60_000);
    expect((await job(h, m))!.status).toBe('done');
    expect((await first<{ attention: string }>(h.ctx, "SELECT attention FROM agents WHERE id = 'sample.helper'"))!.attention).toBe('none');
    expect((await first<{ status: string }>(h.ctx, 'SELECT status FROM mail WHERE id = ?', m))!.status).toBe('handled');
  });

  it('refuses a model that lacks something the agent needs', async () => {
    const h = await new Harness().init();
    await addModel(h.ctx, { provider: 'openrouter-api', model: 'text-only', name: 'Text only', images: false, tools: true, input_usd_per_m: 0, output_usd_per_m: 0 });
    await expect(setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'openrouter-api', model: 'text-only' }])).rejects.toThrow(/can’t read images/);
  });
});
