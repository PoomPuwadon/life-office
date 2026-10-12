// Camera maths for a narrow-angle perspective view from above at an angle.
// Pure, so the auto-fit can be tested without a browser.
//
// The angle `az` turns the camera around the building (0 looks from +z, a
// quarter turn looks from +x); `el` is how far it looks down. Both radians.
// `fov` is the vertical field of view.

import { SCREEN_WALL_BASE } from './footprints.ts';

export type Vec3 = [number, number, number];
export type Box = { min: Vec3; max: Vec3 };
export type Insets = { top: number; right: number; bottom: number; left: number };
export type Pose = { az: number; el: number; dist: number; target: Vec3 };

export const DEG = Math.PI / 180;
export const FOV = 30 * DEG;

/** Screen axes in world space: right, up, and the direction towards the camera. */
export function axes(az: number, el: number): { right: Vec3; up: Vec3; back: Vec3 } {
  const sa = Math.sin(az), ca = Math.cos(az), se = Math.sin(el), ce = Math.cos(el);
  return {
    right: [ca, 0, -sa],
    up: [-se * sa, ce, -se * ca],
    back: [sa * ce, se, ca * ce],
  };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

export function corners(b: Box): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

/** Where a world point lands on a vw × vh screen, in CSS pixels from the top left. */
export function project(p: Vec3, pose: Pose, vw: number, vh: number, fov = FOV): { x: number; y: number } {
  const { right, up, back } = axes(pose.az, pose.el);
  const cam = add(pose.target, back, pose.dist);
  const d: Vec3 = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
  const depth = Math.max(1e-3, -dot(d, back));
  const t = Math.tan(fov / 2);
  return {
    x: vw / 2 + (dot(d, right) / (depth * t * (vw / vh))) * (vw / 2),
    y: vh / 2 - (dot(d, up) / (depth * t)) * (vh / 2),
  };
}

/**
 * Distance and target that fit the box into the part of the screen the panels
 * leave free. Starts from a flat estimate, then corrects for perspective.
 */
export function fit(b: Box, az: number, el: number, vw: number, vh: number, insets: Insets, fov = FOV, margin = 1.05): Pose {
  const availW = Math.max(40, vw - insets.left - insets.right);
  const availH = Math.max(40, vh - insets.top - insets.bottom);
  const ax = insets.left + availW / 2, ay = insets.top + availH / 2;
  const { right, up } = axes(az, el);
  const c: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const pts = corners(b);

  // Flat estimate: how big the box is across and up the screen.
  let w = 0, h = 0;
  for (const p of pts) {
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    w = Math.max(w, Math.abs(dot(d, right)) * 2);
    h = Math.max(h, Math.abs(dot(d, up)) * 2);
  }
  const t = Math.tan(fov / 2);
  const pose: Pose = { az, el, dist: (vh * Math.max(w / availW, h / availH) * margin) / (2 * t), target: c };

  for (let i = 0; i < 12; i++) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      const s = project(p, pose, vw, vh, fov);
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
    }
    // Move the box's screen centre to the middle of the free area…
    const wpp = (2 * pose.dist * t) / vh;
    pose.target = add(add(pose.target, right, ((minX + maxX) / 2 - ax) * wpp), up, -((minY + maxY) / 2 - ay) * wpp);
    // …and scale the distance so it just fits.
    const k = Math.max((maxX - minX) / availW, (maxY - minY) / availH) * margin;
    if (Math.abs(k - 1) < 1e-4 && Math.abs((minX + maxX) / 2 - ax) < 0.5 && Math.abs((minY + maxY) / 2 - ay) < 0.5) break;
    pose.dist *= k;
  }
  return pose;
}

const AZ_CHOICES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75].map(d => d * DEG);
const EL_CHOICES = [30, 35, 42, 50, 56].map(d => d * DEG);

/**
 * The angle that shows the box largest on this screen shape, with a pull
 * towards the preferred angle (45° by 35° unless the floor asks for another),
 * so only a clear gain on an odd screen shape turns the view.
 */
export function bestFit(b: Box, vw: number, vh: number, insets: Insets, fov = FOV, prefer = { az: 45 * DEG, el: 35 * DEG }): Pose {
  let best: Pose | null = null, bestScore = -Infinity;
  const azs = [...new Set([prefer.az, ...AZ_CHOICES])], els = [...new Set([prefer.el, ...EL_CHOICES])];
  for (const az of azs) for (const el of els) {
    const f = fit(b, az, el, vw, vh, insets, fov);
    const weight = 1 - 0.4 * Math.abs(az - prefer.az) - 0.5 * Math.abs(el - prefer.el);
    const score = weight / f.dist;
    if (score > bestScore) { bestScore = score; best = f; }
  }
  return best!;
}

/* ---------- first person: the view of HQ's screens ---------- */

/**
 * A place to stand and look from. `width` is how much (metres, across the
 * view) must fit; `room` is the floor area the eye must stay inside.
 */
export type Stand = { name: string; eye: Vec3; target: Vec3; width: number; room: { x: number; z: number; w: number; d: number } };

type HqLike = {
  rooms: { kind: string; floor: string; rect: { x: number; z: number; w: number; d: number }; props: { type: string; x: number; z: number; y: number; rot: number; size: [number, number] | null }[] }[];
  floors: { id: string; y: number }[];
};

/**
 * Where to stand to see all of HQ's screens: raised above and behind my
 * console (chosen 13 Oct), looking over it at the wall. Null when HQ has no
 * screen wall. World coordinates.
 */
export function screenWallStand(l: HqLike): Stand | null {
  const hq = l.rooms.find(r => r.kind === 'hq');
  const wall = hq?.props.find(p => p.type === 'screen_wall');
  if (!hq || !wall) return null;
  const fy = l.floors.find(f => f.id === hq.floor)?.y ?? 0;
  // Out of the wall into the room (the wall faces this way).
  const out: Vec3 = [Math.sin(wall.rot), 0, Math.cos(wall.rot)];
  const width = wall.size?.[0] ?? 12;
  // The middle of the screens (their bottom is SCREEN_WALL_BASE up); the curve brings the middle back a little.
  const height = wall.size?.[1] ?? 1.6;
  const target: Vec3 = [wall.x - out[0] * 0.15, fy + wall.y + SCREEN_WALL_BASE + height / 2, wall.z - out[2] * 0.15];
  const along = (from: Vec3, d: number, y: number): Vec3 => [from[0] + out[0] * d, y, from[2] + out[2] * d];
  const cons = hq.props.find(p => p.type === 'console');
  const consAt: Vec3 = cons ? [cons.x, 0, cons.z] : along(target, 6, 0);
  const consY = fy + (cons?.y ?? 0);
  const R = hq.rect;
  return { name: 'Raised', eye: along(consAt, 2.6, consY + 2.6), target, width, room: { x: R.x, z: R.z, w: R.w, d: R.d } };
}

/**
 * Where to stand and how wide to look so the whole wall fits a view of this
 * shape: the stand's own eye if a field of view up to `max` degrees does it,
 * else stepped straight back from the wall (at the same height) until it
 * does, but never out of the room (0.6 m from its walls); if even that is
 * not enough, the view widens up to `hardMax` degrees. A narrow view, or a
 * panel open beside it, would otherwise cut the wall or bend it.
 */
export function fitStand(s: Stand, aspect: number, margin = 1.1, max = 72, hardMax = 85): { eye: Vec3; fov: number } {
  const fov = fovToFit(s, aspect, margin, 30, 180);
  if (fov <= max) return { eye: s.eye, fov };
  const halfH = Math.atan(Math.tan((max * DEG) / 2) * Math.max(0.1, aspect));
  const need = ((s.width / 2) * margin) / Math.tan(halfH);
  const dx = s.eye[0] - s.target[0], dz = s.eye[2] - s.target[2];
  const flat = Math.hypot(dx, dz) || 1;
  let k = Math.sqrt(Math.max(0, need * need - (s.eye[1] - s.target[1]) ** 2)) / flat;
  // Stay inside the room.
  const R = s.room, m = 0.6;
  if (dx > 0) k = Math.min(k, (R.x + R.w - m - s.target[0]) / dx); else if (dx < 0) k = Math.min(k, (R.x + m - s.target[0]) / dx);
  if (dz > 0) k = Math.min(k, (R.z + R.d - m - s.target[2]) / dz); else if (dz < 0) k = Math.min(k, (R.z + m - s.target[2]) / dz);
  k = Math.max(1, k);
  const eye: Vec3 = [s.target[0] + dx * k, s.eye[1], s.target[2] + dz * k];
  return { eye, fov: Math.min(hardMax, fovToFit({ ...s, eye }, aspect, margin, 30, 180)) };
}

/** The vertical field of view (degrees) that fits `width` metres across a view of this shape from this stand. */
export function fovToFit(s: Stand, aspect: number, margin = 1.1, min = 30, max = 80): number {
  const dist = Math.hypot(s.eye[0] - s.target[0], s.eye[1] - s.target[1], s.eye[2] - s.target[2]);
  const halfH = Math.atan((s.width / 2) * margin / Math.max(0.1, dist));
  const v = 2 * Math.atan(Math.tan(halfH) / Math.max(0.1, aspect)) / DEG;
  return Math.min(max, Math.max(min, v));
}
