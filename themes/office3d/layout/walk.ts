// Where people walk: routes between any two points in the building, through
// doors, along the hall and via the lift. Pure: no three.js, no API.
//
// Inside a room, a walker follows a 0.5 m grid that keeps clear of furniture
// and of rooms inside it (A*, then straightened). A room is left and entered
// through its door; a room inside another (the coach's office in the gym)
// opens into that one. Between rooms on a floor the walker uses the hall's
// middle line. Between floors it walks to the lift door, rides, and walks on
// from the lift door on the other floor.

import { propWalls } from './footprints.ts';
import { blocks, inward, roomAt, type Layout, type RoomL } from './layout.ts';

export type Pt = { x: number; z: number };
export type Pos = Pt & { floor: string };
export type WalkLeg = { kind: 'walk'; floor: string; pts: Pt[]; len: number };
export type RideLeg = { kind: 'ride'; from: string; to: string };
export type Leg = WalkLeg | RideLeg;
export type Route = Leg[];

const CELL = 0.5;
const MARGIN = 0.35;
const PAD = 0.25;

type Grid = { room: RoomL; x0: number; z0: number; nx: number; nz: number; free: Uint8Array };

export class Navigator {
  readonly layout: Layout;
  private grids = new Map<string, Grid>();

  constructor(layout: Layout) { this.layout = layout; }

  /** The route from a to b. */
  route(a: Pos, b: Pos): Route {
    if (a.floor === b.floor) return [walk(a.floor, this.sameFloor(a.floor, a, b))];
    const fa = this.liftDoor(a.floor), fb = this.liftDoor(b.floor);
    return [walk(a.floor, this.sameFloor(a.floor, a, fa)), { kind: 'ride', from: a.floor, to: b.floor }, walk(b.floor, this.sameFloor(b.floor, fb, b))];
  }

  /** The spot in the hall just outside the lift. */
  liftDoor(floor: string): Pos {
    const e = this.layout.elevator;
    return { floor, x: e.x + e.w + 0.55, z: e.z + e.d / 2 };
  }

  /** The middle of the lift car. */
  liftInside(floor: string): Pos {
    const e = this.layout.elevator;
    return { floor, x: e.x + e.w / 2, z: e.z + e.d / 2 };
  }

  /** The innermost room on this floor that holds the point, or null for the hall. */
  roomAt(floor: string, p: Pt): RoomL | null { return roomAt(this.layout, floor, p.x, p.z); }

  /** Free floor points on a floor, for wandering: the hall's middle line and every room's free cells. */
  freePoints(floor: string): Pt[] {
    const out: Pt[] = [];
    const f = this.layout.floors.find(x => x.id === floor);
    if (!f) return out;
    for (let x = 1.5; x < f.w - 1; x += 2) out.push({ x, z: f.hall.z + f.hall.d / 2 });
    for (const r of this.layout.rooms) {
      if (r.floor !== floor) continue;
      const g = this.grid(r);
      for (let i = 0; i < g.nx; i += 2) for (let k = 0; k < g.nz; k += 2) if (g.free[k * g.nx + i]) out.push(cellPt(g, i, k));
    }
    return out;
  }

  private sameFloor(floor: string, a: Pt, b: Pt): Pt[] {
    const ra = this.roomAt(floor, a), rb = this.roomAt(floor, b);
    const chain = (r: RoomL | null) => { const out: (RoomL | null)[] = []; let c = r; while (c) { out.push(c); c = this.parent(c); } out.push(null); return out; };
    const ca = chain(ra), cb = chain(rb);
    const lca = ca.find(r => cb.includes(r)) ?? null;
    const pts: Pt[] = [a];
    let cur: Pt = a;
    // Out through each door up to the shared container.
    for (const r of ca) {
      if (r === lca) break;
      const { inside, outside } = doorPts(r!);
      pts.push(...this.within(floor, r, cur, inside).slice(1), outside);
      cur = outside;
    }
    // In through each door down to b's room.
    const down = cb.slice(0, cb.indexOf(lca)).reverse();
    let container = lca;
    for (const r of down) {
      const { inside, outside } = doorPts(r!);
      pts.push(...this.within(floor, container, cur, outside).slice(1), inside);
      cur = inside;
      container = r;
    }
    pts.push(...this.within(floor, container, cur, b).slice(1));
    return dedupe(pts);
  }

  private parent(r: RoomL): RoomL | null {
    return r.inside ? this.layout.rooms.find(x => x.place === r.inside) ?? null : null;
  }

  /** A path from a to b inside one room (or along the hall when room is null). Includes both ends. */
  private within(floor: string, room: RoomL | null, a: Pt, b: Pt): Pt[] {
    if (!room) {
      // The hall: out to its middle line, along it, and in.
      const f = this.layout.floors.find(x => x.id === floor);
      const zc = f ? f.hall.z + f.hall.d / 2 : this.layout.elevator.z + this.layout.elevator.d / 2;
      return dedupe([a, { x: a.x, z: zc }, { x: b.x, z: zc }, b]);
    }
    const g = this.grid(room);
    const s = nearestFree(g, a), e = nearestFree(g, b);
    if (s < 0 || e < 0) return [a, b];
    const cells = astar(g, s, e);
    if (!cells) return [a, b];
    const pts = [a, ...cells.map(c => cellPt(g, c % g.nx, Math.floor(c / g.nx))), b];
    return straighten(g, pts);
  }


  private grid(r: RoomL): Grid {
    let g = this.grids.get(r.place);
    if (g) return g;
    const R = r.rect;
    const x0 = R.x + MARGIN, z0 = R.z + MARGIN;
    const nx = Math.max(1, Math.floor((R.w - 2 * MARGIN) / CELL) + 1), nz = Math.max(1, Math.floor((R.d - 2 * MARGIN) / CELL) + 1);
    const free = new Uint8Array(nx * nz);
    const inner = this.layout.rooms.filter(x => x.inside === r.place);
    // Walls that props build (the chief's corner office), in floor coordinates.
    const walls: [number, number, number, number][] = [];
    for (const p of r.props) {
      const c = Math.cos(p.rot), s = Math.sin(p.rot);
      for (const [x0, z0, x1, z1] of propWalls(p.type, p.size)) {
        walls.push([p.x + x0 * c + z0 * s, p.z - x0 * s + z0 * c, p.x + x1 * c + z1 * s, p.z - x1 * s + z1 * c]);
      }
    }
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * CELL, z = z0 + k * CELL;
      const inInner = inner.some(q => x > q.rect.x - PAD && x < q.rect.x + q.rect.w + PAD && z > q.rect.z - PAD && z < q.rect.z + q.rect.d + PAD);
      const inWall = walls.some(([ax, az, bx, bz]) => segDist(x, z, ax, az, bx, bz) < PAD + 0.1);
      free[k * nx + i] = inInner || inWall || r.props.some(p => blocks(p, x, z, PAD)) ? 0 : 1;
    }
    g = { room: r, x0, z0, nx, nz, free };
    this.grids.set(r.place, g);
    return g;
  }

}

/** Distance from a point to a line segment. */
function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

function walk(floor: string, pts: Pt[]): WalkLeg { return { kind: 'walk', floor, pts, len: pathLength(pts) }; }

/** The points just inside and just outside a room's door. */
export function doorPts(r: RoomL): { inside: Pt; outside: Pt } {
  const n = inward(r.door.side);
  return { inside: { x: r.door.x + n.x * 0.6, z: r.door.z + n.z * 0.6 }, outside: { x: r.door.x - n.x * 0.7, z: r.door.z - n.z * 0.7 } };
}

export function pathLength(pts: Pt[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return d;
}

/** The point `d` metres along a path, and the way it heads there (radians, 0 = +z). */
export function along(pts: Pt[], d: number): Pt & { heading: number } {
  if (pts.length === 1) return { ...pts[0], heading: 0 };
  let left = Math.max(0, d);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const seg = Math.hypot(b.x - a.x, b.z - a.z);
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    if (left <= seg || i === pts.length - 1) {
      const f = seg > 0 ? Math.min(1, left / seg) : 1;
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, heading };
    }
    left -= seg;
  }
  return { ...pts[pts.length - 1], heading: 0 };
}

function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.z - q.z) > 0.01) out.push(p);
  }
  return out;
}

function cellPt(g: Grid, i: number, k: number): Pt { return { x: g.x0 + i * CELL, z: g.z0 + k * CELL }; }

function nearestFree(g: Grid, p: Pt): number {
  const ci = Math.round((p.x - g.x0) / CELL), ck = Math.round((p.z - g.z0) / CELL);
  let best = -1, bd = Infinity;
  for (let r = 0; r < Math.max(g.nx, g.nz); r++) {
    for (let k = ck - r; k <= ck + r; k++) for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || k < 0 || i >= g.nx || k >= g.nz || !g.free[k * g.nx + i]) continue;
      const q = cellPt(g, i, k), d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < bd) { bd = d; best = k * g.nx + i; }
    }
    if (best >= 0) return best;
  }
  return best;
}

function astar(g: Grid, s: number, e: number): number[] | null {
  const n = g.nx * g.nz;
  const gs = new Float64Array(n).fill(Infinity), from = new Int32Array(n).fill(-1), closed = new Uint8Array(n);
  const ex = e % g.nx, ez = Math.floor(e / g.nx);
  const h = (c: number) => Math.hypot((c % g.nx) - ex, Math.floor(c / g.nx) - ez);
  const open: number[] = [s];
  gs[s] = 0;
  const f = new Float64Array(n).fill(Infinity);
  f[s] = h(s);
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (f[open[i]] < f[open[bi]]) bi = i;
    const c = open[bi];
    open[bi] = open[open.length - 1];
    open.pop();
    if (c === e) {
      const out = [c];
      let k = c;
      while (from[k] >= 0) { k = from[k]; out.push(k); }
      return out.reverse();
    }
    if (closed[c]) continue;
    closed[c] = 1;
    const cx = c % g.nx, cz = Math.floor(c / g.nx);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const x = cx + dx, z = cz + dz;
      if (x < 0 || z < 0 || x >= g.nx || z >= g.nz) continue;
      const nb = z * g.nx + x;
      if (!g.free[nb] || closed[nb]) continue;
      // No cutting corners past furniture.
      if (dx && dz && (!g.free[cz * g.nx + x] || !g.free[z * g.nx + cx])) continue;
      const cost = gs[c] + (dx && dz ? Math.SQRT2 : 1);
      if (cost < gs[nb]) { gs[nb] = cost; from[nb] = c; f[nb] = cost + h(nb); open.push(nb); }
    }
  }
  return null;
}

/** Whether the straight line between two points stays on free cells. */
function clear(g: Grid, a: Pt, b: Pt): boolean {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.ceil(d / (CELL / 3));
  for (let s = 1; s < steps; s++) {
    const x = a.x + ((b.x - a.x) * s) / steps, z = a.z + ((b.z - a.z) * s) / steps;
    const i = Math.round((x - g.x0) / CELL), k = Math.round((z - g.z0) / CELL);
    if (i < 0 || k < 0 || i >= g.nx || k >= g.nz || !g.free[k * g.nx + i]) return false;
  }
  return true;
}

/** Drops grid corners the walker can see past. The two ends always stay. */
function straighten(g: Grid, pts: Pt[]): Pt[] {
  if (pts.length <= 2) return pts;
  const out: Pt[] = [pts[0]];
  // The first and last points may sit in furniture (a desk chair, a treadmill): keep the step onto the grid.
  let i = 1;
  out.push(pts[1]);
  while (i < pts.length - 2) {
    let j = pts.length - 2;
    while (j > i + 1 && !clear(g, pts[i], pts[j])) j--;
    out.push(pts[j]);
    i = j;
  }
  out.push(pts[pts.length - 1]);
  return dedupe(out);
}
