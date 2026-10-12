// The camera's auto-fit: it adapts the angle to the screen shape and keeps
// the floor inside the part of the screen the panels leave free, perspective
// included.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { axes, bestFit, corners, DEG, fitStand, fovToFit, project, screenWallStand, type Box, type Insets } from '../layout/view.ts';
import { SCREEN_WALL_BASE } from '../layout/footprints.ts';
import { buildLayout } from '../layout/layout.ts';
import { manifest, today } from './fixture.ts';

const floor: Box = { min: [-3, -0.35, 0], max: [30, 2.6, 19] };
const none: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

test('screen axes are at right angles', () => {
  const { right, up, back } = axes(40 * DEG, 33 * DEG);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  assert.ok(Math.abs(dot(right, up)) < 1e-9);
  assert.ok(Math.abs(dot(right, back)) < 1e-9);
  assert.ok(Math.abs(dot(up, back)) < 1e-9);
});

test('a fitted floor stays inside the free area and nearly fills it', () => {
  const insets: Insets = { top: 50, right: 20, bottom: 140, left: 70 };
  for (const [vw, vh] of [[1400, 800], [390, 844], [800, 800]]) {
    const f = bestFit(floor, vw, vh, insets);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of corners(floor)) {
      const p = project(c, f, vw, vh);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    assert.ok(minX >= insets.left - 1 && maxX <= vw - insets.right + 1, `x ${minX}..${maxX} on ${vw}×${vh}`);
    assert.ok(minY >= insets.top - 1 && maxY <= vh - insets.bottom + 1, `y ${minY}..${maxY} on ${vw}×${vh}`);
    const usedW = (maxX - minX) / (vw - insets.left - insets.right), usedH = (maxY - minY) / (vh - insets.top - insets.bottom);
    assert.ok(Math.max(usedW, usedH) > 0.9, `fills ${Math.max(usedW, usedH).toFixed(2)} on ${vw}×${vh}`);
  }
});

test('a phone held upright gets a different angle from a wide screen', () => {
  const wide = bestFit(floor, 1600, 800, none);
  const tall = bestFit(floor, 390, 844, none);
  assert.notDeepEqual([wide.az, wide.el], [tall.az, tall.el]);
  // The upright view turns the long side of the floor away from the camera.
  assert.ok(tall.az > wide.az);
});

test('a square screen keeps the classic angle', () => {
  const f = bestFit({ min: [0, 0, 0], max: [20, 2.6, 20] }, 900, 900, none);
  assert.equal(Math.round(f.az / DEG), 45);
});

test('the raised stand looks at HQ\'s screen wall from in front of it, above and behind the console', () => {
  const l = buildLayout(manifest, today());
  const s = screenWallStand(l)!;
  const hq = l.rooms.find(r => r.kind === 'hq')!;
  const wall = hq.props.find(p => p.type === 'screen_wall')!;
  const cons = hq.props.find(p => p.type === 'console')!;
  const fy = l.floors.find(f => f.id === hq.floor)!.y;
  assert.ok(s.eye[0] > hq.rect.x && s.eye[0] < hq.rect.x + hq.rect.w && s.eye[2] > hq.rect.z && s.eye[2] < hq.rect.z + hq.rect.d);
  const out = [Math.sin(wall.rot), Math.cos(wall.rot)];
  const ahead = (x: number, z: number) => (x - wall.x) * out[0] + (z - wall.z) * out[1];
  assert.ok(ahead(s.eye[0], s.eye[2]) > ahead(cons.x, cons.z), 'behind the console');
  assert.ok(s.eye[1] > fy + cons.y + 2, 'above it');
  // It looks at the middle of the raised screens.
  assert.ok(Math.abs(s.target[1] - (fy + wall.y + SCREEN_WALL_BASE + 0.8)) < 1e-9);
});

test('the field of view fits the whole wall, wider on a narrow screen, within limits', () => {
  const s = screenWallStand(buildLayout(manifest, today()))!;
  const wide = fovToFit(s, 16 / 9), square = fovToFit(s, 1), phone = fovToFit(s, 0.46);
  assert.ok(square > wide);
  assert.ok(phone <= 80 && wide >= 30);
  const dist = Math.hypot(s.eye[0] - s.target[0], s.eye[1] - s.target[1], s.eye[2] - s.target[2]);
  const halfH = Math.atan(Math.tan((wide * Math.PI) / 360) * (16 / 9));
  assert.ok(Math.tan(halfH) * dist >= s.width / 2);
  assert.equal(screenWallStand({ rooms: [], floors: [] }), null);
});

test('when the view is too narrow for the wall, the stand steps back, but never out of the room', () => {
  const s = screenWallStand(buildLayout(manifest, today()))!;
  const wide = fitStand(s, 16 / 9);
  assert.deepEqual(wide.eye, s.eye);
  const flat = (e: number[]) => Math.hypot(e[0] - s.target[0], e[2] - s.target[2]);
  for (const aspect of [0.9, 0.6, 0.4]) {
    const f = fitStand(s, aspect);
    assert.ok(flat(f.eye) >= flat(s.eye) - 1e-9);
    assert.equal(f.eye[1], s.eye[1]);
    const R = s.room;
    assert.ok(f.eye[0] >= R.x + 0.6 - 1e-9 && f.eye[0] <= R.x + R.w - 0.6 + 1e-9 && f.eye[2] >= R.z + 0.6 - 1e-9 && f.eye[2] <= R.z + R.d - 0.6 + 1e-9, `inside at ${aspect}`);
    assert.ok(f.fov <= 85);
  }
});
