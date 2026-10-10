// The fitness coach end to end, with the fake provider and a fake Lyfta (the
// core's setFakeService): history import, polling, the 22:00 check and my
// answer, the weekly review, mail with weight, sleep and setting changes, undo,
// the brief line and the board.

import { afterEach, describe, expect, it } from 'vitest';
import { tick } from '../../../core/src/cron';
import { addRecord } from '../../../core/src/data';
import { all, first } from '../../../core/src/db';
import { answerMail, sendFromMe } from '../../../core/src/mail-actions';
import { setAgentProviders } from '../../../core/src/providers/models';
import { setFakeService } from '../../../core/src/services';
import { getSetting, GLOBAL, putSetting } from '../../../core/src/settings';
import { baseCtx, inputCtx } from '../../../core/src/unitctx';
import { Harness } from '../../../core/test/harness';
import { forms } from '../forms';

afterEach(() => setFakeService('fitness', 'lyfta', null));

const workout = (id: number, when: string, exercises: [number, string, string, string][]) => ({
  id, title: 'Evening Workout', body_weight: 0, workout_perform_date: when, total_volume: 1000,
  exercises: exercises.map(([eid, name, kg, reps]) => ({ exercise_id: eid, excercise_name: name, sets: [{ weight: kg, reps, is_completed: false }] })),
});
const upper = (id: number, when: string, kg = '30.000') => workout(id, when, [[204, 'Lever Chest Press', kg, '6'], [1601, 'Cable Bar Lateral Pulldown', '25.000', '8'], [275, 'Lever Pec Deck Fly', '26.000', '10']]);

/** A pretend Lyfta: pages of history, a "recent" list, and one program. */
function fakeLyfta(history: object[], recent: () => object[] = () => []) {
  const calls: string[] = [];
  setFakeService('fitness', 'lyfta', url => {
    calls.push(url.pathname + url.search);
    if (url.pathname === '/api/v1/workouts') {
      if (url.searchParams.get('from')) return { status: true, workouts: recent() };
      const page = Number(url.searchParams.get('page') ?? 1);
      const size = 2; // Small pages, to exercise paging.
      return { status: true, total_pages: Math.ceil(history.length / size), current_page: page, workouts: history.slice((page - 1) * size, page * size) };
    }
    if (url.pathname === '/api/v1/collections') return { collections: [{ id: 1, title: 'Favorites', workout_count: 0 }, { id: 1202603, title: 'My Program #1', workout_count: 2 }] };
    if (url.pathname === '/api/v1/collections/1202603') {
      return { data: { id: 1202603, title: 'My Program #1', workouts: [
        { id: 5136033, title: '1 lower', exercises: [{ exercise_id: 3622, excercise_name: 'Sled Hack Squat ' }, { exercise_id: 212, excercise_name: 'Lever Leg Extension' }] },
        { id: 5137263, title: '2 upper', exercises: [{ exercise_id: 204, excercise_name: 'Lever Chest Press' }, { exercise_id: 1601, excercise_name: 'Cable Bar Lateral Pulldown' }, { exercise_id: 275, excercise_name: 'Lever Pec Deck Fly' }, { exercise_id: 122, excercise_name: 'Biceps Curl' }] },
      ] } };
    }
    throw new Error(`unexpected call ${url.pathname}`);
  });
  return calls;
}

async function setup(): Promise<Harness> {
  const h = await new Harness().init(); // Monday 12 Oct 2026, 10:00 in Bangkok
  await putSetting(h.ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 5 });
  await setAgentProviders(h.ctx, 'fitness.coach', [{ provider: 'anthropic-api', model: 'claude-haiku-5-5' }]);
  for (const [key, value] of [['sessions_target', 3], ['sessions_min', 2], ['sessions_max', 4], ['sleep_target_hours', 7]] as const) {
    await putSetting(h.ctx, { scope: 'fitness', key, value, effective_from: '2026-09-01' });
  }
  return h;
}

const at = async (h: Harness, when: string) => { h.t = Date.parse(`${when}:00+07:00`); await tick(h.ctx); await h.run(10 * 60_000); };
const workouts = (h: Harness) => all<{ day: string; data: string }>(h.ctx, "SELECT day, data FROM records WHERE unit_id = 'fitness' AND type = 'workout' AND deleted_at IS NULL ORDER BY occurred_at");
const myMail = (h: Harness, name: string) => all<{ id: string; subject: string; body: string; urgency: string; status: string; actions: string }>(h.ctx,
  "SELECT * FROM mail WHERE to_tray = 'hq:me' AND from_tray = 'unit:fitness' AND name = ? ORDER BY created_at", name);
const addWorkout = (h: Harness, id: number, at: string) => addRecord(h.ctx, 'fitness', {
  type: 'workout', occurredAt: Date.parse(`${at}:00+07:00`), source: 'lyfta', key: `lyfta:${id}`,
  data: { lyfta_id: id, title: 'Evening Workout', volume: 1000, exercises: [{ id: 204, name: 'Lever Chest Press', sets: [{ kg: 30, reps: 6 }] }] },
});

describe('Fitness: Lyfta', () => {
  it('imports my history once, then checks for new workouts every poll_minutes, read only', async () => {
    const h = await setup();
    const history = [upper(5, '2026-10-08 10:34:47'), upper(4, '2026-10-06 11:00:00'), upper(3, '2026-09-29 11:00:00'), upper(2, '2026-09-24 11:00:00'), upper(1, '2026-08-09 13:30:26')];
    let fresh: object[] = [];
    const calls = fakeLyfta(history, () => fresh);

    await at(h, '2026-10-12T10:00');
    expect((await workouts(h)).length).toBe(5);
    expect((await workouts(h))[4].day).toBe('2026-10-08'); // 10:34 UTC is 17:34 in Bangkok.
    const [done] = await myMail(h, 'lyfta_import');
    expect(done.subject).toBe('Imported 5 workouts from Lyfta');
    expect(done.status).toBe('delivered');
    expect(calls.filter(c => c.startsWith('/api/v1/workouts?')).length).toBe(3); // Three pages of two.
    expect(calls.some(c => c.startsWith('/api/v1/collections/1202603'))).toBe(true);
    const program = await first<{ data: string }>(h.ctx, "SELECT data FROM records WHERE unit_id = 'fitness' AND type = 'program'");
    expect(JSON.parse(program!.data)).toMatchObject({ title: 'My Program #1', days: [{ title: '1 lower' }, { title: '2 upper' }] });
    expect(JSON.parse(program!.data).days[0].exercises[0].name).toBe('Sled Hack Squat'); // Trimmed.

    // Not due yet: no call.
    const n = calls.length;
    await at(h, '2026-10-12T10:05');
    expect(calls.length).toBe(n);
    // Due: one call for the last few days; a new workout and an edited one.
    fresh = [upper(6, '2026-10-12 03:30:00'), upper(5, '2026-10-08 10:34:47', '32.500')];
    await at(h, '2026-10-12T10:16');
    expect(calls.slice(n)).toEqual(['/api/v1/workouts?from=2026-10-09&to=2026-10-13&limit=100']);
    const w = await workouts(h);
    expect(w.length).toBe(6);
    expect(JSON.parse(w.find(r => JSON.parse(r.data).lyfta_id === 5)!.data).exercises[0].sets[0].kg).toBe(32.5);
    // A repeat changes nothing, and the import mail is never sent twice.
    await at(h, '2026-10-12T10:32');
    expect((await workouts(h)).length).toBe(6);
    expect((await myMail(h, 'lyfta_import')).length).toBe(1);
  });

  it('does nothing without a key, and nothing in demo mode', async () => {
    const h = await setup();
    await at(h, '2026-10-12T10:00');
    expect((await workouts(h)).length).toBe(0);
    expect(await all(h.ctx, "SELECT id FROM problems WHERE resolved_at IS NULL AND kind = 'trigger_failed'")).toEqual([]);
    const b = await (await import('../board')).board(baseCtx(h.ctx, 'fitness')) as { title: string }[];
    expect(b[0].title).toBe('Lyfta is not connected');
  });
});

describe('Fitness: the 22:00 check', () => {
  it('stays quiet while the week can still fit, then asks, and my answer sets what is expected', async () => {
    const h = await setup();
    await addWorkout(h, 1, '2026-10-13T18:00');
    // Friday: 1 of 3 with 2 days left still fits.
    await at(h, '2026-10-16T22:00');
    expect(await myMail(h, 'missed_session')).toEqual([]);
    // Saturday: 2 more in 1 day doesn't.
    await at(h, '2026-10-17T22:00');
    const [ask] = await myMail(h, 'missed_session');
    expect(ask.subject).toBe('Behind this week: 1 of 3');
    expect(ask.urgency).toBe('normal');
    const action = JSON.parse(ask.actions)[0];
    expect(action.use).toBe('plan_week');
    expect(action.args.choices.choice.map((c: { id: string }) => c.id)).toEqual(['tomorrow', 'settle:2', 'skip', 'other']);
    expect(action.args.defaults).toEqual({ choice: 'tomorrow' });

    await answerMail(h.ctx, ask.id, { action: 'a0', input: { choice: 'settle:2', note: 'Busy weekend' } });
    const plan = await first<{ data: string }>(h.ctx, "SELECT data FROM records WHERE unit_id = 'fitness' AND type = 'week_plan'");
    expect(JSON.parse(plan!.data)).toMatchObject({ week: '2026-10-12', kind: 'settle', sessions: 2, note: 'Busy weekend' });
    await expect(answerMail(h.ctx, ask.id, { action: 'a0', input: { choice: 'skip' } })).rejects.toThrow(/already handled/);

    // Sunday, untrained: 1 of 2 with nothing left, so it asks again (the first question was answered).
    await at(h, '2026-10-18T22:00');
    const again = await myMail(h, 'missed_session');
    expect(again.length).toBe(2);
    expect(again[1].subject).toBe('Behind this week: 1 of 2');
    expect(JSON.parse(again[1].actions)[0].args.choices.choice.map((c: { id: string }) => c.id)).toEqual(['skip', 'other']);

    // The streaks still count against the target (3) and the minimum (2).
    await at(h, '2026-10-19T00:05');
    const weeks = await all<{ streak_id: string; kept: number }>(h.ctx, "SELECT streak_id, kept FROM streak_periods WHERE unit_id = 'fitness' AND period = '2026-10-12' ORDER BY streak_id");
    expect(weeks).toEqual([{ streak_id: 'sessions_min', kept: 0 }, { streak_id: 'sessions_target', kept: 0 }]);
  });

  it('asks when a promised session did not happen, and not twice while a question waits', async () => {
    const h = await setup();
    await addWorkout(h, 1, '2026-10-12T18:00');
    await addWorkout(h, 2, '2026-10-13T18:00');
    await at(h, '2026-10-17T22:00'); // 2 of 3 with 1 day left: fits.
    expect(await myMail(h, 'missed_session')).toEqual([]);
    await inputCtx(h.ctx, 'fitness', 't').records.add({ type: 'week_plan', data: { week: '2026-10-12', kind: 'tomorrow', sessions: null, day: '2026-10-18', note: null, from: 'mail' } });
    await at(h, '2026-10-18T22:00');
    const [m] = await myMail(h, 'missed_session');
    expect(m.subject).toBe('Behind this week: 2 of 3');
    await putSetting(h.ctx, { scope: 'fitness', key: 'check_time', value: '22:30' });
    await at(h, '2026-10-18T22:30'); // Same day: the schedule ran already.
    expect((await myMail(h, 'missed_session')).length).toBe(1);
  });
});

describe('Fitness: the weekly review', () => {
  it('runs on Monday morning for last week, with the numbers worked out in code', async () => {
    const h = await setup();
    fakeLyfta([upper(1, '2026-10-06 11:00:00'), upper(2, '2026-10-08 11:00:00'), upper(3, '2026-09-29 11:00:00', '27.500')]);
    await forms[0].save(inputCtx(h.ctx, 'fitness', 't'), { kg: 70.2, date: '2026-10-06' });
    await forms[0].save(inputCtx(h.ctx, 'fitness', 't'), { kg: 70.6, date: '2026-10-10' });
    await forms[1].save(inputCtx(h.ctx, 'fitness', 't'), { bed: '00:40', wake: '06:30', date: '2026-10-09' });
    await at(h, '2026-10-12T10:00');
    await h.run(30 * 60_000);
    const [r] = await myMail(h, 'weekly_review');
    expect(r.subject).toBe('Training review: week of Mon 5 Oct');
    expect(r.body).toContain('FAKE PROVIDER: 2 sessions');
    expect(r.body).toContain('Sessions: 2 (target 3, minimum 2, maximum 4).');
    expect(r.body).toContain('- Tue 6 Oct: "2 upper", 3 exercises; left out: Biceps Curl.');
    expect(r.body).toContain('- Lever Chest Press: 30 kg × 6 (≈36 kg), +3 kg');
    expect(r.body).toMatch(/Sleep: 1 night logged, average 5 h 50, 1 under 7 h/);
    expect(r.body).toContain('Weight: average 70.4 kg (2 weigh-ins)');
    const mem = await first<{ kind: string; period: string }>(h.ctx, "SELECT kind, period FROM memory WHERE unit_id = 'fitness' AND kind = 'weekly_review'");
    expect(mem).toEqual({ kind: 'weekly_review', period: '2026-10-05' });
  });
});

describe('Fitness: mail to the coach', () => {
  it('logs weight and sleep, changes settings I ask for, and "undo" takes them back', async () => {
    const h = await setup();
    await sendFromMe(h.ctx, { to: 'unit:fitness', subject: 'Update', body: 'Weighed 72.4 kg this morning. Slept 23:40 to 06:50. Make it 4 sessions a week and check at 23:00. Review on sunday. Buzz me for missed sessions.' });
    await h.run(10 * 60_000);
    const [rep] = await myMail(h, 'mail_reply');
    expect(rep.body).toContain('- Weight 72.4 kg on Mon 12 Oct');
    expect(rep.body).toContain('- Sleep 23:40 to 06:50, waking Mon 12 Oct');
    expect(rep.body).toContain('- Sessions target: 3 → 4 (from 2026-10-12)');
    expect(rep.body).toContain('- Daily check: 22:00 → 23:00');
    expect(rep.body).toContain('- Weekly review day: mon → sun');
    expect(rep.body).toContain('- Urgency: missed session: normal → urgent');
    expect(rep.body).toContain('Answer "undo"');
    expect(await getSetting(h.ctx, 'fitness', 'sessions_target')).toBe(4);
    expect((await h.events('setting.changed')).at(-1)!.parsed.by).toBe('agent:fitness.coach');
    const weight = await first<{ data: string }>(h.ctx, "SELECT data FROM records WHERE unit_id = 'fitness' AND type = 'weight'");
    expect(JSON.parse(weight!.data)).toEqual({ kg: 72.4, input: 'mail' });

    await sendFromMe(h.ctx, { to: 'unit:fitness', subject: 'Re: Update', body: 'undo', reply_to: rep.id });
    await h.run(10 * 60_000);
    const undo = (await myMail(h, 'mail_reply'))[1];
    expect(undo.body).toContain('- Sessions target: back to 3');
    expect(undo.body).toContain('- Daily check: back to 22:00');
    expect(await getSetting(h.ctx, 'fitness', 'sessions_target')).toBe(3);
    expect(await getSetting(h.ctx, 'fitness', 'check_time')).toBe('22:00');
    expect(await getSetting(h.ctx, 'fitness', 'mail.missed_session.urgency')).toBe('normal');
  });

  it('refuses settings it may not change, and says so', async () => {
    const h = await setup();
    await sendFromMe(h.ctx, { to: 'unit:fitness', subject: 'x', body: 'set poll_minutes to 1. set sessions_target to 9.' });
    await h.run(10 * 60_000);
    const [rep] = await myMail(h, 'mail_reply');
    expect(rep.body).toContain('Not changed:');
    expect(rep.body).toContain('poll_minutes: not a setting I can change');
  });
});

describe('Fitness: brief line and board', () => {
  it('reports last night (flagged when short) and the week', async () => {
    const h = await setup();
    await forms[1].save(inputCtx(h.ctx, 'fitness', 't'), { bed: '00:10', wake: '06:20' });
    await putSetting(h.ctx, { scope: GLOBAL, key: 'brief.time', value: '10:30' });
    await at(h, '2026-10-12T10:00'); // The chief asks every unit for its line.
    await h.run(20 * 60_000);
    await at(h, '2026-10-12T10:30');
    const brief = await first<{ body: string }>(h.ctx, "SELECT body FROM mail WHERE name = 'daily_brief'");
    expect(brief!.body).toContain('Fitness: Short night: 6 h 10 (00:10 to 06:20), under your 7 h. This week: 0 of 3 sessions, min 2, max 4, 7 days left including today.');

    const b = await (await import('../board')).board(baseCtx(h.ctx, 'fitness')) as { kind: string; title: string; label?: string; value?: string }[];
    expect(b.find(x => x.title === 'Sessions this week')).toMatchObject({ kind: 'progress', label: '0 of 3 sessions, min 2, max 4' });
    expect(b.find(x => x.title === 'Average sleep, last 7 days')).toMatchObject({ value: '6 h 10' });
  });
});
