// The one glass elevator: a shaft section on every floor, and a car that
// rides between them.

import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Layout } from '../layout/layout.ts';
import { box, glass, glow, group, THREE } from './kit.ts';
import type { FloorView } from './building.ts';

const FRAME = '#5E666E';

/** A section of glass shaft on each floor, open on the side that faces the hall. */
export function addShaft(l: Layout, floors: FloorView[]): void {
  const e = l.elevator, h = l.floorHeight;
  for (const f of floors) {
    const g = new THREE.Group();
    for (const [x, z] of [[e.x, e.z], [e.x + e.w, e.z], [e.x, e.z + e.d], [e.x + e.w, e.z + e.d]]) g.add(box(0.1, h, 0.1, FRAME, x, -0.35, z));
    g.add(
      box(e.w, h - 0.35, 0.03, '', e.x + e.w / 2, 0, e.z, { material: glass('#BFE6EE', 0.18), shadow: false }),
      box(e.w, h - 0.35, 0.03, '', e.x + e.w / 2, 0, e.z + e.d, { material: glass('#BFE6EE', 0.18), shadow: false }),
      box(0.03, h - 0.35, e.d, '', e.x, 0, e.z + e.d / 2, { material: glass('#BFE6EE', 0.18), shadow: false }),
      // Door frame towards the hall.
      box(0.08, 2.3, 0.08, FRAME, e.x + e.w, 0, e.z + 0.35),
      box(0.08, 2.3, 0.08, FRAME, e.x + e.w, 0, e.z + e.d - 0.35),
      box(0.08, 0.12, e.d - 0.6, FRAME, e.x + e.w, 2.3, e.z + e.d / 2),
      box(0.04, 0.08, 0.3, '', e.x + e.w + 0.05, 2.45, e.z + e.d / 2, { material: glow('#F2A541'), shadow: false }),
    );
    const el = document.createElement('div');
    el.className = 'tag lift-tag';
    const dot = document.createElement('i');
    dot.style.background = '#F2A541';
    const name = document.createElement('span');
    name.textContent = 'Lift';
    el.append(dot, name);
    const tag = new CSS2DObject(el);
    tag.position.set(e.x + e.w / 2, 3.1, e.z + e.d / 2);
    tag.center.set(0.5, 1);
    g.add(tag);
    f.labels.push(tag);
    f.group.add(g);
  }
}

/** The car: a glass box that rides the shaft. Its height is set by the scene. */
export function makeCar(l: Layout): THREE.Group {
  const e = l.elevator, w = e.w - 0.25, d = e.d - 0.25;
  const car = group(
    box(w, 0.08, d, '#3B4250', 0, 0, 0),
    box(w, 0.02, d, '#59626F', 0, 0.08, 0, { shadow: false }),
    box(w, 0.06, d, FRAME, 0, 2.45, 0),
    box(w, 1.05, 0.02, '', 0, 0.1, -d / 2, { material: glass('#DDF3F7', 0.28), shadow: false }),
    box(0.02, 1.05, d, '', -w / 2, 0.1, 0, { material: glass('#DDF3F7', 0.28), shadow: false }),
    box(w, 1.05, 0.02, '', 0, 0.1, d / 2, { material: glass('#DDF3F7', 0.28), shadow: false }),
    box(w, 0.04, 0.04, FRAME, 0, 1.1, -d / 2), box(0.04, 0.04, d, FRAME, -w / 2, 1.1, 0), box(w, 0.04, 0.04, FRAME, 0, 1.1, d / 2),
  );
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) car.add(box(0.05, 2.45, 0.05, FRAME, x, 0.08, z));
  car.position.set(e.x + e.w / 2, 0, e.z + e.d / 2);
  return car;
}
