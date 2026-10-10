// Lyfta's answers, turned into the coach's records. Shapes checked against the
// real API on 11 Oct 2026 (PLAN §16): numbers arrive as strings ("15.000"),
// empty values as null or "null", times as UTC with no zone
// ("2026-10-08 10:34:47"), `is_completed` is always false and `body_weight` 0,
// so both are ignored. The exercise name field is spelled "excercise_name".

import type { InputCtx, RecordRow } from '@life/core';
import { bkkDay, utcDay } from './time';

export interface SetData { kg: number | null; reps: number | null }
export interface ExerciseData { id: number; name: string; sets: SetData[] }
export interface WorkoutData { lyfta_id: number; title: string; volume: number | null; exercises: ExerciseData[] }
export interface ProgramDay { id: number; title: string; exercises: { id: number; name: string }[] }
export interface ProgramData { lyfta_id: number; title: string; days: ProgramDay[]; fetched_day: string; note: string | null }
export interface ImportState { done: boolean; next_page: number; workouts: number; done_at: number | null }

interface RawSet { weight?: unknown; reps?: unknown }
interface RawExercise { exercise_id?: unknown; excercise_name?: unknown; exercise_name?: unknown; sets?: RawSet[] }
export interface RawWorkout { id?: unknown; title?: unknown; workout_perform_date?: unknown; total_volume?: unknown; exercises?: RawExercise[] }
interface WorkoutPage { workouts?: RawWorkout[]; total_pages?: unknown; current_page?: unknown }
interface Collection { id?: unknown; title?: unknown; workout_count?: unknown; date_updated?: unknown }
interface CollectionFull { data?: { id?: unknown; title?: unknown; workouts?: { id?: unknown; title?: unknown; exercises?: RawExercise[] }[] } }

const PAGE = 100;
/** Pages of history read per minute while importing (each page is one call). */
const IMPORT_PAGES_PER_RUN = 5;

export function num(v: unknown): number | null {
  if (v == null || v === '' || v === 'null') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Lyfta's time, UTC unless it says otherwise. */
export function performedAt(v: unknown): number | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = v.trim().replace(' ', 'T');
  const ms = Date.parse(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(t) ? t : `${t}Z`);
  return Number.isFinite(ms) ? ms : null;
}

const exName = (e: RawExercise) => String(e.excercise_name ?? e.exercise_name ?? '').trim();

export function toWorkout(w: RawWorkout): { at: number; data: WorkoutData } | null {
  const id = num(w.id);
  const at = performedAt(w.workout_perform_date);
  if (id == null || at == null) return null;
  const exercises: ExerciseData[] = (w.exercises ?? []).map(e => ({
    id: num(e.exercise_id) ?? 0,
    name: exName(e),
    sets: (e.sets ?? []).map(s => ({ kg: num(s.weight), reps: num(s.reps) })).filter(s => (s.kg ?? 0) > 0 || (s.reps ?? 0) > 0),
  }));
  return { at, data: { lyfta_id: id, title: String(w.title ?? '').trim() || 'Workout', volume: num(w.total_volume), exercises } };
}

export const workoutOf = (r: RecordRow): WorkoutData => r.data as unknown as WorkoutData;

/** Saves workouts as records, once each; a workout changed in Lyfta updates its record. */
export async function saveWorkouts(ctx: InputCtx, raws: RawWorkout[]): Promise<{ added: number; updated: number }> {
  const existing = new Map((await ctx.records.list({ type: 'workout', limit: 5000 })).map(r => [workoutOf(r).lyfta_id, r]));
  let added = 0;
  let updated = 0;
  for (const raw of raws) {
    const w = toWorkout(raw);
    if (!w) continue;
    const ex = existing.get(w.data.lyfta_id);
    const data = w.data as unknown as Record<string, unknown>;
    if (!ex) {
      await ctx.records.add({ type: 'workout', data, occurredAt: w.at, source: 'lyfta', key: `lyfta:${w.data.lyfta_id}` });
      added++;
    } else if (JSON.stringify(ex.data) !== JSON.stringify(data) || ex.occurred_at !== w.at) {
      await ctx.records.update(ex.id, { ...data, occurred_at: w.at });
      updated++;
    }
  }
  return { added, updated };
}

async function importState(ctx: InputCtx): Promise<{ id: string | null; s: ImportState }> {
  const r = (await ctx.records.list({ type: 'lyfta_import', limit: 1 }))[0];
  return r ? { id: r.id, s: r.data as unknown as ImportState } : { id: null, s: { done: false, next_page: 1, workouts: 0, done_at: null } };
}

async function putImportState(ctx: InputCtx, id: string | null, s: ImportState): Promise<void> {
  const data = s as unknown as Record<string, unknown>;
  if (id) await ctx.records.update(id, data);
  else await ctx.records.add({ type: 'lyfta_import', data, source: 'lyfta', key: 'lyfta-import' });
}

/** The first run: every workout I have logged, a few pages a minute. Returns true once done. */
async function importHistory(ctx: InputCtx): Promise<boolean> {
  const { id, s } = await importState(ctx);
  let page = s.next_page;
  let count = s.workouts;
  for (let i = 0; i < IMPORT_PAGES_PER_RUN; i++) {
    const res = await ctx.services.get<WorkoutPage>('lyfta', '/api/v1/workouts', { limit: PAGE, page });
    const list = res.workouts ?? [];
    await saveWorkouts(ctx, list);
    count += list.length;
    const total = num(res.total_pages) ?? 0;
    if (!list.length || page >= total) {
      await putImportState(ctx, id, { done: true, next_page: page + 1, workouts: count, done_at: ctx.now().getTime() });
      await ctx.send({
        to: 'me', kind: 'message', name: 'lyfta_import', subject: `Imported ${count} workout${count === 1 ? '' : 's'} from Lyfta`,
        body: `Your Lyfta history is in: ${count} workout${count === 1 ? '' : 's'}. From now on the coach checks Lyfta for new ones every few minutes (the "Check Lyfta every" setting). It only reads; nothing is ever written to Lyfta.`,
        key: 'lyfta-import',
      });
      return true;
    }
    page++;
  }
  await putImportState(ctx, id, { done: false, next_page: page, workouts: count, done_at: null });
  return false;
}

/** New or changed workouts from the last few days (UTC days, so a margin either side). */
async function pullRecent(ctx: InputCtx): Promise<void> {
  const now = ctx.now().getTime();
  const res = await ctx.services.get<WorkoutPage>('lyfta', '/api/v1/workouts', { from: utcDay(now - 3 * 86400_000), to: utcDay(now + 86400_000), limit: PAGE });
  await saveWorkouts(ctx, res.workouts ?? []);
}

export const programOf = (r: RecordRow | undefined): ProgramData | null => (r ? r.data as unknown as ProgramData : null);

/** The program I follow: the one named in the `program` setting, else my one program with workouts in it. Read once a day. */
async function refreshProgram(ctx: InputCtx): Promise<void> {
  const today = ctx.today();
  const cur = (await ctx.records.list({ type: 'program', limit: 1 }))[0];
  const named = ((await ctx.setting<string>('program')) ?? '').trim();
  const known = programOf(cur);
  if (known && known.fetched_day === today && (!named || known.title.toLowerCase() === named.toLowerCase())) return;

  const list = ((await ctx.services.get<{ collections?: Collection[] }>('lyfta', '/api/v1/collections', { limit: 50 })).collections ?? [])
    .filter(c => (num(c.workout_count) ?? 0) > 0);
  let pick: Collection | undefined;
  let note: string | null = null;
  if (named) {
    pick = list.find(c => String(c.title ?? '').trim().toLowerCase() === named.toLowerCase());
    if (!pick) note = `No Lyfta program is called "${named}". Programs with workouts: ${list.map(c => String(c.title)).join(', ') || 'none'}.`;
  } else if (list.length === 1) {
    pick = list[0];
  } else if (list.length > 1) {
    pick = [...list].sort((a, b) => String(b.date_updated ?? '').localeCompare(String(a.date_updated ?? '')))[0];
    note = `You have ${list.length} programs; using the most recently changed one. Set "Lyfta program" to choose.`;
  } else {
    note = 'Lyfta has no program with workouts in it.';
  }
  let data: ProgramData = { lyfta_id: 0, title: '', days: [], fetched_day: today, note };
  if (pick) {
    const full = await ctx.services.get<CollectionFull>('lyfta', `/api/v1/collections/${num(pick.id)}`, { view: 'full' });
    data = {
      lyfta_id: num(pick.id) ?? 0, title: String(full.data?.title ?? pick.title ?? '').trim(), fetched_day: today, note,
      days: (full.data?.workouts ?? []).map(w => ({
        id: num(w.id) ?? 0, title: String(w.title ?? '').trim(),
        exercises: (w.exercises ?? []).map(e => ({ id: num(e.exercise_id) ?? 0, name: exName(e) })),
      })),
    };
  }
  if (cur) await ctx.records.update(cur.id, data as unknown as Record<string, unknown>);
  else await ctx.records.add({ type: 'program', data: data as unknown as Record<string, unknown>, source: 'lyfta', key: 'program' });
}

/**
 * The trigger: a minute tick that imports history first, then checks for new
 * workouts every `poll_minutes`. It never calls an agent; workouts are saved
 * directly. Nothing happens until the key is set, and never in demo mode.
 */
export async function syncLyfta(ctx: InputCtx): Promise<void> {
  const st = await ctx.services.status('lyfta');
  if (!st.ready) return;
  const { s } = await importState(ctx);
  if (!s.done) {
    if (await importHistory(ctx)) await refreshProgram(ctx);
    return;
  }
  const every = (await ctx.setting<number>('poll_minutes')) ?? 15;
  const now = ctx.now().getTime();
  if (st.last_call && now - st.last_call < every * 60_000 - 20_000) return;
  await pullRecent(ctx);
  await refreshProgram(ctx);
}

/** Workouts between two Bangkok days, oldest first. */
export async function workoutsBetween(ctx: { records: InputCtx['records'] }, from: string, to: string): Promise<RecordRow[]> {
  return (await ctx.records.list({ type: 'workout', from, to, limit: 5000 })).sort((a, b) => a.occurred_at - b.occurred_at);
}

/** Days with a workout. A session is a day trained, however many workouts it had. */
export const trainingDays = (rows: RecordRow[]): Set<string> => new Set(rows.map(r => r.day ?? bkkDay(r.occurred_at)));
