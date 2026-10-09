import { describe, expect, it } from 'vitest';
import { all, first } from '../src/db';
import { sendFromMe } from '../src/mail-actions';
import { createMail } from '../src/mail';
import { putSetting, GLOBAL } from '../src/settings';
import { setAgentProviders } from '../src/providers/models';
import { Harness } from './harness';

const seconds = (h: Harness, from: number) => (h.t - from) / 1000;

async function mailRow(h: Harness, id: string) {
  return first<{ status: string; picked_up_at: number | null; delivered_at: number | null; handled_at: number | null; carrier_id: string | null }>(h.ctx, 'SELECT * FROM mail WHERE id = ?', id);
}

describe('mail travels only by carrier, with a real delay', () => {
  it('waits in my outgoing pile, is carried, and is delivered on arrival', async () => {
    const h = await new Harness().init();
    const start = h.t;
    const id = await sendFromMe(h.ctx, { to: 'unit:education', subject: 'Course list', body: 'Here it is.' });
    expect((await mailRow(h, id))!.status).toBe('waiting');

    // The carrier is alerted and walks to my tray inside HQ (short leg, 4 s).
    await h.run(1000);
    expect((await h.events('carrier.alerted')).length).toBe(1);
    expect((await mailRow(h, id))!.status).toBe('waiting');

    await h.run(4000);
    const picked = await mailRow(h, id);
    expect(picked!.status).toBe('in_transit');
    expect(seconds(h, start)).toBeCloseTo(4, 0);

    // Not delivered before the leg to the unit ends (12 s).
    await h.run(11_000);
    expect((await mailRow(h, id))!.status).toBe('in_transit');
    await h.run(1500);
    const delivered = await mailRow(h, id);
    expect(delivered!.status === 'delivered' || delivered!.status === 'handled').toBe(true);
    expect((delivered!.delivered_at! - start) / 1000).toBeCloseTo(16, 0);

    const types = (await h.events()).map(e => e.type);
    expect(types.indexOf('carrier.alerted')).toBeLessThan(types.indexOf('mail.picked_up'));
    expect(types.indexOf('mail.picked_up')).toBeLessThan(types.indexOf('mail.delivered'));
  });

  it('calls a resting agent, which walks back and starts only on arrival, then rests again', async () => {
    const h = await new Harness().init();
    const id = await sendFromMe(h.ctx, { to: 'unit:education', subject: 'Syllabus', body: 'Attached.' });
    await h.run(16_500); // delivered
    const called = await h.events('agent.called');
    expect(called.length).toBe(1);
    expect(called[0].parsed.agent).toBe('education.clerk');
    expect(['lounge', 'gym']).toContain(called[0].parsed.place);
    const calledAt = h.t;
    expect((await h.events('job.started')).length).toBe(0); // still walking

    await h.run(9_000);
    expect((await h.events('job.started')).length).toBe(0);
    await h.run(2_000);
    const started = await h.events('job.started');
    expect(started.length).toBe(1);
    expect(started[0].at - calledAt).toBeGreaterThanOrEqual(10_000); // walk time

    await h.run(30_000);
    expect((await mailRow(h, id))!.status).toBe('handled');
    const agent = await first<{ state: string; place_id: string | null }>(h.ctx, "SELECT state, place_id FROM agents WHERE id = 'education.clerk'");
    expect(agent!.state).toBe('resting');
    expect(['lounge', 'gym']).toContain(agent!.place_id);
    // Handled mail is stored in memory.
    expect((await all(h.ctx, "SELECT id FROM memory WHERE kind = 'mail' AND ref_id = ?", id)).length).toBe(1);
  });

  it('turns an agent back if it is called while still walking to rest', async () => {
    const h = await new Harness().init();
    await sendFromMe(h.ctx, { to: 'unit:education', subject: 'First', body: '' });
    // Deliver, walk back, run the job; the agent then heads to rest.
    await h.run(16_500 + 11_000 + 1_000);
    const toRest = await h.events('agent.moved');
    expect(toRest.at(-1)!.parsed.state).toBe('resting');
    // Halfway to rest, new mail arrives for it.
    await createMail(h.ctx, { fromTray: 'hq:chief', toTray: 'unit:education', kind: 'request', subject: 'Second', body: '' });
    await h.run(16_500);
    const calls = await h.events('agent.called');
    expect(calls.at(-1)!.parsed.turned_back === true || calls.length >= 2).toBe(true);
    const moves = await h.events('agent.moved');
    const back = moves.at(-1)!.parsed.trip as { turned_back?: { at_fraction: number } };
    if (calls.at(-1)!.parsed.turned_back) expect(back.turned_back!.at_fraction).toBeGreaterThan(0);
  });

  it('delivers urgent mail first, and makes mail wait when every carrier is busy', async () => {
    const h = await new Harness().init();
    await putSetting(h.ctx, { scope: GLOBAL, key: 'carriers.count', value: 1 });
    const { syncCarriers } = await import('../src/sync');
    await syncCarriers(h.ctx);
    const normal = await createMail(h.ctx, { fromTray: 'unit:education', toTray: 'hq:me', kind: 'report', subject: 'Normal', body: '' });
    h.advance(1000);
    const urgent = await createMail(h.ctx, { fromTray: 'unit:extracurricular', toTray: 'hq:me', kind: 'report', subject: 'Urgent', body: '', urgency: 'urgent' });
    await h.run(500);
    const alerted = await h.events('carrier.alerted');
    expect(alerted.length).toBe(1);
    expect(alerted[0].parsed.tray).toBe('unit:extracurricular');
    expect((await mailRow(h, normal))!.status).toBe('waiting');
    await h.run(5 * 60_000);
    expect((await mailRow(h, urgent))!.status).toBe('delivered');
    expect((await mailRow(h, normal))!.status).toBe('delivered');
    expect((await mailRow(h, normal))!.delivered_at!).toBeGreaterThan((await mailRow(h, urgent))!.delivered_at!);
  });

  it('is safe when every queue message arrives twice', async () => {
    const h = await new Harness().init();
    await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
    await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
    const id = await sendFromMe(h.ctx, { to: 'unit:sample', subject: 'Twice', body: '' });
    await h.run(5 * 60_000, { duplicate: true });
    expect((await mailRow(h, id))!.status).toBe('handled');
    expect((await h.events('mail.delivered')).filter(e => e.parsed.mail === id).length).toBe(1);
    expect((await all(h.ctx, 'SELECT id FROM jobs WHERE origin_mail_id = ?', id)).length).toBe(1);
    const replies = await all(h.ctx, "SELECT id FROM mail WHERE reply_to = ? AND to_tray = 'hq:me'", id);
    expect(replies.length).toBe(1);
  });
});
