// A layout input shaped like today's GET /api/state, shared by the tests.

import { readFileSync } from 'node:fs';
import type { LayoutInput } from '../layout/layout.ts';
import type { Manifest } from '../layout/manifest.ts';
import type { Unit } from '../model.ts';

export const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as Manifest;

export const unit = (id: string, extra: Partial<Unit> = {}): Unit => ({
  id, name: id, color: '#123456', description: '', parent: null, has_tray: true, agents: [`${id}.a`],
  board: 'none', is_hq: false, forms: [], ...extra,
});

/** Places, units, trays and agents shaped like today's GET /api/state. */
export function today(extraUnits: string[] = [], extraRest: string[] = []): LayoutInput {
  const ids = ['finance', 'education', 'extracurricular', 'fitness', 'nutrition', ...extraUnits];
  const units = [unit('hq', { is_hq: true, agents: ['hq.chief'] }), ...ids.map(id => unit(id)), unit('health', { has_tray: false, agents: [] })];
  const places = [
    { id: 'hq', label: 'HQ', kind: 'hq' },
    { id: 'archive', label: 'Knowledge and history', kind: 'archive' },
    { id: 'lounge', label: 'Lounge', kind: 'rest' },
    { id: 'gym', label: 'Gym', kind: 'rest' },
    ...extraRest.map(id => ({ id, label: id, kind: 'rest' })),
    ...ids.map(id => ({ id: `unit:${id}`, label: id, kind: 'unit_home', unit: id })),
  ];
  const trays = [{ id: 'hq:me', place: 'hq' }, { id: 'hq:chief', place: 'hq' }, ...ids.map(id => ({ id: `unit:${id}`, place: `unit:${id}` }))];
  const agents = [{ id: 'hq.chief', home: 'hq' }, ...ids.map(id => ({ id: `${id}.a`, home: `unit:${id}` }))];
  return { places, units, trays, agents };
}

