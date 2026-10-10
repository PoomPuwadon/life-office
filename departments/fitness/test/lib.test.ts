// The coach's pure helpers, with data shaped like Lyfta's real answers (11 Oct 2026).

import { describe, expect, it } from 'vitest';
import { sleepStats, sleepTimes, type SleepData } from '../lib/body';
import { performedAt, toWorkout, type ProgramData } from '../lib/lyfta';
import { coerce } from '../lib/talk';
import { e1rm, matchDay } from '../lib/training';
import { lastFullWeek } from '../lib/time';
import { expected, planChoices, toPlan, type WeekStatus } from '../lib/week';
import { settings } from '../settings';

const real = {
  id: 32835050, title: 'Evening Workout', body_weight: 0, workout_perform_date: '2026-10-08 10:34:47', total_volume: 2139,
  exercises: [
    { exercise_id: 1690, excercise_name: 'Cable Straight Back Seated Row', sets: [{ weight: '15.000', reps: '12', rir: null, duration: 'null', is_completed: false }] },
    { exercise_id: 1601, excercise_name: 'Cable Bar Lateral Pulldown', sets: [{ weight: '25.000', reps: '6' }, { weight: '20.000', reps: '8' }] },
    { exercise_id: 275, excercise_name: 'Lever Pec Deck Fly', sets: [{ weight: '26.000', reps: '10' }] },
    { exercise_id: 204, excercise_name: 'Lever Chest Press', sets: [{ weight: '25.000', reps: '6' }, { weight: 'null', reps: '' }] },
  ],
};

const program: ProgramData = {
  lyfta_id: 1202603, title: 'My Program #1', fetched_day: '2026-10-11', note: null,
  days: [
    { id: 5136033, title: '1 lower', exercises: [{ id: 3622, name: 'Sled Hack Squat' }, { id: 36, name: 'Romanian Deadlift' }, { id: 212, name: 'Lever Leg Extension' }] },
    { id: 5137263, title: '2 upper', exercises: [
      { id: 204, name: 'Lever Chest Press' }, { id: 1601, name: 'Cable Bar Lateral Pulldown' }, { id: 371, name: 'Lever Seated Shoulder Press' },
      { id: 347, name: 'Lever Seated Row' }, { id: 275, name: 'Lever Pec Deck Fly' }, { id: 122, name: 'Biceps Curl' },
    ] },
  ],
};

describe('reading Lyfta', () => {
  it('reads times as UTC unless they say otherwise', () => {
    expect(new Date(performedAt('2026-10-08 10:34:47')!).toISOString()).toBe('2026-10-08T10:34:47.000Z'); // 17:34 in Bangkok, as confirmed.
    expect(new Date(performedAt('2026-08-20T17:05:00.000Z')!).toISOString()).toBe('2026-08-20T17:05:00.000Z');
    expect(performedAt('')).toBeNull();
  });

  it('turns string numbers into numbers and drops empty sets', () => {
    const w = toWorkout(real)!;
    expect(w.data.lyfta_id).toBe(32835050);
    expect(w.data.exercises[0]).toEqual({ id: 1690, name: 'Cable Straight Back Seated Row', sets: [{ kg: 15, reps: 12 }] });
    expect(w.data.exercises[3].sets).toEqual([{ kg: 25, reps: 6 }]);
  });

  it('matches a workout to the closest program day and lists what was left out', () => {
    const m = matchDay(program, toWorkout(real)!.data)!;
    expect(m.day.title).toBe('2 upper');
    expect(m.missed).toEqual(['Lever Seated Shoulder Press', 'Lever Seated Row', 'Biceps Curl']);
    expect(m.extra).toEqual(['Cable Straight Back Seated Row']);
    expect(matchDay(program, { lyfta_id: 1, title: 'x', volume: null, exercises: [{ id: 999, name: 'Run', sets: [] }] })).toBeNull();
  });

  it('estimates a one-rep max, leaving out high-rep sets', () => {
    expect(e1rm(100, 1)).toBe(100);
    expect(e1rm(100, 5)).toBeCloseTo(116.67, 1);
    expect(e1rm(50, 15)).toBeNull();
  });
});

describe('sleep', () => {
  it('puts a bed time after the wake time on the evening before', () => {
    const t = sleepTimes('2026-10-12', '23:40', '06:50');
    expect(t.minutes).toBe(430);
    expect(sleepTimes('2026-10-12', '00:30', '07:00').minutes).toBe(390);
    expect(() => sleepTimes('2026-10-12', '07:00', '06:00')).toThrow(/more than 16 hours/);
  });

  it('measures bed times across midnight, and counts short nights', () => {
    const n = (day: string, bed: string, wake: string): SleepData => ({ ...sleepTimes(day, bed, wake), deep: null, light: null, rem: null, awake: null, input: 'form' });
    const st = sleepStats([n('2026-10-10', '23:30', '06:30'), n('2026-10-11', '00:30', '07:30')], 7)!;
    expect(st).toMatchObject({ nights: 2, avg: 420, short: 0, bed: '00:00', bedSpread: 30, wake: '07:00', wakeSpread: 30 });
    expect(sleepStats([n('2026-10-10', '01:00', '06:30')], 7)!.short).toBe(1);
  });
});

describe('the flexible week', () => {
  const status = (o: Partial<WeekStatus>): WeekStatus => ({
    week: '2026-10-12', day: '2026-10-17', goals: { target: 3, min: 2, max: 4 }, expected: 3, done: 1, trainedToday: false,
    left: 1, promised: false, behind: true, plans: [], days: ['2026-10-13'], ...o,
  });

  it('expects the target unless I settle or skip, the latest answer winning', () => {
    const settle = toPlan('w', '2026-10-18', 'settle:2', null, 'answer');
    expect(expected(3, [])).toBe(3);
    expect(expected(3, [settle])).toBe(2);
    expect(expected(3, [settle, toPlan('w', 'x', 'skip', null, 'answer')])).toBe(0);
    expect(() => toPlan('w', 'x', 'other', '  ', 'answer')).toThrow(/own words|note/);
  });

  it('offers only what still fits the week', () => {
    expect(planChoices(status({})).map(c => c.id)).toEqual(['tomorrow', 'settle:2', 'skip', 'other']);
    // Sunday: no tomorrow, and nothing more to settle for.
    expect(planChoices(status({ left: 0 })).map(c => c.id)).toEqual(['skip', 'other']);
    const none = planChoices(status({ done: 0, left: 1 }));
    expect(none.map(c => c.id)).toEqual(['tomorrow', 'settle:1', 'skip', 'other']);
    expect(none.find(c => c.id === 'settle:1')!.name).toMatch(/below your minimum/);
  });

  it('reviews the week that has ended', () => {
    expect(lastFullWeek('2026-10-12')).toBe('2026-10-05'); // Monday: last week.
    expect(lastFullWeek('2026-10-18')).toBe('2026-10-12'); // Sunday: this week.
    expect(lastFullWeek('2026-10-14')).toBe('2026-10-05');
  });
});

describe('settings by mail', () => {
  const def = (k: string) => settings.find(s => s.key === k)!;
  it('turns the model’s text into the setting’s type, or says why not', () => {
    expect(coerce(def('sessions_target'), '4 sessions')).toBe(4);
    expect(coerce(def('check_time'), '7.30')).toBe('07:30');
    expect(coerce(def('review_day'), 'Sunday')).toBe('sun');
    expect(coerce(def('target_lifts'), '[{"exercise":"Deadlift","kg":100,"reps":5}]')).toEqual([{ exercise: 'Deadlift', kg: 100, reps: 5 }]);
    expect(() => coerce(def('check_time'), 'late')).toThrow(/like 22:00/);
    expect(() => coerce(def('review_day'), 'someday')).toThrow(/one of/);
  });
});
