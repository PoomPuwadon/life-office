// Builds every floor from the layout: slab, hall, rooms with their finish,
// walls (cut down on the sides facing the camera), props and place labels.

import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { WALL_T as T, type Layout, type RoomL } from '../layout/layout.ts';
import { box, floorPatch, glass, glow, group, mat, THREE, wallColours } from './kit.ts';
import { buildProp, type PropCtx } from './props.ts';
import { picture } from './screens.ts';

const LOW = 0.32;        // a wall facing the camera is cut down to this
const DOOR_H = 2.1;
const SLAB = 0.5;
const CURTAIN = '#222936';
const CURTAIN_BASE = 0.35;

export type WallSeg = {
  root: THREE.Group;
  body: THREE.Mesh;
  cap: THREE.Mesh;
  lintel: THREE.Object3D | null;
  /** Outward normal in floor space. */
  nx: number; nz: number;
  height: number;
  glass: boolean;
  low: boolean;
};

export type FloorView = {
  id: string;
  group: THREE.Group;
  walls: WallSeg[];
  labels: CSS2DObject[];
  screens: Map<string, THREE.Mesh[]>;
  trays: Map<string, { incoming: THREE.Object3D; outgoing: THREE.Object3D }>;
  monitors: Map<string, THREE.Mesh[]>;
  speakers: Map<string, THREE.Object3D>;
  /** Every screen face in each room, by place id (the announcement flashes them). */
  roomScreens: Map<string, THREE.Mesh[]>;
  /** Small ambient motions, run every frame while this floor shows. */
  animators: ((t: number) => void)[];
};

function setWallHeight(w: WallSeg, low: boolean): void {
  if (w.low === low) return;
  w.low = low;
  const h = low ? LOW : w.height;
  w.body.scale.y = h - 0.05;
  w.body.position.y = (h - 0.05) / 2;
  w.cap.position.y = h - 0.025;
  if (w.lintel) w.lintel.visible = !low;
}

/** Cut down the solid walls that face the camera (glass stays). `az` is the camera's angle around the building. */
export function cutaway(f: FloorView, az: number): void {
  const cx = Math.sin(az), cz = Math.cos(az);
  for (const w of f.walls) if (!w.glass) setWallHeight(w, w.nx * cx + w.nz * cz > 0.2);
}

/**
 * One straight wall from (x0, z0) to (x1, z1), with an optional door gap in the
 * middle. The normal points out of the room it belongs to.
 */
function makeWall(
  x0: number, z0: number, x1: number, z1: number, nx: number, nz: number,
  height: number, kind: 'solid' | 'glass' | 'curtain', colours: ReturnType<typeof wallColours>, door: number | null,
): WallSeg[] {
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 0.05) return [];
  const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
  const ang = Math.atan2(-uz, ux); // rotates +x onto the wall's direction
  const pieces: [number, number][] = door == null ? [[0, len]] : [[0, door - 0.7], [door + 0.7, len]];
  const out: WallSeg[] = [];
  pieces.forEach(([a, b], i) => {
    if (b - a < 0.05) return;
    const root = new THREE.Group();
    const mid = (a + b) / 2;
    root.position.set(x0 + ux * mid, 0, z0 + uz * mid);
    root.rotation.y = ang;
    const w = b - a;
    let body: THREE.Mesh, cap: THREE.Mesh;
    if (kind === 'curtain') {
      // Dark base with a lit line along its top, tall glass, posts, a dark top rail.
      body = box(w, 1, 0.03, '', 0, 0, 0, { material: glass('#CFEFF3', 0.16), shadow: false });
      cap = box(w + 0.001, 0.1, T, CURTAIN, 0, 0, 0);
      root.add(
        box(w, CURTAIN_BASE, T + 0.02, CURTAIN, 0, 0, 0),
        box(w, 0.025, 0.03, '', 0, CURTAIN_BASE, T / 2 - 0.01, { material: glow('#6FE3E0'), shadow: false }),
      );
      const posts = Math.max(1, Math.round(w / 2.2));
      for (let k = 0; k <= posts; k++) root.add(box(0.07, height, 0.09, CURTAIN, -w / 2 + (w * k) / posts, 0, 0));
    } else if (kind === 'glass') {
      body = box(w, 1, 0.04, '', 0, 0, 0, { material: glass(), shadow: false });
      cap = box(w, 0.05, 0.07, '#5E666E', 0, 0, 0);
      root.add(box(0.06, height, 0.06, '#5E666E', -w / 2 + 0.03, 0, 0), box(0.06, height, 0.06, '#5E666E', w / 2 - 0.03, 0, 0));
    } else {
      body = box(w, 1, T, colours.body, 0, 0, 0);
      cap = box(w + 0.001, 0.05, T + 0.02, colours.cap, 0, 0, 0, { shadow: false, material: colours.glowCap ? glow(colours.cap) : undefined });
      root.add(box(w, 0.12, T + 0.02, colours.base, 0, 0, 0, { shadow: false }));
    }
    if (kind === 'curtain') {
      body.scale.y = height - CURTAIN_BASE - 0.1;
      body.position.y = CURTAIN_BASE + (height - CURTAIN_BASE - 0.1) / 2;
      cap.position.y = height - 0.05;
    } else {
      body.scale.y = height - 0.05;
      body.position.y = (height - 0.05) / 2;
      cap.position.y = height - 0.025;
    }
    root.add(body, cap);
    let lintel: THREE.Object3D | null = null;
    if (door != null && i === 0 && height > DOOR_H + 0.1) {
      // The bit of wall above the door, drawn once from the first piece.
      const lx = door - mid;
      lintel = kind === 'curtain'
        ? group(box(1.4, 0.1, T, CURTAIN, lx, height - 0.1, 0), box(1.4, height - 0.1 - DOOR_H, 0.03, '', lx, DOOR_H, 0, { material: glass('#CFEFF3', 0.16), shadow: false }))
        : kind === 'glass'
          ? box(1.4, height - DOOR_H, 0.04, '', lx, DOOR_H, 0, { material: glass(), shadow: false })
          : box(1.4, height - DOOR_H - 0.05, T, colours.body, lx, DOOR_H, 0);
      root.add(lintel);
    }
    out.push({ root, body, cap, lintel, nx, nz, height, glass: kind !== 'solid', low: false });
  });
  return out;
}

function placeTag(r: RoomL): CSS2DObject {
  const el = document.createElement('div');
  el.className = 'tag place-tag';
  el.dataset.place = r.place;
  const dot = document.createElement('i');
  dot.style.background = r.color;
  const name = document.createElement('span');
  name.textContent = r.label;
  el.append(dot, name);
  return new CSS2DObject(el);
}

export function buildFloors(l: Layout): FloorView[] {
  return l.floors.map(f => {
    const g = new THREE.Group();
    g.position.y = f.y;
    g.userData.floor = f.id;
    const colours = wallColours(f.finish);
    const view: FloorView = { id: f.id, group: g, walls: [], labels: [], screens: new Map(), trays: new Map(), monitors: new Map(), speakers: new Map(), roomScreens: new Map(), animators: [] };

    // A thick slab with a lighter trim along its top edge, the hall and the elevator landing.
    const slabCol = f.finish === 'dark' ? '#141922' : '#2B303A', trim = f.finish === 'dark' ? '#3A4456' : '#4A515D';
    const cz = f.z0 + f.d / 2;
    g.add(box(f.w + 0.4, SLAB, f.d + 0.4, slabCol, f.w / 2, -SLAB, cz, { shadow: false }));
    g.add(box(f.w + 0.44, 0.07, f.d + 0.44, trim, f.w / 2, -0.09, cz, { shadow: false }));
    g.add(box(l.elevator.w + 0.4, SLAB, l.elevator.d + 0.4, slabCol, l.elevator.x + l.elevator.w / 2 - 0.2, -SLAB, l.elevator.z + l.elevator.d / 2, { shadow: false }));
    const hallFinish = f.finish === 'dark' ? 'hall_dark' : f.finish === 'light' ? 'hall_light' : 'hall';
    g.add(floorPatch(f.w, f.d, hallFinish, 0, 0.001, f.z0));
    g.add(floorPatch(l.elevator.w, l.elevator.d, hallFinish, l.elevator.x, 0.001, l.elevator.z));
    // A light strip along the hall leads the eye to the elevator.
    g.add(box(f.w, 0.01, 0.08, '', f.w / 2, 0.003, f.hall.z + f.hall.d / 2, { material: mat(f.finish === 'dark' ? '#2E8C8A' : '#B9C0C6'), shadow: false }));

    for (const r of l.rooms.filter(x => x.floor === f.id)) {
      const R = r.rect;
      const y0 = r.inside ? 0.006 : 0.003;
      g.add(floorPatch(R.w, R.d, r.finish, R.x, y0, R.z));
      if (r.border) {
        // A dark band around the edge of the floor, inside the walls.
        const b = 0.9, y = y0 + 0.004;
        g.add(
          box(R.w, 0.004, b, r.border, R.x + R.w / 2, y, R.z + b / 2, { shadow: false }),
          box(R.w, 0.004, b, r.border, R.x + R.w / 2, y, R.z + R.d - b / 2, { shadow: false }),
          box(b, 0.004, R.d - 2 * b, r.border, R.x + b / 2, y, R.z + R.d / 2, { shadow: false }),
          box(b, 0.004, R.d - 2 * b, r.border, R.x + R.w - b / 2, y, R.z + R.d / 2, { shadow: false }),
        );
      }

      {
        const h = l.wallHeight - (r.inside ? 0.2 : 0);
        const i = T / 2;
        const sides = [
          { s: 'n', x0: R.x, z0: R.z + i, x1: R.x + R.w, z1: R.z + i, nx: 0, nz: -1 },
          { s: 'e', x0: R.x + R.w - i, z0: R.z, x1: R.x + R.w - i, z1: R.z + R.d, nx: 1, nz: 0 },
          { s: 's', x0: R.x + R.w, z0: R.z + R.d - i, x1: R.x, z1: R.z + R.d - i, nx: 0, nz: 1 },
          { s: 'w', x0: R.x + i, z0: R.z + R.d, x1: R.x + i, z1: R.z, nx: -1, nz: 0 },
        ] as const;
        for (const s of sides) {
          const kind = r.sides[s.s];
          if (kind === 'none') continue;
          let door: number | null = null;
          if (r.door.side === s.s) door = Math.hypot(r.door.x - s.x0, r.door.z - s.z0);
          for (const w of makeWall(s.x0, s.z0, s.x1, s.z1, s.nx, s.nz, h, kind, colours, door)) {
            view.walls.push(w);
            g.add(w.root);
          }
        }
      }

      if (r.glow) {
        // A thin strip of light in the room's colour along the foot of the back wall.
        g.add(box(R.w - 0.6, 0.03, 0.04, '', R.x + R.w / 2, 0.14, R.z + T + 0.03, { material: glow(r.color), shadow: false }));
      }

      const monitors: THREE.Mesh[] = [];
      for (const p of r.props) {
        const ctx: PropCtx = {
          wallHeight: l.wallHeight,
          accent: r.color,
          label: r.label,
          wall: (x0, z0, x1, z1, kind, door) => {
            // Prop space to floor space.
            const c = Math.cos(p.rot), s = Math.sin(p.rot);
            const tx = (x: number, z: number) => [p.x + x * c + z * s, p.z - x * s + z * c] as const;
            const [ax, az] = tx(x0, z0), [bx, bz] = tx(x1, z1);
            const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
            const len = Math.hypot(mx, mz) || 1;
            const nlx = mx / len, nlz = mz / len;
            const nx = nlx * c + nlz * s, nz = -nlx * s + nlz * c;
            const seg = makeWall(ax, az, bx, bz, Math.round(nx * 100) / 100, Math.round(nz * 100) / 100, l.wallHeight - 0.25, kind, colours,
              door ? Math.hypot(x1 - x0, z1 - z0) / 2 : null);
            for (const w of seg) { view.walls.push(w); g.add(w.root); }
          },
          screen: (id, mesh) => {
            mesh.material = picture(id ?? `${r.place}:${p.x.toFixed(1)}:${p.z.toFixed(1)}`, r.color, l.departments);
            if (id) view.screens.set(id, [...(view.screens.get(id) ?? []), mesh]);
            view.roomScreens.set(r.place, [...(view.roomScreens.get(r.place) ?? []), mesh]);
          },
          animate: fn => { view.animators.push(fn); },
          tray: (id, piles) => { view.trays.set(id, piles); },
          monitor: mesh => { monitors.push(mesh); },
          speaker: at => { view.speakers.set(r.place, at); },
        };
        g.add(buildProp(p, ctx));
      }
      view.monitors.set(r.place, monitors);

      // Above the middle of the back wall, where it never hides the room.
      const tag = placeTag(r);
      tag.position.set(R.x + R.w / 2, l.wallHeight + 0.5, R.z + 0.3);
      tag.center.set(0.5, 1);
      g.add(tag);
      view.labels.push(tag);
    }
    return view;
  });
}

