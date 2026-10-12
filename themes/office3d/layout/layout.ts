// Turns the manifest plus the places, units, trays and agents from the API
// into floors, rooms, props, stations and tray spots in metres. Pure: no
// three.js, no API. The scene and the panels both read the result.
//
// Every floor shares one origin. Rooms sit on a grid of cells; a hall runs
// between the two rows (or in front of a single row) and leads west to the
// glass elevator, which is in the same spot on every floor. A floor may have
// deeper rows than the rest: its first row then reaches further back (to
// negative z), so its hall and the lift still line up with the other floors.

import { footprint, WALKABLE } from './footprints.ts';
import type { AgentLook, FloorSpec, Manifest, PlaceLook, PlaceSpec, PropSpec, Side, WallKind } from './manifest.ts';
import type { Place, Tray, Unit } from '../model.ts';

export type Rect = { x: number; z: number; w: number; d: number };
/** A point on a floor, and which way someone there faces (radians, 0 = +z). */
export type Spot = { x: number; z: number; rot: number };
export type PropL = {
  type: string; x: number; z: number; y: number; rot: number; size: [number, number] | null;
  color: string | null; station: boolean; tray: string | null; screen: string | null; finish: string | null;
};
export type Door = { side: Side; x: number; z: number; width: number };
export type RoomL = {
  place: string;
  kind: string;
  unit: string | null;
  label: string;
  color: string;
  floor: string;
  rect: Rect;
  inside: string | null;
  finish: string;
  /** The wall on each side of the room. */
  sides: Record<Side, WallKind>;
  /** A thin light in the room's colour along its back wall. */
  glow: boolean;
  border: string | null;
  door: Door;
  props: PropL[];
  /** One per desk, in order. */
  stations: Spot[];
  work: string;
  rest: string[];
  /** False when the manifest did not name this place (it went to an overflow floor). */
  known: boolean;
};
export type FloorL = {
  id: string; label: string; index: number; y: number; cols: number; rows: number;
  /** The floor spans x 0..w and z z0..z0+d. */
  w: number; d: number; z0: number; hall: Rect; finish: string; overflow: boolean;
  /** The angle home view leans towards, radians. */
  view: { az: number; el: number };
};
/** A unit shown on HQ's screens. */
export type Department = { id: string; name: string; color: string };
export type Layout = {
  floors: FloorL[];
  rooms: RoomL[];
  elevator: Rect;
  wallHeight: number;
  floorHeight: number;
  /** Where each tray stands (y: how high its base is), and where a carrier stops to use it. */
  trays: Record<string, { place: string; prop: Spot; stop: Spot; y: number }>;
  /** Each agent's desk spot, by agent id. */
  stations: Record<string, { place: string; spot: Spot }>;
  /** Free spots in each rest place where a resting agent can stand, clear of furniture. */
  restSpots: Record<string, Spot[]>;
  /** Where idle carriers wait at HQ, in a row just inside its door. */
  dock: { place: string; spots: Spot[] };
  /** How each unit's agents look (the manifest's look, or the default), and its colour. */
  looks: Record<string, { look: AgentLook; color: string }>;
  /** Every unit with a tray except HQ, in the API's order. */
  departments: Department[];
};

export type LayoutInput = {
  places: Place[];
  units: Unit[];
  trays: Pick<Tray, 'id' | 'place'>[];
  agents: { id: string; home: string }[];
};

const DOOR_WIDTH = 1.4;
const DEG = Math.PI / 180;
/** Wall thickness. Walls stand just inside a room's rectangle. */
export const WALL_T = 0.18;
const FACING: Record<Side, number> = { n: 0, s: 180, w: 90, e: -90 };

export function buildLayout(m: Manifest, input: LayoutInput): Layout {
  const { w: cw, d: cd } = m.cell;
  // The hall starts here on every floor, so the lift lines up.
  const hallZ = cd;
  const depth = (f: FloorSpec) => f.row_depth ?? cd;
  const width = (f: FloorSpec) => f.col_width ?? cw;
  // Rooms never cross the hall, so a room in the second row is pushed back by it.
  const floorRect = (f: FloorSpec, rect: [number, number, number, number]): Rect => {
    const [c, r, w, h] = rect;
    const rd = depth(f);
    const colW = width(f);
    return { x: c * colW, z: hallZ - rd + r * rd + (f.rows === 2 && r >= 1 - 1e-9 ? m.hall : 0), w: w * colW, d: h * rd };
  };

  const floorSpecs = [...m.floors];
  const placed = new Map<string, { floor: string; rows: number; spec: PlaceSpec | null; rect: Rect }>();

  // Places the manifest knows, if they still exist.
  const existing = new Set(input.places.map(p => p.id));
  for (const [id, spec] of Object.entries(m.places)) {
    if (!existing.has(id)) continue;
    const f = floorSpecs.find(x => x.id === spec.floor)!;
    placed.set(id, { floor: f.id, rows: f.rows, spec, rect: floorRect(f, spec.rect) });
  }

  // Everything else goes to overflow floors, one cell each, row by row.
  const o = m.defaults.overflow;
  let annex = 0, cell = o.cols * o.rows;
  for (const p of input.places) {
    if (placed.has(p.id)) continue;
    if (cell >= o.cols * o.rows) {
      annex++;
      cell = 0;
      floorSpecs.push({ id: `overflow-${annex}`, label: annex === 1 ? o.label : `${o.label} ${annex}`, cols: o.cols, rows: o.rows, finish: o.finish });
    }
    const c = cell % o.cols, r = Math.floor(cell / o.cols);
    cell++;
    placed.set(p.id, { floor: `overflow-${annex}`, rows: o.rows, spec: null, rect: floorRect(floorSpecs[floorSpecs.length - 1], [c, r, 1, 1]) });
  }

  const n = floorSpecs.length;
  const floors: FloorL[] = floorSpecs.map((f, i) => ({
    id: f.id, label: f.label, index: i, y: (n - 1 - i) * m.floor_height, cols: f.cols, rows: f.rows,
    w: f.cols * width(f), d: f.rows * depth(f) + m.hall, z0: hallZ - depth(f), hall: { x: 0, z: hallZ, w: f.cols * width(f), d: m.hall },
    finish: f.finish, overflow: f.id.startsWith('overflow-'),
    view: { az: (f.view?.az ?? 45) * DEG, el: (f.view?.el ?? 35) * DEG },
  }));

  const unitById = new Map(input.units.map(u => [u.id, u]));
  const agentsAt = new Map<string, string[]>();
  for (const a of [...input.agents].sort((x, y) => x.id.localeCompare(y.id))) {
    agentsAt.set(a.home, [...(agentsAt.get(a.home) ?? []), a.id]);
  }

  const rooms: RoomL[] = [];
  const trays: Layout['trays'] = {};
  const stations: Layout['stations'] = {};

  for (const p of input.places) {
    const at = placed.get(p.id)!;
    const kindLook: PlaceLook = m.defaults.kinds[p.kind] ?? m.defaults.kinds.unit_home ?? {};
    const look: PlaceLook = { ...kindLook, ...(at.spec ?? {}) };
    const unit = p.unit ? unitById.get(p.unit) ?? null : null;
    const hqUnit = p.kind === 'hq' ? input.units.find(u => u.is_hq) ?? null : null;
    const rect = at.rect;
    const inside = at.spec?.inside && placed.has(at.spec.inside) ? at.spec.inside : null;
    const door = makeDoor(rect, look.door ?? (inside ? 'w' : rect.z >= hallZ + m.hall - 1e-6 && at.rows === 2 ? 'n' : 's'));

    const props: PropL[] = [];
    const specs = look.props ?? [];
    const auto = specs.filter(s => typeof s === 'string' || (!s.at && !s.wall));
    let autoIndex = 0;
    for (const s of specs) {
      const ps = typeof s === 'string' ? { type: s } : s;
      let fx: number, fz: number, rot: number;
      if (ps.wall) {
        // Flush against the wall: its back on the wall's inner face.
        rot = (ps.rot ?? FACING[ps.wall]) * DEG;
        const half = footprint(ps.type, ps.size ?? null)[1] / 2 + WALL_T + 0.01;
        const along = ps.at ?? [0.5, 0.5];
        fx = ps.wall === 'w' ? half / rect.w : ps.wall === 'e' ? 1 - half / rect.w : along[0];
        fz = ps.wall === 'n' ? half / rect.d : ps.wall === 's' ? 1 - half / rect.d : along[1];
      } else if (ps.at) {
        [fx, fz] = ps.at;
        rot = (ps.rot ?? 0) * DEG;
      } else {
        // Along the wall away from the door, spread evenly.
        fx = (autoIndex + 1) / (auto.length + 1);
        fz = door.side === 'n' ? 0.8 : 0.2;
        rot = ps.rot != null ? ps.rot * DEG : door.side === 'n' ? Math.PI : 0;
        autoIndex++;
      }
      props.push(resolveProp(ps, rect, fx, fz, rot, unit?.color ?? null));
    }

    // Enough desks for every agent who works here.
    const workers = agentsAt.get(p.id) ?? [];
    let desks = props.filter(x => x.station);
    for (let k = desks.length; k < workers.length; k++) {
      props.push(resolveProp({ type: 'desk', station: true }, rect, 0.2 + 0.25 * (k % 4), 0.45 + 0.25 * Math.floor(k / 4), 0, unit?.color ?? null));
    }
    desks = props.filter(x => x.station);
    const roomStations = desks.map(stationSpot);
    workers.forEach((id, i) => { stations[id] = { place: p.id, spot: roomStations[i] }; });

    // A tray for each tray that lives here, near the door when the manifest gives none.
    for (const t of input.trays.filter(x => x.place === p.id)) {
      let prop = props.find(x => x.tray === t.id);
      if (!prop) {
        const slot = props.filter(x => x.type === 'tray').length;
        const s = trayNearDoor(rect, door, slot);
        prop = { type: 'tray', x: s.x, z: s.z, y: 0, rot: s.rot, size: null, color: unit?.color ?? null, station: false, tray: t.id, screen: null, finish: null };
        props.push(prop);
      }
      trays[t.id] = { place: p.id, prop: { x: prop.x, z: prop.z, rot: prop.rot }, stop: inFront(prop, 0.75), y: prop.y };
    }

    rooms.push({
      place: p.id,
      kind: p.kind,
      unit: unit?.id ?? hqUnit?.id ?? null,
      label: look.label ?? p.label,
      color: unit?.color ?? look.color ?? '#8A94A6',
      floor: at.floor,
      rect,
      inside,
      finish: look.finish ?? floors.find(f => f.id === at.floor)!.finish,
      sides: {
        n: look.sides?.n ?? look.walls ?? 'solid', e: look.sides?.e ?? look.walls ?? 'solid',
        s: look.sides?.s ?? look.walls ?? 'solid', w: look.sides?.w ?? look.walls ?? 'solid',
      },
      glow: !!look.glow,
      border: look.border ?? null,
      door,
      props,
      stations: roomStations,
      work: look.work ?? 'type',
      rest: look.rest ?? [],
      known: at.spec != null,
    });
  }

  return {
    floors,
    rooms,
    elevator: { x: -m.hall, z: hallZ, w: m.hall, d: m.hall },
    wallHeight: m.wall_height,
    floorHeight: m.floor_height,
    trays,
    stations,
    departments: input.units.filter(u => u.has_tray && !u.is_hq).map(u => ({ id: u.id, name: u.name, color: u.color })),
    restSpots: Object.fromEntries(rooms.filter(r => r.kind === 'rest').map(r => [r.place, freeSpots(r, rooms)])),
    dock: dockFor(rooms.find(r => r.kind === 'hq') ?? null),
    looks: Object.fromEntries(input.units.map(u => [u.id, { look: m.agents[u.id] ?? m.defaults.agent, color: u.color }])),
  };
}

function resolveProp(ps: Exclude<PropSpec, string>, rect: Rect, fx: number, fz: number, rot: number, unitColor: string | null): PropL {
  return {
    type: ps.type,
    x: rect.x + fx * rect.w,
    z: rect.z + fz * rect.d,
    y: ps.y ?? 0,
    rot,
    size: ps.size ?? null,
    color: ps.color === 'unit' ? unitColor : ps.color ?? null,
    station: !!ps.station,
    tray: ps.tray ?? null,
    screen: ps.screen ?? null,
    finish: ps.finish ?? null,
  };
}

function makeDoor(r: Rect, side: Side): Door {
  switch (side) {
    case 'n': return { side, x: r.x + r.w / 2, z: r.z, width: DOOR_WIDTH };
    case 's': return { side, x: r.x + r.w / 2, z: r.z + r.d, width: DOOR_WIDTH };
    case 'w': return { side, x: r.x, z: r.z + r.d / 2, width: DOOR_WIDTH };
    case 'e': return { side, x: r.x + r.w, z: r.z + r.d / 2, width: DOOR_WIDTH };
  }
}

/** The direction a door opens into the room. */
export function inward(side: Side): { x: number; z: number } {
  return side === 'n' ? { x: 0, z: 1 } : side === 's' ? { x: 0, z: -1 } : side === 'w' ? { x: 1, z: 0 } : { x: -1, z: 0 };
}

/** A point `dist` metres in front of a prop, facing it. */
function inFront(p: { x: number; z: number; rot: number }, dist: number): Spot {
  return { x: p.x + Math.sin(p.rot) * dist, z: p.z + Math.cos(p.rot) * dist, rot: p.rot + Math.PI };
}

/** Where the agent sits at a desk: in front of it, facing it. */
function stationSpot(p: PropL): Spot { return inFront(p, 0.85); }

function trayNearDoor(r: Rect, door: Door, slot: number): Spot {
  const into = inward(door.side);
  const along = { x: Math.abs(into.z), z: Math.abs(into.x) };
  const off = 1.7 + slot * 1.1;
  const x = Math.min(Math.max(door.x + into.x * 1.0 + along.x * off, r.x + 0.6), r.x + r.w - 0.6);
  const z = Math.min(Math.max(door.z + into.z * 1.0 + along.z * off, r.z + 0.6), r.z + r.d - 0.6);
  // Faces away from the wall the door is in, so a carrier coming in meets its front.
  return { x, z, rot: Math.atan2(into.x, into.z) };
}

/** Splits the departments over n screens in order, as evenly as possible, so every one appears. */
export function shareOut<T>(items: T[], n: number): T[][] {
  const out: T[][] = Array.from({ length: Math.max(0, n) }, () => []);
  items.forEach((d, i) => { out[Math.floor((i * n) / items.length)]?.push(d); });
  return out;
}

/**
 * Spots on a 1 m grid inside a room, at least 0.7 m from its walls, outside
 * every piece of furniture (with 0.35 m to spare) and outside any room inside
 * it. Each faces the room's middle. Spread out by a fixed shuffle, so the
 * first few are far apart.
 */
export function freeSpots(r: RoomL, rooms: RoomL[]): Spot[] {
  const R = r.rect, margin = 0.7, pad = 0.35;
  const inner = rooms.filter(x => x.inside === r.place);
  const cx = R.x + R.w / 2, cz = R.z + R.d / 2;
  const out: Spot[] = [];
  for (let x = R.x + margin; x <= R.x + R.w - margin + 1e-9; x += 1) {
    for (let z = R.z + margin; z <= R.z + R.d - margin + 1e-9; z += 1) {
      if (inner.some(i => x > i.rect.x - pad && x < i.rect.x + i.rect.w + pad && z > i.rect.z - pad && z < i.rect.z + i.rect.d + pad)) continue;
      if (r.props.some(p => blocks(p, x, z, pad))) continue;
      out.push({ x, z, rot: Math.atan2(cx - x, cz - z) });
    }
  }
  // A fixed spread: step through the list by a stride that shares no factor with its length.
  const n = out.length;
  if (n < 3) return out;
  let stride = Math.max(1, Math.round(n * 0.38));
  while (gcd(stride, n) !== 1) stride++;
  return out.map((_, i) => out[(i * stride) % n]);
}

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }

/** Whether a prop takes up this floor point (with some room to spare). */
export function blocks(p: PropL, x: number, z: number, pad: number): boolean {
  if (WALKABLE.has(p.type)) return false;
  const [w, d] = footprint(p.type, p.size);
  const dx = x - p.x, dz = z - p.z, c = Math.cos(p.rot), s = Math.sin(p.rot);
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  return Math.abs(lx) < w / 2 + pad && Math.abs(lz) < d / 2 + pad;
}

/** A row of spots just inside HQ's door, facing into the room, for idle carriers. */
function dockFor(hq: RoomL | null): Layout['dock'] {
  if (!hq) return { place: 'hq', spots: [] };
  const into = inward(hq.door.side);
  const along = { x: Math.abs(into.z), z: Math.abs(into.x) };
  const spots: Spot[] = [];
  for (let i = 0; i < 8; i++) {
    const off = (i % 2 ? 1 : -1) * (1.6 + Math.floor(i / 2) * 1.0);
    spots.push({ x: hq.door.x + into.x * 1.2 + along.x * off, z: hq.door.z + into.z * 1.2 + along.z * off, rot: Math.atan2(into.x, into.z) });
  }
  return { place: hq.place, spots };
}

/** Floor-local centre of a room. */
export function roomCentre(r: RoomL): { x: number; z: number } { return { x: r.rect.x + r.rect.w / 2, z: r.rect.z + r.rect.d / 2 }; }

export function floorOf(l: Layout, id: string): FloorL | undefined { return l.floors.find(f => f.id === id); }
export function roomOf(l: Layout, place: string): RoomL | undefined { return l.rooms.find(r => r.place === place); }

/** The innermost room on a floor that holds this point (a room inside another wins), or null for the hall. */
export function roomAt(l: Pick<Layout, 'rooms'>, floor: string, x: number, z: number): RoomL | null {
  let best: RoomL | null = null;
  for (const r of l.rooms) {
    if (r.floor !== floor) continue;
    const R = r.rect;
    if (x < R.x || x > R.x + R.w || z < R.z || z > R.z + R.d) continue;
    if (!best || r.inside === best.place) best = r;
  }
  return best;
}
