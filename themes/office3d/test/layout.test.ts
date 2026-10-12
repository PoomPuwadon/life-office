// The layout: the manifest is sound, every known place lands where the spec
// says, and anything the manifest does not know still gets a room.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocks, buildLayout, roomAt, roomOf, shareOut } from '../layout/layout.ts';
import { checkManifest } from '../layout/manifest.ts';
import { manifest, today, unit } from './fixture.ts';

test('the manifest has no errors', () => {
  assert.deepEqual(checkManifest(manifest), []);
});

test('floors run top to bottom: HQ, office, Health', () => {
  const l = buildLayout(manifest, today());
  assert.deepEqual(l.floors.map(f => f.id), ['hq', 'office', 'health']);
  assert.ok(l.floors[0].y > l.floors[1].y && l.floors[1].y > l.floors[2].y);
  assert.equal(l.floors.filter(f => f.overflow).length, 0);
});

test('the office floor is a 2×2 grid: Finance, supply room / Education, Extracurricular', () => {
  const l = buildLayout(manifest, today());
  const at = (p: string) => roomOf(l, p)!;
  for (const p of ['unit:finance', 'archive', 'unit:education', 'unit:extracurricular']) assert.equal(at(p).floor, 'office');
  assert.ok(at('unit:finance').rect.x < at('archive').rect.x);
  assert.equal(at('unit:finance').rect.z, at('archive').rect.z);
  assert.ok(at('unit:education').rect.z > at('unit:finance').rect.z);
  assert.ok(at('unit:extracurricular').rect.x > at('unit:education').rect.x);
  // The hall runs between the rows, so rooms in the second row open north onto it.
  assert.equal(at('unit:finance').door.side, 's');
  assert.equal(at('unit:education').door.side, 'n');
  assert.equal(at('unit:education').rect.z, manifest.cell.d + manifest.hall);
});

test('the gym spans the bottom half of the Health floor, with the coach inside it', () => {
  const l = buildLayout(manifest, today());
  const gym = roomOf(l, 'gym')!, coach = roomOf(l, 'unit:fitness')!, health = l.floors.find(f => f.id === 'health')!;
  assert.equal(gym.rect.w, health.w);
  assert.equal(coach.inside, 'gym');
  assert.ok(coach.rect.x >= gym.rect.x && coach.rect.x + coach.rect.w <= gym.rect.x + gym.rect.w);
  assert.ok(coach.rect.z >= gym.rect.z && coach.rect.z + coach.rect.d <= gym.rect.z + gym.rect.d);
  assert.equal(roomOf(l, 'unit:nutrition')!.inside, null);
  assert.equal(roomOf(l, 'lounge')!.floor, 'health');
});

test('every tray has a spot and every agent a desk', () => {
  const input = today();
  const l = buildLayout(manifest, input);
  for (const t of input.trays) assert.ok(l.trays[t.id], `tray ${t.id}`);
  for (const a of input.agents) assert.ok(l.stations[a.id], `agent ${a.id}`);
  // My tray is at my console in HQ; the chief's is in the glass office.
  assert.equal(l.trays['hq:me'].place, 'hq');
  assert.ok(l.trays['hq:chief'].prop.x > l.trays['hq:me'].prop.x);
});

test('an unknown unit gets a default room on an overflow floor, in its own colour', () => {
  const input = today(['sample']);
  input.units.find(u => u.id === 'sample')!.color = '#ABCDEF';
  const l = buildLayout(manifest, input);
  const r = roomOf(l, 'unit:sample')!;
  const f = l.floors.find(x => x.id === r.floor)!;
  assert.equal(f.overflow, true);
  assert.equal(f.label, 'Annex');
  assert.equal(r.known, false);
  assert.equal(r.color, '#ABCDEF');
  assert.ok(r.props.some(p => p.station));
  assert.ok(l.trays['unit:sample']);
  assert.equal(l.floors[l.floors.length - 1].id, f.id, 'overflow floors go at the bottom');
});

test('overflow fills cells in order and opens another floor when full', () => {
  const l = buildLayout(manifest, today(['u1', 'u2', 'u3', 'u4', 'u5']));
  const floors = ['u1', 'u2', 'u3', 'u4', 'u5'].map(u => roomOf(l, `unit:${u}`)!.floor);
  assert.deepEqual(floors, ['overflow-1', 'overflow-1', 'overflow-1', 'overflow-1', 'overflow-2']);
  assert.equal(l.floors.find(f => f.id === 'overflow-2')!.label, 'Annex 2');
  const rects = ['u1', 'u2', 'u3', 'u4'].map(u => roomOf(l, `unit:${u}`)!.rect);
  assert.equal(new Set(rects.map(r => `${r.x},${r.z}`)).size, 4);
});

test('a new rest place from places.yaml gets a default rest room', () => {
  const l = buildLayout(manifest, today([], ['garden']));
  const r = roomOf(l, 'garden')!;
  assert.equal(r.kind, 'rest');
  assert.ok(r.props.some(p => p.type === 'sofa'));
});

test('a deleted unit leaves no room behind', () => {
  const input = today();
  input.places = input.places.filter(p => p.id !== 'unit:education');
  input.trays = input.trays.filter(t => t.id !== 'unit:education');
  const l = buildLayout(manifest, input);
  assert.equal(roomOf(l, 'unit:education'), undefined);
  assert.equal(l.floors.some(f => f.overflow), false);
});

test('a unit with more agents than desks gets extra desks', () => {
  const input = today();
  input.agents.push({ id: 'finance.b', home: 'unit:finance' }, { id: 'finance.c', home: 'unit:finance' });
  const l = buildLayout(manifest, input);
  assert.equal(roomOf(l, 'unit:finance')!.stations.length, 3);
  const spots = ['finance.a', 'finance.b', 'finance.c'].map(a => l.stations[a].spot);
  assert.equal(new Set(spots.map(s => `${s.x.toFixed(2)},${s.z.toFixed(2)}`)).size, 3);
});

test('the elevator sits at the west end of the hall on every floor', () => {
  const l = buildLayout(manifest, today());
  assert.equal(l.elevator.x + l.elevator.w, 0);
  for (const f of l.floors) assert.equal(f.hall.z, l.elevator.z);
});

test('HQ is one deep room, and its hall still lines up with the lift', () => {
  const l = buildLayout(manifest, today());
  const hq = roomOf(l, 'hq')!, floor = l.floors.find(f => f.id === 'hq')!;
  assert.equal(hq.rect.d, 14);
  assert.equal(hq.rect.z + hq.rect.d, l.elevator.z, 'the room ends where the hall begins');
  assert.equal(floor.z0, hq.rect.z);
  assert.equal(floor.hall.z, l.elevator.z);
  // My console stands on the platform, so my tray is raised too.
  assert.ok(l.trays['hq:me'].y > 0);
});

test('every department appears on the board screens, however many there are', () => {
  for (const n of [0, 1, 4, 5, 9]) {
    const ids = Array.from({ length: n }, (_, i) => `u${i}`);
    const boards = shareOut(ids, 4);
    assert.equal(boards.length, 4);
    assert.deepEqual(boards.flat(), ids);
    if (n >= 4) assert.ok(boards.every(b => b.length >= 1));
  }
});

test('the office floor: Finance 8 m and the supply room 14 m at the back, 11 m rooms in front, glass to the hall', () => {
  const l = buildLayout(manifest, today());
  const office = l.floors.find(f => f.id === 'office')!;
  assert.equal(office.w, 22);
  const w = (p: string) => Math.round(roomOf(l, p)!.rect.w * 100) / 100;
  assert.deepEqual([w('unit:finance'), w('archive'), w('unit:education'), w('unit:extracurricular')], [8, 14, 11, 11]);
  for (const r of l.rooms.filter(x => x.floor === 'office')) {
    assert.ok(r.rect.x >= -1e-9 && r.rect.x + r.rect.w <= office.w + 1e-6, `${r.place} fits across`);
    assert.ok(r.rect.z >= office.z0 - 1e-9 && r.rect.z + r.rect.d <= office.z0 + office.d + 1e-6, `${r.place} fits deep`);
    const hallSide = r.rect.z < office.hall.z ? 's' : 'n';
    assert.equal(r.sides[hallSide], 'glass', `${r.place} has glass facing the hall`);
    assert.equal(r.glow, true);
  }
  assert.equal(office.hall.z, l.elevator.z, 'the lift still lines up');
});

test('the Health floor: 9 m rows, the gym across the front, rest spots for napping and chatting', () => {
  const l = buildLayout(manifest, today());
  const health = l.floors.find(f => f.id === 'health')!;
  assert.equal(health.d, 9 * 2 + manifest.hall);
  assert.deepEqual(roomOf(l, 'gym')!.rest, ['lift', 'run', 'stretch', 'chat']);
  assert.deepEqual(roomOf(l, 'lounge')!.rest, ['sit', 'sip', 'play', 'nap', 'chat']);
  for (const p of ['unit:nutrition', 'lounge', 'gym']) assert.equal(roomOf(l, p)!.glow, true, `${p} glows`);
  assert.equal(health.hall.z, l.elevator.z, 'the lift still lines up');
});

test('rest places have free spots clear of furniture; HQ has a dock for idle carriers', () => {
  const l = buildLayout(manifest, today());
  for (const place of ['lounge', 'gym']) {
    const room = roomOf(l, place)!, spots = l.restSpots[place];
    assert.ok(spots.length >= 8, `${place} has room for a crowd (${spots.length})`);
    for (const s of spots) {
      assert.ok(s.x > room.rect.x && s.x < room.rect.x + room.rect.w && s.z > room.rect.z && s.z < room.rect.z + room.rect.d, `${place} spot inside`);
      assert.ok(!room.props.some(p => blocks(p, s.x, s.z, 0.3)), `${place} spot clear of furniture`);
    }
    assert.equal(new Set(spots.map(s => `${s.x},${s.z}`)).size, spots.length, 'no spot twice');
  }
  // The coach's office inside the gym is not a place to rest.
  const coach = roomOf(l, 'unit:fitness')!.rect;
  assert.ok(!l.restSpots.gym.some(s => s.x > coach.x && s.x < coach.x + coach.w && s.z > coach.z && s.z < coach.z + coach.d));
  assert.equal(l.dock.place, 'hq');
  assert.ok(l.dock.spots.length >= 4);
  const hq = roomOf(l, 'hq')!.rect;
  for (const s of l.dock.spots) assert.ok(s.x > hq.x && s.x < hq.x + hq.w && s.z > hq.z && s.z < hq.z + hq.d, 'dock inside HQ');
});

test('every unit has a look, and the chosen looks are in the manifest', () => {
  const input = today(['sample']);
  const l = buildLayout(manifest, input);
  for (const u of input.units) assert.ok(l.looks[u.id], `look for ${u.id}`);
  assert.deepEqual(l.looks.sample.look, manifest.defaults.agent, 'a new unit gets the default look');
  assert.equal(l.looks.finance.look.outfit, 'suit');
  assert.equal(l.looks.fitness.look.hat, 'headband');
});

test('a floor point finds its room: a room inside another wins, the hall is no room', () => {
  const l = buildLayout(manifest, today());
  const coach = roomOf(l, 'unit:fitness')!, gym = roomOf(l, 'gym')!;
  const mid = (r: typeof gym) => [r.rect.x + r.rect.w / 2, r.rect.z + r.rect.d / 2] as const;
  assert.equal(roomAt(l, 'health', ...mid(coach))?.place, 'unit:fitness');
  assert.equal(roomAt(l, 'health', gym.rect.x + 1, gym.rect.z + gym.rect.d - 1)?.place, 'gym');
  const hall = l.floors.find(f => f.id === 'health')!.hall;
  assert.equal(roomAt(l, 'health', hall.x + 3, hall.z + hall.d / 2), null);
  // Only rooms on that floor count.
  assert.equal(roomAt(l, 'office', ...mid(coach))?.floor ?? 'office', 'office');
});
