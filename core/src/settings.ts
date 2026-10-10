// Settings: goals, limits and options, each with an effective date. A new value
// is a new row; nothing is overwritten. Some values belong to one period only
// (e.g. a month's budget limits) and never carry over.

import { z } from 'zod';
import type { SettingDef } from './contract';
import type { Ctx } from './ctx';
import { all, first, Tx } from './db';
import { bkkDay } from './time';
import { parseJson, UserError } from './util';

export type GlobalSettingDef = SettingDef & { group: 'office' | 'spending' | 'notify' | 'brief'; locked?: string };

/** Core settings. Defaults here are system defaults; personal values have none. */
export const GLOBAL_SETTINGS: GlobalSettingDef[] = [
  { group: 'office', key: 'carriers.count', label: 'Carriers', type: 'number', unit: 'carriers', min: 1, max: 10, default: 2,
    help: 'How many carriers move mail at the same time. Mail waits when all of them are busy.' },
  { group: 'office', key: 'travel.leg_seconds', label: 'Trip between HQ and a unit', type: 'number', unit: 'seconds', min: 1, max: 120, default: 12 },
  { group: 'office', key: 'travel.hq_leg_seconds', label: 'Trip inside HQ', type: 'number', unit: 'seconds', min: 1, max: 60, default: 4 },
  { group: 'office', key: 'travel.walk_seconds', label: 'Walk to or from a rest place', type: 'number', unit: 'seconds', min: 1, max: 120, default: 10 },
  { group: 'office', key: 'mail.max_wait_minutes', label: 'Report mail that waits longer than', type: 'number', unit: 'minutes', min: 1, max: 1440, default: 10,
    help: 'Mail that no carrier has picked up by then goes on the problem list.' },
  { group: 'office', key: 'jobs.deadline_hours', label: 'Jobs that can wait, wait at most', type: 'number', unit: 'hours', min: 1, max: 72, default: 12,
    help: 'After this, a job stops waiting for your PC and moves to the next provider in its agent’s list.' },
  { group: 'office', key: 'agents.language', label: 'Agents write to you in', type: 'text', default: 'English',
    help: 'Names and text from your data, such as Thai recipient names, stay as they are.' },
  { group: 'spending', key: 'spend.daily_cap_usd', label: 'Daily spend cap', type: 'money', unit: 'US dollars a day', setup: true,
    help: 'Paid model calls stop when today’s spend reaches this. It resets at midnight, Bangkok time. Until you set it, paid calls stay off.' },
  { group: 'spending', key: 'local.enabled', label: 'Use your PC first', type: 'toggle', default: false,
    locked: 'You can turn this on once the local runner exists (phase 5).',
    help: 'Agents whose list starts with your PC use it while it is on.' },
  { group: 'spending', key: 'runner.time_limit_minutes', label: 'Give your PC at most', type: 'number', unit: 'minutes per job', min: 1, max: 60, default: 10,
    help: 'A job your PC has not finished by then goes to the next provider.' },
  { group: 'notify', key: 'quiet.hours', label: 'Quiet hours', type: 'time_range',
    help: 'Pushes that fall in this window wait until it ends.' },
  { group: 'notify', key: 'quiet.urgent_breaks', label: 'Urgent mail and system notices break quiet hours', type: 'toggle', default: true },
  { group: 'brief', key: 'brief.time', label: 'Brief time', type: 'time', default: '07:00', help: 'When the daily brief reaches you, in Bangkok time.' },
  { group: 'brief', key: 'brief.request_lead_minutes', label: 'Ask units for their line', type: 'number', unit: 'minutes before the brief', min: 5, max: 600, default: 60,
    help: 'Early enough to allow for trips, walks and waiting.' },
  { group: 'brief', key: 'brief.line_lead_minutes', label: 'Lines are due', type: 'number', unit: 'minutes before the brief', min: 1, max: 300, default: 30,
    help: 'A unit that has not answered by brief time is listed as "no reply".' },
];

export const GLOBAL = 'global';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, 24-hour.');

export function valueSchema(def: SettingDef): z.ZodType {
  switch (def.type) {
    case 'number': return z.number().finite().min(def.min ?? -1e12).max(def.max ?? 1e12);
    case 'money': return z.number().finite().min(0);
    case 'text': return z.string().max(4000);
    case 'select': return z.enum((def.options ?? []) as [string, ...string[]]);
    case 'time': return time;
    case 'time_range': return z.object({ from: time, to: time }).refine(v => v.from !== v.to, 'The start and end must be different.');
    case 'toggle': return z.boolean();
    case 'list': return z.array(z.string().trim().min(1)).min(1);
    case 'table': {
      const shape: Record<string, z.ZodType> = {};
      for (const c of def.columns ?? []) shape[c.key] = c.type === 'number' ? z.number().finite() : z.string().trim().min(1);
      return z.array(z.object(shape)).min(1);
    }
  }
}

export function findDef(ctx: Ctx, scope: string, key: string): SettingDef | undefined {
  if (scope === GLOBAL) return GLOBAL_SETTINGS.find(d => d.key === key);
  return ctx.reg.settings(scope).find(d => d.key === key);
}

interface SettingRow { id: number; scope: string; key: string; value: string; effective_from: string; period: string | null; created_at: number }

export async function getSetting<T = unknown>(ctx: Ctx, scope: string, key: string, opts: { day?: string; period?: string } = {}): Promise<T | null> {
  const def = findDef(ctx, scope, key);
  const day = opts.day ?? bkkDay(ctx.now());
  let row: SettingRow | null;
  if (def?.perPeriod || opts.period) {
    const period = opts.period ?? day.slice(0, 7);
    row = await first<SettingRow>(ctx, 'SELECT * FROM settings WHERE scope = ? AND key = ? AND period = ? ORDER BY effective_from DESC, id DESC LIMIT 1', scope, key, period);
  } else {
    row = await first<SettingRow>(ctx, 'SELECT * FROM settings WHERE scope = ? AND key = ? AND period IS NULL AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1', scope, key, day);
  }
  if (row) return parseJson<T | null>(row.value, null);
  return (def?.default as T | undefined) ?? null;
}

export const getGlobal = <T = unknown>(ctx: Ctx, key: string, day?: string): Promise<T | null> => getSetting<T>(ctx, GLOBAL, key, { day });

export async function numberSetting(ctx: Ctx, key: string): Promise<number> {
  const v = await getGlobal<number>(ctx, key);
  const def = GLOBAL_SETTINGS.find(d => d.key === key);
  return typeof v === 'number' ? v : Number(def?.default ?? 0);
}

export interface SettingView {
  key: string;
  current: { id: number; value: unknown; effective_from: string } | null;
  history: { id: number; value: unknown; effective_from: string; period: string | null }[];
  scheduled: { id: number; value: unknown; effective_from: string }[];
  periods: { id: number; value: unknown; period: string }[];
}

export async function settingViews(ctx: Ctx, scope: string, defs: SettingDef[]): Promise<Record<string, SettingView>> {
  const rows = await all<SettingRow>(ctx, 'SELECT * FROM settings WHERE scope = ? ORDER BY effective_from DESC, id DESC', scope);
  const today = bkkDay(ctx.now());
  const out: Record<string, SettingView> = {};
  for (const d of defs) {
    const mine = rows.filter(r => r.key === d.key);
    const plain = mine.filter(r => r.period == null);
    const past = plain.filter(r => r.effective_from <= today);
    const cur = past[0];
    out[d.key] = {
      key: d.key,
      current: cur ? { id: cur.id, value: parseJson(cur.value, null), effective_from: cur.effective_from }
        : d.default !== undefined ? { id: 0, value: d.default, effective_from: '' } : null,
      history: past.slice(1).map(r => ({ id: r.id, value: parseJson(r.value, null), effective_from: r.effective_from, period: null })),
      scheduled: plain.filter(r => r.effective_from > today).reverse().map(r => ({ id: r.id, value: parseJson(r.value, null), effective_from: r.effective_from })),
      periods: mine.filter(r => r.period != null).map(r => ({ id: r.id, value: parseJson(r.value, null), period: r.period! })),
    };
  }
  return out;
}

export interface PutSetting {
  scope: string;
  key: string;
  value: unknown;
  effective_from?: string;
  period?: string | null;
  /** Who made the change, if not me in a client, e.g. 'agent:fitness.coach'. */
  by?: string;
}

export interface PutResult { id: number; label: string; old: unknown; new: unknown; effective_from: string }

/** Validates and stores a setting. `validate` lets callers check special scopes (agent providers). */
export async function putSetting(ctx: Ctx, p: PutSetting, schema?: z.ZodType, label?: string): Promise<PutResult> {
  const def = findDef(ctx, p.scope, p.key);
  const s = schema ?? (def ? valueSchema(def) : null);
  if (!s) throw new UserError(`There is no setting called ${p.key}.`, 404);
  if (def && 'locked' in def && (def as GlobalSettingDef).locked) throw new UserError((def as GlobalSettingDef).locked!);
  const parsed = s.safeParse(p.value);
  if (!parsed.success) throw new UserError(`${label ?? def?.label ?? p.key}: ${parsed.error.issues[0]?.message ?? 'not a valid value'}`);
  if (def?.perPeriod && !p.period) throw new UserError(`${def.label} is set month by month. Say which month.`);
  if (p.period && !/^\d{4}-\d{2}$/.test(p.period)) throw new UserError('A period is a month, YYYY-MM.');
  const today = bkkDay(ctx.now());
  const from = p.effective_from || (p.period ? `${p.period}-01` : today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new UserError('Applies from must be a date, YYYY-MM-DD.');
  const before = await getSetting(ctx, p.scope, p.key, p.period ? { period: p.period } : { day: from });
  const tx = new Tx(ctx);
  tx.run('DELETE FROM settings WHERE scope = ? AND key = ? AND effective_from = ? AND IFNULL(period, \'\') = ?', p.scope, p.key, from, p.period ?? '');
  tx.run('INSERT INTO settings (scope, key, value, effective_from, period, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    p.scope, p.key, JSON.stringify(parsed.data), from, p.period ?? null, ctx.now());
  tx.event('setting.changed', {
    scope: p.scope, key: p.key, label: label ?? def?.label ?? p.key, old: before, new: parsed.data,
    effective_from: from, period: p.period ?? null, past: from < today, ...(p.by ? { by: p.by } : {}),
  }, { unit: p.scope === GLOBAL || p.scope.startsWith('agent:') ? null : p.scope });
  await tx.commit();
  const row = await first<{ id: number }>(ctx, "SELECT id FROM settings WHERE scope = ? AND key = ? AND effective_from = ? AND IFNULL(period, '') = ? ORDER BY id DESC LIMIT 1",
    p.scope, p.key, from, p.period ?? '');
  return { id: row?.id ?? 0, label: label ?? def?.label ?? p.key, old: before, new: parsed.data, effective_from: from };
}

/** Cancels a value that has not taken effect yet. */
export async function cancelScheduled(ctx: Ctx, id: number): Promise<void> {
  const row = await first<SettingRow>(ctx, 'SELECT * FROM settings WHERE id = ?', id);
  if (!row) throw new UserError('That change no longer exists.', 404);
  if (row.period != null || row.effective_from <= bkkDay(ctx.now())) throw new UserError('That value has already taken effect, so it can’t be cancelled. Set a new value instead.');
  const def = findDef(ctx, row.scope, row.key);
  await new Tx(ctx)
    .run('DELETE FROM settings WHERE id = ?', id)
    .event('setting.changed', { scope: row.scope, key: row.key, label: def?.label ?? row.key, cancelled: parseJson(row.value, null), effective_from: row.effective_from },
      { unit: row.scope === GLOBAL || row.scope.startsWith('agent:') ? null : row.scope })
    .commit();
}
