// Step (c): routes keep out of furniture and use doors, the hall and the lift;
// the lift serves riders in order and shares rides going the same way; a
// journey fits the trip's time unless the lift makes it wait; rest places
// offer their props.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Journey } from '../layout/journey.ts';
import { blocks, buildLayout, roomOf, type Layout } from '../layout/layout.ts';
import { LiftSim } from '../layout/lift.ts';
import { pickSlot, restSlots } from '../layout/rest.ts';
import { along, Navigator, type Pt, type WalkLeg } from '../layout/walk.ts';
import { manifest, today } from './fixture.ts';

const layout = (): Layout => buildLayout(manifest, today());
const idx = (l: Layout) => (f: string) => l.floors.findIndex(x => x.id === f);
const desk = (l: Layout, agent: string) => { const s = l.stations[agent]; const r = roomOf(l, s.place)!; return { floor: r.floor, x: s.spot.x, z: s.spot.z }; };

/** Every 0.2 m along a walk, skipping the first and last 0.8 m (a desk chair or a treadmill sits there). */
function samples(leg: WalkLeg): Pt[] {
  const out: Pt[] = [];
  for (let d = 0.8; d < leg.len - 0.8; d += 0.2) out.push(along(leg.pts, d));
  return out;
}

test('a walk on one floor stays out of furniture and goes through doors', () => {
  const l = layout();
  const nav = new Navigator(l);
  const from = desk(l, 'fitness.a');
  const gym = roomOf(l, 'gym')!;
  const lounge = roomOf(l, 'lounge')!;
  const to = { floor: 'health', x: lounge.rect.x + lounge.rect.w * 0.75, z: lounge.rect.z + lounge.rect.d * 0.2 };
  const route = nav.route(from, to);
  assert.equal(route.length, 1);
  const leg = route[0] as WalkLeg;
  assert.equal(leg.kind, 'walk');
  for (const p of samples(leg)) {
    for (const r of l.rooms.filter(r => r.floor === 'health')) for (const prop of r.props) {
      assert.ok(!blocks(prop, p.x, p.z, 0.05), `walks through ${prop.type} in ${r.place} at ${p.x.toFixed(2)},${p.z.toFixed(2)}`);
    }
  }
  // Leaves the coach's office by its door, then the gym by its door onto the hall.
  const hall = l.floors.find(f => f.id === 'health')!.hall;
  assert.ok(leg.pts.some(p => p.z > hall.z && p.z < hall.z + hall.d), 'uses the hall');
  assert.ok(leg.pts.some(p => Math.hypot(p.x - gym.door.x, p.z - gym.door.z) < 1), 'goes through the gym door');
});

test('a walk to another floor goes to the lift, rides, and walks on', () => {
  const l = layout();
  const nav = new Navigator(l);
  const route = nav.route(desk(l, 'finance.a'), { floor: 'health', x: 20, z: 3 });
  assert.deepEqual(route.map(r => r.kind), ['walk', 'ride', 'walk']);
  const [a, , b] = route as [WalkLeg, unknown, WalkLeg];
  const door = nav.liftDoor('office');
  const end = a.pts[a.pts.length - 1];
  assert.deepEqual([end.x, end.z], [door.x, door.z]);
  assert.equal(b.floor, 'health');
  assert.deepEqual([b.pts[0].x, b.pts[0].z], [door.x, door.z]);
});

test('every free point on every floor can be reached from the lift door', () => {
  const l = layout();
  const nav = new Navigator(l);
  for (const f of l.floors) {
    const pts = nav.freePoints(f.id);
    assert.ok(pts.length > 20, `${f.id} has room to roam`);
    for (const p of pts.slice(0, 40)) {
      const leg = nav.route(nav.liftDoor(f.id), { floor: f.id, ...p })[0] as WalkLeg;
      assert.ok(leg.len > 0, `${f.id}: route to ${p.x},${p.z}`);
    }
  }
});

test('the lift serves riders in the order they reach it', () => {
  const lift = new LiftSim({ perFloorMs: 1000, dwellMs: 500, capacity: 4 }, 0, 0);
  lift.request('down', 0, 2, 0);
  lift.request('up', 2, 0, 100);
  lift.step(20_000);
  const down = lift.rider('down'), up = lift.rider('up');
  assert.equal(down.state, 'done');
  assert.equal(up.state, 'done');
  if (down.state !== 'done' || up.state !== 'done') return;
  assert.equal(down.boardAt, 0);
  // Doors open 0.5 s, down two floors; the rider going up boards there and rides back.
  assert.equal(down.alightAt, 2500);
  assert.equal(up.boardAt, 2500);
  assert.equal(up.alightAt, 5000);
});

test('riders going the same way share the car, picked up on the way', () => {
  const lift = new LiftSim({ perFloorMs: 1000, dwellMs: 500, capacity: 4 }, 0, 0);
  lift.request('a', 0, 2, 0);
  lift.request('b', 1, 2, 800);
  lift.step(20_000);
  const a = lift.rider('a'), b = lift.rider('b');
  assert.ok(a.state === 'done' && b.state === 'done');
  if (a.state !== 'done' || b.state !== 'done') return;
  assert.equal(b.boardAt, 1500);
  assert.equal(a.alightAt, b.alightAt);
});

test('a rider going the other way waits for the car to come back', () => {
  const lift = new LiftSim({ perFloorMs: 1000, dwellMs: 500, capacity: 4 }, 0, 0);
  lift.request('a', 0, 2, 0);
  lift.request('b', 1, 0, 800);
  lift.step(20_000);
  const a = lift.rider('a'), b = lift.rider('b');
  assert.ok(a.state === 'done' && b.state === 'done');
  if (a.state !== 'done' || b.state !== 'done') return;
  assert.ok(b.boardAt > a.alightAt);
});

test('stepping in small pieces gives the same ride as one big step', () => {
  const run = (stepMs: number) => {
    const lift = new LiftSim({ perFloorMs: 1000, dwellMs: 500, capacity: 4 }, 1, 0);
    lift.request('a', 0, 2, 300);
    lift.request('b', 2, 0, 900);
    lift.request('c', 1, 2, 2600);
    for (let t = 0; t <= 20_000; t += stepMs) lift.step(t);
    return ['a', 'b', 'c'].map(id => lift.rider(id));
  };
  assert.deepEqual(run(16), run(20_000));
});

test('a journey ends exactly at the trip arrival when the lift is free', () => {
  const l = layout();
  const nav = new Navigator(l);
  const route = nav.route(desk(l, 'finance.a'), { floor: 'health', x: 20, z: 3 });
  const lift = new LiftSim(undefined, 1, 0);
  const j = new Journey('j', route, { start: 0, end: 20_000, beat: 1100 }, lift, idx(l));
  for (let t = 0; t <= 25_000; t += 16) {
    lift.step(t);
    const w = j.at(t);
    if (t < 1100) assert.equal(w.phase, 'beat');
    if (w.phase === 'done') { assert.ok(Math.abs(t - 20_000) <= 32, `done at ${t}`); return; }
  }
  assert.fail('never arrived');
});

test('a journey that has to wait for the lift arrives late', () => {
  const l = layout();
  const nav = new Navigator(l);
  const route = nav.route(desk(l, 'finance.a'), { floor: 'health', x: 20, z: 3 });
  // The car is busy taking someone else up from the bottom floor first.
  const lift = new LiftSim(undefined, 2, 0);
  lift.request('other', 2, 0, 0);
  const j = new Journey('j', route, { start: 0, end: 20_000 }, lift, idx(l));
  let done = -1;
  for (let t = 0; t <= 60_000 && done < 0; t += 16) {
    lift.step(t);
    const w = j.at(t);
    if (w.phase === 'done') done = t;
  }
  assert.ok(done > 20_000, `late, not ${done}`);
});

test('the gym and the lounge offer each kind of rest they list, at their props', () => {
  const l = layout();
  for (const place of ['gym', 'lounge']) {
    const room = roomOf(l, place)!;
    const slots = restSlots(room, l);
    for (const kind of room.rest) assert.ok(slots.some(s => s.kind === kind), `${place} has ${kind}`);
    for (const s of slots) {
      const R = room.rect;
      assert.ok(s.x > R.x && s.x < R.x + R.w && s.z > R.z && s.z < R.z + R.d, `${s.id} inside ${place}`);
    }
  }
  const pod = restSlots(roomOf(l, 'lounge')!, l).filter(s => s.pose === 'nap');
  assert.equal(pod.length, 1);
});

test('agents taking a break spread over the kinds of rest and never share a slot', () => {
  const l = layout();
  const slots = restSlots(roomOf(l, 'lounge')!, l);
  const taken = new Set<string>();
  const kinds = new Set<string>();
  for (let i = 0; i < 5; i++) {
    const s = pickSlot(slots, taken, i)!;
    assert.ok(!taken.has(s.id));
    taken.add(s.id);
    kinds.add(s.kind);
  }
  assert.equal(kinds.size, 5);
});

test('a rest place the theme does not know still offers somewhere to rest', () => {
  const l = buildLayout(manifest, today([], ['library']));
  const slots = restSlots(roomOf(l, 'library')!, l);
  assert.ok(slots.length > 0);
});

test('the chief leaves the corner office by its door, not through its walls', () => {
  const l = layout();
  const nav = new Navigator(l);
  const hq = roomOf(l, 'hq')!;
  const office = hq.props.find(p => p.type === 'corner_office')!;
  const [w, d] = office.size!;
  const leg = nav.route(desk(l, 'hq.chief'), { floor: 'hq', x: 8, z: 0.3 })[0] as WalkLeg;
  // Every step stays clear of the office's back and west walls, apart from the door gap.
  const door = 1.3, side = (d - door) / 2;
  const x0 = office.x - w / 2, z0 = office.z - d / 2;
  for (let s = 0; s <= leg.len; s += 0.1) {
    const p = along(leg.pts, s);
    if (Math.abs(p.x - x0) < 0.12) assert.ok(p.z > z0 + side - 0.05 && p.z < z0 + side + door + 0.05, `through the west wall at z ${p.z.toFixed(2)}`);
  }
});
