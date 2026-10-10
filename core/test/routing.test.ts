import { describe, expect, it } from 'vitest';
import { tick } from '../src/cron';
import { all, first } from '../src/db';
import { answerMail, sendFromMe } from '../src/mail-actions';
import { setAgentProviders } from '../src/providers/models';
import { putSetting, GLOBAL } from '../src/settings';
import { briefView } from '../src/views';
import { Harness } from './harness';

async function setup(h: Harness) {
  await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
  await setAgentProviders(h.ctx, 'hq.chief', [{ provider: 'anthropic-api', model: 'claude-sonnet-5-5' }]);
  await setAgentProviders(h.ctx, 'sample.helper', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
}

describe('the chief of staff routes mail sent to the office', () => {
  it('forwards by carrier to the right unit, in the same thread', async () => {
    const h = await new Harness().init();
    await setup(h);
    const id = await sendFromMe(h.ctx, { to: 'office', subject: 'Practice sessions this week', body: 'How many should I do?' });
    await h.run(10 * 60_000);
    const thread = await all<{ id: string; from_tray: string; to_tray: string; status: string; reply_to: string | null }>(h.ctx,
      'SELECT id, from_tray, to_tray, status, reply_to FROM mail WHERE thread_id = (SELECT thread_id FROM mail WHERE id = ?) ORDER BY created_at', id);
    expect(thread[0]).toMatchObject({ from_tray: 'hq:me', to_tray: 'hq:chief', status: 'handled' });
    expect(thread.some(m => m.from_tray === 'hq:chief' && m.to_tray === 'unit:sample')).toBe(true);
    expect(thread.some(m => m.from_tray === 'unit:sample' && m.to_tray === 'hq:me')).toBe(true);
    // Every hop was a carrier trip.
    expect((await h.events('mail.delivered')).length).toBe(thread.length);
  });

  it('asks me when it cannot tell, and forwards where I choose', async () => {
    const h = await new Harness().init();
    await setup(h);
    const id = await sendFromMe(h.ctx, { to: 'office', subject: 'zzz', body: 'qqq' });
    await h.run(10 * 60_000);
    const ask = await first<{ id: string; status: string; actions: string }>(h.ctx, "SELECT * FROM mail WHERE to_tray = 'hq:me' AND reply_to = ?", id);
    expect(ask!.status).toBe('delivered');
    const action = JSON.parse(ask!.actions)[0];
    expect(action.use).toBe('choose_unit');
    expect(action.args.choices.map((c: { id: string }) => c.id)).toContain('education');
    expect((await first<{ attention: string }>(h.ctx, "SELECT attention FROM agents WHERE id = 'hq.chief'"))!.attention).toBe('needs_you');

    await answerMail(h.ctx, ask!.id, { action: action.key, input: { unit: 'education' } });
    expect((await first<{ status: string }>(h.ctx, 'SELECT status FROM mail WHERE id = ?', ask!.id))!.status).toBe('handled');
    await h.run(5 * 60_000);
    const fwd = await first<{ status: string }>(h.ctx, "SELECT status FROM mail WHERE to_tray = 'unit:education' AND reply_to = ?", id);
    expect(fwd!.status).toBe('handled');
    expect((await first<{ attention: string }>(h.ctx, "SELECT attention FROM agents WHERE id = 'hq.chief'"))!.attention).toBe('none');
  });
});

describe('the daily brief', () => {
  it('asks every unit, collects lines that arrive, and mails me the brief', async () => {
    const h = await new Harness().init(); // 10:00 Bangkok
    await setup(h);
    await putSetting(h.ctx, { scope: GLOBAL, key: 'brief.time', value: '10:30' });
    await tick(h.ctx);
    await h.run(20 * 60_000);
    const requests = await all(h.ctx, "SELECT id FROM mail WHERE thread_id = 'brief:2026-10-12' AND kind = 'request'");
    expect(requests.length).toBe(h.ctx.reg.trayUnits().filter(u => u.id !== 'hq').length); // every unit with a tray
    h.t = Date.parse('2026-10-12T03:31:00Z');
    await tick(h.ctx);
    await h.run(10 * 60_000);
    const brief = await briefView(h.ctx, '2026-10-12');
    expect(brief.status).toBe('compiled');
    expect(brief.lines.every(l => l.text)).toBe(true);
    expect(brief.lines.find(l => l.unit === 'education')!.text).toBe('Nothing to report.');
    expect(brief.body).toContain('Sample:');
    expect((await all(h.ctx, "SELECT id FROM memory WHERE kind = 'daily_brief'")).length).toBe(1);
    const mail = await first<{ push: string; to_tray: string }>(h.ctx, 'SELECT push, to_tray FROM mail WHERE id = ?', brief.mail_id);
    expect(mail).toMatchObject({ push: 'routine', to_tray: 'hq:me' });
  });

  it('lists a unit whose line has not arrived as "no reply"', async () => {
    const h = await new Harness().init();
    await setup(h);
    await putSetting(h.ctx, { scope: GLOBAL, key: 'brief.time', value: '09:00' }); // already past: no time to ask
    await tick(h.ctx);
    await h.run(10 * 60_000);
    const brief = await briefView(h.ctx, '2026-10-12');
    expect(brief.status).toBe('compiled');
    expect(brief.lines.every(l => l.text === null)).toBe(true);
    expect(brief.body).toContain('Education: no reply');
  });
});
