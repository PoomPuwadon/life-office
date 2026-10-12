// What a resting agent can do in a rest place, tied to the real props (your
// choice, 12 Oct): run on a treadmill, lift at a rack or bench, nap in the
// pod, sip at the café, play at an arcade. A rest place's `rest` list in the
// manifest says which kinds of rest it offers; anything with no prop for it
// (chatting, or a rest place the theme does not know) uses free spots.
// Pure: no three.js.

import { type Layout, type PropL, type RoomL, type Spot } from './layout.ts';

/** How the body is posed for an activity. */
export type RestPose = 'run' | 'bike' | 'row' | 'curl' | 'press' | 'box' | 'stretch' | 'sit' | 'sip' | 'sip_sit' | 'play' | 'pong' | 'nap' | 'chat' | 'stand';
export type RestSlot = Spot & {
  id: string;
  /** The kind of rest it belongs to, from the manifest's `rest` list. */
  kind: string;
  pose: RestPose;
  /** Height of what the agent stands, sits or lies on. */
  y: number;
};

type Use = { kind: string; pose: RestPose; x: number; z: number; a: number; y: number };

/** Places on each prop, in the prop's own frame (its front is +z; `a` is the way the agent faces, 0 = the prop's front). */
const USES: Record<string, (p: PropL) => Use[]> = {
  treadmill: () => [{ kind: 'run', pose: 'run', x: 0, z: -0.15, a: 0, y: 0.25 }],
  exercise_bike: () => [{ kind: 'run', pose: 'bike', x: 0, z: -0.28, a: 0, y: 0.95 }],
  rower: () => [{ kind: 'run', pose: 'row', x: 0, z: 0.5, a: Math.PI, y: 0.32 }],
  weight_bench: () => [{ kind: 'lift', pose: 'curl', x: 0, z: 0.1, a: Math.PI / 2, y: 0.52 }],
  squat_rack: () => [{ kind: 'lift', pose: 'press', x: 0, z: 0.15, a: 0, y: 0.05 }],
  dumbbell_rack: () => [{ kind: 'lift', pose: 'curl', x: 0, z: 0.75, a: 0, y: 0 }],
  cable_machine: () => [{ kind: 'lift', pose: 'press', x: 0, z: 0.6, a: 0, y: 0 }],
  punch_bags: () => [-0.9, 0.9].map(x => ({ kind: 'lift', pose: 'box' as const, x, z: 0.55, a: Math.PI, y: 0 })),
  yoga_mat: () => [{ kind: 'stretch', pose: 'stretch', x: 0, z: 0.1, a: 0, y: 0.01 }],
  foam_rollers: () => [{ kind: 'stretch', pose: 'stretch', x: 0, z: 0.8, a: Math.PI, y: 0 }],
  sofa: () => [-0.64, 0, 0.64].map(x => ({ kind: 'sit', pose: 'sit' as const, x, z: 0.12, a: 0, y: 0.46 })),
  armchair: () => [{ kind: 'sit', pose: 'sit', x: 0, z: 0.1, a: 0, y: 0.46 }],
  bean_bag: () => [{ kind: 'sit', pose: 'sit', x: 0, z: 0, a: 0, y: 0.3 }],
  nap_pod: () => [{ kind: 'nap', pose: 'nap', x: 0.15, z: 0, a: Math.PI / 2, y: 0.38 }],
  arcade: () => [{ kind: 'play', pose: 'play', x: 0, z: 0.85, a: Math.PI, y: 0 }],
  ping_pong: () => [{ kind: 'play', pose: 'pong', x: 1.75, z: 0, a: -Math.PI / 2, y: 0 }, { kind: 'play', pose: 'pong', x: -1.75, z: 0, a: Math.PI / 2, y: 0 }],
  cafe_table: () => [{ kind: 'sip', pose: 'sip_sit', x: 0, z: 0.7, a: Math.PI, y: 0.48 }, { kind: 'sip', pose: 'sip_sit', x: 0, z: -0.7, a: 0, y: 0.48 }],
  cafe_bar: p => {
    const [w, d] = p.size ?? [4, 0.8];
    const n = Math.max(2, Math.floor(w / 1.0));
    return Array.from({ length: n }, (_, i) => ({ kind: 'sip', pose: 'sip_sit' as const, x: -w / 2 + (i + 0.5) * (w / n), z: d / 2 + 0.45, a: Math.PI, y: 0.77 }));
  },
  coffee_machine: () => [{ kind: 'sip', pose: 'sip', x: 0, z: 0.6, a: Math.PI, y: 0 }],
  water_cooler: () => [{ kind: 'sip', pose: 'sip', x: 0, z: 0.55, a: Math.PI, y: 0 }],
};

/** Every slot in a rest place: its props' places for the kinds of rest it offers, then free spots for chatting or standing. */
export function restSlots(room: RoomL, l: Layout): RestSlot[] {
  const kinds = new Set(room.rest.length ? room.rest : ['sit']);
  const out: RestSlot[] = [];
  room.props.forEach((p, pi) => {
    const uses = USES[p.type]?.(p) ?? [];
    uses.forEach((u, ui) => {
      if (!kinds.has(u.kind)) return;
      const c = Math.cos(p.rot), s = Math.sin(p.rot);
      out.push({ id: `${room.place}:${pi}:${ui}`, kind: u.kind, pose: u.pose, x: p.x + u.x * c + u.z * s, z: p.z - u.x * s + u.z * c, rot: p.rot + u.a, y: p.y + u.y });
    });
  });
  // Free spots: for chatting where the place offers it, else for anything with no prop.
  const covered = new Set(out.map(o => o.kind));
  const loose = [...kinds].filter(k => !covered.has(k));
  const freeKind = kinds.has('chat') ? 'chat' : loose[0] ?? null;
  if (freeKind) {
    (l.restSpots[room.place] ?? []).forEach((sp, i) => {
      out.push({ id: `${room.place}:free:${i}`, kind: freeKind, pose: freeKind === 'chat' ? 'chat' : freeKind === 'stretch' ? 'stretch' : 'stand', x: sp.x, z: sp.z, rot: sp.rot, y: 0 });
    });
  }
  return out;
}

/**
 * Picks a free slot for an agent: first a kind of rest (one of those fewest
 * agents are doing, so they spread out), then a slot of that kind. `seed`
 * varies the pick between breaks.
 */
export function pickSlot(slots: RestSlot[], taken: Set<string>, seed: number): RestSlot | null {
  const free = slots.filter(s => !taken.has(s.id));
  if (!free.length) return null;
  const busy = new Map<string, number>();
  for (const s of slots) if (taken.has(s.id)) busy.set(s.kind, (busy.get(s.kind) ?? 0) + 1);
  const open = [...new Set(free.map(s => s.kind))];
  const least = Math.min(...open.map(k => busy.get(k) ?? 0));
  const kinds = open.filter(k => (busy.get(k) ?? 0) === least).sort();
  const kind = kinds[seed % kinds.length];
  const of = free.filter(s => s.kind === kind);
  return of[Math.floor(seed / kinds.length) % of.length];
}

export function hashOf(s: string): number { return [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7); }
