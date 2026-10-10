// Outside services a unit reads from, declared in its department.yaml
// (`services:`). Only GET exists, so a unit can never change anything there.
// The core adds the key (a Worker secret the unit never sees), stays inside
// the declared limits, and remembers how the last call went. Demo mode never
// calls out. Tests hand in canned answers with setFakeService.

import type { ServiceStatus, UnitServices } from './contract';
import type { Ctx } from './ctx';
import { getState, setState } from './db';
import type { ServiceDef } from './registry/types';
import { bkkDay } from './time';
import { UserError } from './util';

const TIMEOUT_MS = 20_000;

type Fake = (url: URL) => unknown;
const fakes = new Map<string, Fake>();

/** Tests only: answer a unit's calls to a service with canned JSON (throw to simulate a failure). */
export function setFakeService(unit: string, service: string, fn: Fake | null): void {
  if (fn) fakes.set(`${unit}:${service}`, fn);
  else fakes.delete(`${unit}:${service}`);
}

const stateKey = (unit: string, id: string, part: string) => `service:${unit}.${id}:${part}`;

function find(ctx: Ctx, unit: string, id: string): ServiceDef {
  const s = ctx.reg.services(unit).find(x => x.id === id);
  if (!s) throw new UserError(`This unit has no service called "${id}" in its department.yaml.`);
  return s;
}

function secretOf(ctx: Ctx, s: ServiceDef): string | null {
  const v = (ctx.env as unknown as Record<string, unknown>)[s.secret];
  return typeof v === 'string' && v ? v : null;
}

/** A counter that starts again when its window ("day" or "minute") changes. Stored as "<window>|<count>". */
async function bump(ctx: Ctx, key: string, window: string): Promise<number> {
  const raw = await getState(ctx, key);
  const [w, n] = (raw ?? '').split('|');
  const count = (w === window ? Number(n) || 0 : 0) + 1;
  await setState(ctx, key, `${window}|${count}`);
  return count;
}

async function count(ctx: Ctx, key: string, window: string): Promise<number> {
  const [w, n] = ((await getState(ctx, key)) ?? '').split('|');
  return w === window ? Number(n) || 0 : 0;
}

export async function serviceStatus(ctx: Ctx, unit: string, id: string): Promise<ServiceStatus> {
  const s = find(ctx, unit, id);
  const fake = fakes.has(`${unit}:${id}`);
  const err = await getState(ctx, stateKey(unit, id, 'last_error'));
  return {
    ready: ctx.source === 'live' && (fake || !!secretOf(ctx, s)),
    last_call: Number(await getState(ctx, stateKey(unit, id, 'last_call'))) || null,
    last_ok: Number(await getState(ctx, stateKey(unit, id, 'last_ok'))) || null,
    last_error: err || null,
    calls_today: await count(ctx, stateKey(unit, id, 'day'), bkkDay(ctx.now())),
    per_day: s.per_day ?? null,
  };
}

export async function serviceGet(ctx: Ctx, unit: string, id: string, path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<unknown> {
  const s = find(ctx, unit, id);
  if (ctx.source !== 'live') throw new UserError('DEMO: outside services are off in demo mode.');
  const url = new URL(path, s.base);
  if (url.origin !== new URL(s.base).origin) throw new UserError(`A call to ${id} must stay on ${s.base}.`);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));

  const fake = fakes.get(`${unit}:${id}`);
  const key = secretOf(ctx, s);
  if (!fake && !key) throw new UserError(`The ${id} key (${s.secret}) is not set. Set it with: npx wrangler secret put ${s.secret}`);

  const now = ctx.now();
  const minute = String(Math.floor(now / 60_000));
  const day = bkkDay(now);
  if (s.per_minute && (await count(ctx, stateKey(unit, id, 'minute'), minute)) >= s.per_minute) {
    throw new UserError(`${id}: the limit of ${s.per_minute} calls a minute is reached. Try again in a minute.`);
  }
  if (s.per_day && (await count(ctx, stateKey(unit, id, 'day'), day)) >= s.per_day) {
    throw new UserError(`${id}: the limit of ${s.per_day} calls a day is reached. Calls start again tomorrow.`);
  }
  await bump(ctx, stateKey(unit, id, 'minute'), minute);
  await bump(ctx, stateKey(unit, id, 'day'), day);
  await setState(ctx, stateKey(unit, id, 'last_call'), String(now));

  const fail = async (msg: string): Promise<never> => {
    await setState(ctx, stateKey(unit, id, 'last_error'), `${new Date(now).toISOString()} ${msg}`);
    throw new UserError(msg);
  };
  let body: unknown;
  if (fake) {
    try { body = structuredClone(fake(url)); } catch (e) { return fail(`${id}: ${e instanceof Error ? e.message : e}`); }
  } else {
    let res: Response;
    try {
      res = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      return fail(`${id} could not be reached: ${e instanceof Error ? e.message : e}`);
    }
    if (res.status === 401 || res.status === 403) return fail(`${id} refused the key (${res.status}). Check ${s.secret}.`);
    if (res.status === 429) return fail(`${id} says too many requests (429).`);
    if (!res.ok) return fail(`${id} answered ${res.status} for ${url.pathname}.`);
    try { body = await res.json(); } catch { return fail(`${id} did not answer with JSON for ${url.pathname}.`); }
  }
  await setState(ctx, stateKey(unit, id, 'last_ok'), String(now));
  await setState(ctx, stateKey(unit, id, 'last_error'), '');
  return body;
}

export function unitServices(ctx: Ctx, unit: string): UnitServices {
  return {
    get: <T>(service: string, path: string, query?: Record<string, string | number | boolean | undefined>) => serviceGet(ctx, unit, service, path, query) as Promise<T>,
    status: service => serviceStatus(ctx, unit, service),
  };
}

/** Every declared service, for the admin panel: whose it is, its secret's name, and whether that is set. */
export function serviceSecrets(ctx: Ctx): { unit: string; unit_name: string; service: string; secret: string; set: boolean }[] {
  return ctx.reg.units.flatMap(u => ctx.reg.services(u.id).map(s => ({ unit: u.id, unit_name: u.name, service: s.id, secret: s.secret, set: !!secretOf(ctx, s) })));
}
