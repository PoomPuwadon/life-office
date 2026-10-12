// Automatic quality: phones start lower, slow frames step down, a long smooth
// stretch steps back up (never above the start), and a step up that fails stops it trying.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AutoQuality, RAISE_AFTER_MS, startLevel, WINDOW_MS } from '../layout/quality.ts';

/** Run frames of `dt` ms for `ms`, returning every level change. */
function run(q: AutoQuality, from: number, ms: number, dt: number): { now: number; changes: string[] } {
  const changes: string[] = [];
  let now = from;
  while (now < from + ms) { now += dt; const c = q.frame(now, dt); if (c) changes.push(c); }
  return { now, changes };
}

test('a phone starts at medium, a computer at high', () => {
  assert.equal(startLevel({ coarse: true, shortSide: 390 }), 'medium');
  assert.equal(startLevel({ coarse: true, shortSide: 1024 }), 'high');
  assert.equal(startLevel({ coarse: false, shortSide: 390 }), 'high');
});

test('slow frames step down one level per window, and stop at low', () => {
  const q = new AutoQuality('high');
  const r = run(q, 0, WINDOW_MS * 4, 40);
  assert.deepEqual(r.changes, ['medium', 'low']);
  assert.equal(q.level, 'low');
});

test('smooth frames never go above the start, and a pause is not slowness', () => {
  const q = new AutoQuality('medium');
  let r = run(q, 0, RAISE_AFTER_MS * 2, 16);
  assert.deepEqual(r.changes, []);
  assert.equal(q.frame(r.now + 5000, 5000), null); // a hidden tab
  r = run(q, r.now + 5000, WINDOW_MS * 2, 16);
  assert.equal(q.level, 'medium');
});

test('steps back up after a long smooth stretch, but not again if that fails', () => {
  const q = new AutoQuality('high');
  let r = run(q, 0, WINDOW_MS + 100, 40);
  assert.deepEqual(r.changes, ['medium']);
  r = run(q, r.now, RAISE_AFTER_MS + WINDOW_MS * 2, 16);
  assert.deepEqual(r.changes, ['high']);
  r = run(q, r.now, WINDOW_MS + 100, 40); // too much at high again
  assert.deepEqual(r.changes, ['medium']);
  r = run(q, r.now, RAISE_AFTER_MS * 3, 16);
  assert.deepEqual(r.changes, []);
  assert.equal(q.level, 'medium');
});
