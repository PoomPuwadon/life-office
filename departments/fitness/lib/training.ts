// Training facts worked out from workouts: which program day a workout was,
// what was left out, and lift progress as an estimated one-rep max.

import type { ExerciseData, ProgramData, ProgramDay, WorkoutData } from './lyfta';

export interface DayMatch { day: ProgramDay; missed: string[]; extra: string[] }

/**
 * Lyfta does not say which program day a workout came from, so the closest
 * day by shared exercises is taken (at least a third of that day's exercises).
 */
export function matchDay(program: ProgramData | null, w: WorkoutData): DayMatch | null {
  if (!program?.days.length) return null;
  const ids = new Set(w.exercises.map(e => e.id));
  let best: ProgramDay | null = null;
  let score = 0;
  for (const d of program.days) {
    if (!d.exercises.length) continue;
    const s = d.exercises.filter(e => ids.has(e.id)).length / d.exercises.length;
    if (s > score) { best = d; score = s; }
  }
  if (!best || score < 1 / 3) return null;
  const inDay = new Set(best.exercises.map(e => e.id));
  return {
    day: best,
    missed: best.exercises.filter(e => !ids.has(e.id)).map(e => e.name),
    extra: w.exercises.filter(e => !inDay.has(e.id)).map(e => e.name),
  };
}

/** Epley's estimate; sets above 12 reps say little about a max, so they are left out. */
export function e1rm(kg: number | null, reps: number | null): number | null {
  if (!kg || !reps || kg <= 0 || reps <= 0 || reps > 12) return null;
  return reps === 1 ? kg : kg * (1 + reps / 30);
}

export interface BestSet { kg: number; reps: number; e1rm: number }

export function bestSet(e: ExerciseData): BestSet | null {
  let best: BestSet | null = null;
  for (const s of e.sets) {
    const v = e1rm(s.kg, s.reps);
    if (v != null && (!best || v > best.e1rm)) best = { kg: s.kg!, reps: s.reps!, e1rm: v };
  }
  return best;
}

export const sameName = (a: string, b: string): boolean => {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
};

/** The best set of each exercise across workouts, by exercise name. */
export function bestByExercise(workouts: WorkoutData[]): Map<string, BestSet & { name: string }> {
  const out = new Map<string, BestSet & { name: string }>();
  for (const w of workouts) {
    for (const e of w.exercises) {
      const b = bestSet(e);
      if (!b) continue;
      const k = e.name.toLowerCase();
      const cur = out.get(k);
      if (!cur || b.e1rm > cur.e1rm) out.set(k, { ...b, name: e.name });
    }
  }
  return out;
}

export interface TargetLift { exercise: string; kg: number; reps: number }

export const kg1 = (n: number): string => `${Math.round(n * 10) / 10} kg`;
