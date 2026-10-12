// The prop catalogue. A room is drawn from the list of prop names in the
// manifest, so no room has code of its own. Every prop is built facing the
// front (+z) with its base on the floor; the room turns and places it.
// An unknown name draws a plain crate, so a typo never breaks a room.

import type { PropL } from '../layout/layout.ts';
import { SCREEN_WALL_BASE } from '../layout/footprints.ts';
import { ball, blob, box, cone, cyl, floorPatch, glass, glow, group, mat, mix, rng, shade, THREE } from './kit.ts';
import { briefPanel, decal, nameSign, networkPicture, scrolling } from './screens.ts';

export type PropCtx = {
  wallHeight: number;
  /** The unit's colour, or a neutral one. */
  accent: string;
  /** The place's name, for its name sign. */
  label: string;
  /** A wall segment in the prop's own coordinates; the room handles the cutaway. */
  wall(x0: number, z0: number, x1: number, z1: number, kind: 'glass' | 'solid', door: boolean): void;
  /** A screen whose picture the scene may change later. */
  screen(id: string | null, mesh: THREE.Mesh): void;
  /** The two paper piles of a tray, scaled later to show how much mail waits. */
  tray(id: string, piles: { incoming: THREE.Object3D; outgoing: THREE.Object3D }): void;
  /** A desk's monitor, which lights up while its agent works. */
  monitor(mesh: THREE.Mesh): void;
  /** Where the announcement sounds in a rest place. */
  speaker(at: THREE.Object3D): void;
  /** Run every frame while the floor shows (t in seconds); skipped when motion is reduced. */
  animate(fn: (t: number) => void): void;
};

type Builder = (p: PropL, c: PropCtx, r: () => number) => THREE.Object3D;

const WOOD = '#B07A4A', WOOD_D = '#7A5234', WOOD_L = '#D9B98C', METAL = '#3B4250', STEEL = '#8E99A8';
const WHITE = '#F2F2EE', BLACK = '#1C2027', DARK = '#2A3140', PAPER = '#F7F5EF', SCREEN = '#1A2638';
const TEAL = '#6FE3E0';
const BOOKS = ['#C0392B', '#2E86AB', '#F2A541', '#3FB28F', '#8E6CC0', '#E07A5F', '#5B6B7F', '#D9C8A9'];

/** A cylinder lying along x or z, centred at (x, y, z). */
function lying(axis: 'x' | 'z', r: number, len: number, color: string, x: number, y: number, z: number, shadow = true): THREE.Mesh {
  const m = cyl(r, len, color, 0, 0, 0, { shadow });
  if (axis === 'x') m.rotation.z = Math.PI / 2; else m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  return m;
}

function chair(color: string): THREE.Group {
  const g = new THREE.Group();
  // Five-star base on small wheels.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = box(0.05, 0.04, 0.3, BLACK, Math.sin(a) * 0.14, 0.06, Math.cos(a) * 0.14);
    leg.rotation.y = a;
    g.add(leg, ball(0.035, BLACK, Math.sin(a) * 0.28, 0.035, Math.cos(a) * 0.28));
  }
  g.add(
    cyl(0.035, 0.3, STEEL, 0, 0.1, 0, { low: true }),
    box(0.52, 0.1, 0.5, shade(color, 0.8), 0, 0.4, 0),
    box(0.48, 0.06, 0.46, color, 0, 0.5, 0.01),
    box(0.5, 0.58, 0.1, color, 0, 0.55, -0.24),
    box(0.44, 0.08, 0.08, shade(color, 0.8), 0, 1.13, -0.24),
    box(0.05, 0.05, 0.3, BLACK, -0.27, 0.68, -0.02), box(0.05, 0.05, 0.3, BLACK, 0.27, 0.68, -0.02),
    box(0.04, 0.2, 0.04, BLACK, -0.27, 0.5, 0.05), box(0.04, 0.2, 0.04, BLACK, 0.27, 0.5, 0.05),
  );
  return g;
}

function stool(): THREE.Group {
  return group(cyl(0.2, 0.03, STEEL, 0, 0, 0, { low: true }), cyl(0.03, 0.7, STEEL, 0, 0, 0, { low: true }), cyl(0.19, 0.07, WOOD_D, 0, 0.7, 0));
}

function monitorOn(c: PropCtx, x: number, y: number, z: number, w = 0.62, h = 0.38): THREE.Group {
  const screen = box(w, h, 0.03, '', x, y + 0.1, z + 0.02, { material: glow(SCREEN), shadow: false });
  c.monitor(screen);
  return group(cyl(0.025, 0.12, BLACK, x, y, z, { low: true }), box(w + 0.04, h + 0.04, 0.03, BLACK, x, y + 0.08, z), screen);
}

function wallScreen(c: PropCtx, id: string | null, w: number, h: number): THREE.Group {
  const y0 = Math.max(0.45, c.wallHeight - 0.15 - h);
  const face = box(w, h, 0.02, '', 0, y0, 0.05, { material: glow('#123'), shadow: false });
  c.screen(id, face);
  return group(box(w + 0.12, h + 0.12, 0.06, '#11151C', 0, y0 - 0.06, 0), face);
}

/** Books of mixed sizes along a shelf from x0 to x1 at height y. */
function books(x0: number, x1: number, y: number, z: number, d: number, r: () => number, maxH = 0.3): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  let x = x0;
  while (x < x1 - 0.05) {
    const w = 0.04 + r() * 0.05, h = maxH * (0.65 + r() * 0.35);
    if (r() < 0.12) { x += w * 2; continue; }
    out.push(box(w, h, d, BOOKS[Math.floor(r() * BOOKS.length)], x + w / 2, y, z, { shadow: false }));
    x += w + 0.005;
  }
  return out;
}

/** One server rack: slots with blinking lights and a lit top edge. */
function serverRack(c: PropCtx, r: () => number): THREE.Group {
  const g = group(
    box(0.62, 2.1, 0.95, '#1B1F27', 0, 0, 0),
    box(0.56, 1.94, 0.02, '#232833', 0, 0.08, 0.48, { shadow: false }),
    box(0.62, 0.03, 0.97, '', 0, 2.1, 0, { material: glow(TEAL), shadow: false }),
  );
  const leds: { m: THREE.Mesh; rate: number; phase: number }[] = [];
  for (let i = 0; i < 10; i++) {
    g.add(box(0.52, 0.012, 0.01, '#141820', 0, 0.16 + i * 0.185, 0.495, { shadow: false }));
    const n = 1 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const col = r() < 0.55 ? '#3FE38B' : r() < 0.6 ? TEAL : '#F2A541';
      const led = box(0.035, 0.022, 0.01, '', -0.2 + k * 0.06, 0.22 + i * 0.185, 0.5, { material: glow(col), shadow: false });
      g.add(led);
      if (r() < 0.5) leds.push({ m: led, rate: 1 + r() * 4, phase: r() * 6 });
    }
    g.add(box(0.14, 0.05, 0.01, '#3A4252', 0.16, 0.2 + i * 0.185, 0.5, { shadow: false }));
  }
  c.animate(t => { for (const l of leds) l.m.visible = Math.sin(t * l.rate + l.phase) > -0.4; });
  return g;
}

const CATALOGUE: Record<string, Builder> = {
  desk: (p, c) => {
    // A thick top on a metal frame, a drawer pedestal, two screens and the clutter of real work.
    const top = p.color ? shade(p.color, 0.55) : WOOD;
    const g = group(
      box(1.6, 0.06, 0.8, top, 0, 0.7, 0),
      box(1.62, 0.025, 0.82, shade(top, 0.75), 0, 0.68, 0, { shadow: false }),
      ...[[-0.74, -0.34], [-0.74, 0.34]].map(([x, z]) => box(0.05, 0.68, 0.05, '#3B4250', x, 0, z)),
      box(0.05, 0.05, 0.66, '#3B4250', -0.74, 0.1, 0),
      box(0.44, 0.66, 0.72, shade(top, 0.85), 0.55, 0, 0),
      ...[0.14, 0.34, 0.54].map(y => box(0.4, 0.01, 0.01, shade(top, 0.6), 0.55, y, 0.361, { shadow: false })),
      ...[0.24, 0.44, 0.62].map(y => box(0.1, 0.02, 0.02, '#8E99A8', 0.55, y, 0.37, { shadow: false })),
      box(1.0, 0.36, 0.03, '#3B4250', -0.2, 0.3, -0.36),
      monitorOn(c, -0.2, 0.76, -0.22, 0.64, 0.38),
      monitorOn(c, 0.48, 0.76, -0.16, 0.34, 0.26),
      box(0.46, 0.02, 0.15, '#D8DEE3', -0.2, 0.76, 0.1, { shadow: false }),
      box(0.06, 0.02, 0.1, '#D8DEE3', 0.14, 0.76, 0.12, { shadow: false }),
      box(0.24, 0.05, 0.32, PAPER, -0.62, 0.76, 0.02, { shadow: false }),
      cyl(0.045, 0.1, WHITE, 0.62, 0.76, 0.2, { low: true }),
      cyl(0.06, 0.1, '#E9ECEB', 0.68, 0.76, -0.25), blob(0.1, '#5BAE68', 0.68, 0.94, -0.25),
    );
    const ch = chair(p.color ?? '#3A4656');
    ch.position.z = 0.82; ch.rotation.y = Math.PI;
    g.add(ch);
    return g;
  },

  chair: p => chair(p.color ?? '#3A4656'),

  console: (_p, c) => {
    // My console: three chunky segments in a shallow curve, white tops, lit screens.
    const g = new THREE.Group();
    for (const [x, z, a] of [[0, 0, 0], [-1.5, 0.35, 0.42], [1.5, 0.35, -0.42]] as const) {
      const seg = group(
        box(1.5, 0.68, 0.6, DARK, 0, 0, -0.04),
        box(1.58, 0.08, 0.86, '#EEF2F4', 0, 0.68, 0.04),
        box(1.58, 0.03, 0.03, '', 0, 0.7, 0.48, { material: glow(TEAL), shadow: false }),
        box(1.4, 0.04, 0.02, '', 0, 0.12, 0.27, { material: glow(TEAL), shadow: false }),
        box(0.5, 0.025, 0.16, '#D8DEE3', 0, 0.76, 0.2, { shadow: false }),
      );
      for (const mx of [-0.36, 0.36]) {
        const face = box(0.62, 0.4, 0.02, '', mx, 0.86, -0.18, { material: glow(SCREEN), shadow: false });
        c.screen(null, face);
        seg.add(box(0.12, 0.1, 0.1, BLACK, mx, 0.76, -0.24), box(0.68, 0.46, 0.06, '#151A22', mx, 0.83, -0.22), face);
      }
      seg.position.set(x, 0, z);
      seg.rotation.y = a;
      g.add(seg);
    }
    const ch = chair('#2B3342');
    ch.position.z = 1.15; ch.rotation.y = Math.PI;
    g.add(ch);
    return g;
  },

  wall_screen: (p, c) => wallScreen(c, p.screen, p.size?.[0] ?? 3, p.size?.[1] ?? 1.6),

  glass_room: (p, c) => {
    const [w, d] = p.size ?? [5, 5];
    const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
    c.wall(x0, z0, x1, z0, 'glass', false);
    c.wall(x1, z0, x1, z1, 'glass', false);
    c.wall(x1, z1, x0, z1, 'glass', true);
    c.wall(x0, z1, x0, z0, 'glass', false);
    return group(box(w - 0.2, 0.012, d - 0.2, '#232B3A', 0, 0.002, 0, { shadow: false }));
  },

  tray: (p, c) => {
    const accent = p.color ?? c.accent;
    const incoming = group(box(0.4, 1, 0.28, PAPER, 0, 0, 0, { shadow: false }));
    const outgoing = group(box(0.4, 1, 0.28, '#FFF4D6', 0, 0, 0, { shadow: false }));
    incoming.position.set(0, 0.79, 0.02);
    outgoing.position.set(0, 0.97, 0.02);
    incoming.scale.y = outgoing.scale.y = 0.001;
    incoming.visible = outgoing.visible = false;
    if (p.tray) c.tray(p.tray, { incoming, outgoing });
    return group(
      box(0.7, 0.72, 0.5, WOOD_D, 0, 0, 0),
      box(0.56, 0.03, 0.4, accent, 0, 0.75, 0.02),
      box(0.56, 0.06, 0.03, accent, 0, 0.75, 0.21),
      box(0.04, 0.2, 0.04, STEEL, -0.26, 0.75, -0.15, { shadow: false }),
      box(0.04, 0.2, 0.04, STEEL, 0.26, 0.75, -0.15, { shadow: false }),
      box(0.56, 0.03, 0.4, shade(accent, 0.75), 0, 0.93, 0.02),
      incoming, outgoing,
    );
  },

  bookshelf: (_p, _c, r) => {
    const g = group(
      box(1.2, 2.0, 0.04, WOOD_D, 0, 0, -0.16),
      box(0.04, 2.0, 0.36, WOOD, -0.58, 0, 0),
      box(0.04, 2.0, 0.36, WOOD, 0.58, 0, 0),
    );
    for (let i = 0; i < 5; i++) {
      g.add(box(1.12, 0.03, 0.34, WOOD, 0, 0.05 + i * 0.47, 0, { shadow: false }));
      if (i < 4) for (const b of books(-0.55, 0.55, 0.08 + i * 0.47, 0, 0.26, r)) g.add(b);
    }
    return g;
  },

  plant: (_p, _c, r) => {
    const s = 0.9 + r() * 0.35;
    const g = group(
      cyl(0.24, 0.08, '#E9ECEB', 0, 0, 0),
      cyl(0.22, 0.36, '#F4F5F3', 0, 0.06, 0),
      cyl(0.2, 0.03, '#4A3A2C', 0, 0.4, 0, { shadow: false }),
    );
    const greens = ['#4E9A5B', '#3F8350', '#5BAE68', '#46905A', '#67B874'];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + r();
      const rr = i === 0 ? 0 : 0.14 + r() * 0.06;
      g.add(blob((0.2 + r() * 0.1) * s, greens[i % greens.length], Math.sin(a) * rr, (0.6 + r() * 0.45) * s + 0.1, Math.cos(a) * rr));
    }
    return g;
  },

  safe: () => group(
    box(0.7, 0.9, 0.6, '#3B4250', 0, 0, 0),
    box(0.58, 0.76, 0.02, '#4A5262', 0, 0.07, 0.3),
    lying('z', 0.09, 0.04, '#D4AF37', 0.05, 0.5, 0.32),
    box(0.04, 0.2, 0.04, '#D4AF37', -0.18, 0.4, 0.33),
  ),

  filing_cabinet: () => {
    const g = group(box(0.5, 1.3, 0.6, STEEL, 0, 0, 0));
    for (let i = 0; i < 4; i++) {
      g.add(box(0.46, 0.012, 0.01, '#6B7584', 0, 0.05 + i * 0.31, 0.3, { shadow: false }));
      g.add(box(0.14, 0.03, 0.03, '#596270', 0, 0.2 + i * 0.31, 0.31, { shadow: false }));
    }
    return g;
  },

  chart_board: () => {
    const g = group(
      box(0.04, 1.9, 0.04, STEEL, -0.75, 0, 0),
      box(0.04, 1.9, 0.04, STEEL, 0.75, 0, 0),
      box(1.6, 1.0, 0.04, '#E9ECEF', 0, 0.85, 0.02),
    );
    const bars = [0.35, 0.55, 0.42, 0.7, 0.3];
    bars.forEach((h, i) => g.add(box(0.16, h, 0.02, i === 3 ? '#E07A5F' : '#3FB28F', -0.5 + i * 0.25, 0.95, 0.05, { shadow: false })));
    return g;
  },

  side_table: () => group(box(0.6, 0.55, 0.6, WOOD, 0, 0, 0)),

  coin_stacks: (_p, _c, r) => {
    const g = group(box(0.6, 0.55, 0.6, WOOD, 0, 0, 0), box(0.16, 0.03, 0.22, '#2B2F36', 0.15, 0.55, 0.12, { shadow: false }));
    for (let i = 0; i < 4; i++) g.add(cyl(0.055, 0.04 + r() * 0.18, '#D4AF37', -0.18 + (i % 2) * 0.13, 0.55, -0.12 + Math.floor(i / 2) * 0.13, { low: true }));
    return g;
  },

  rug: p => {
    const [w, d] = p.size ?? [3, 2];
    // Softened towards grey so a strong unit colour does not glare.
    const col = mix(p.color ?? '#8A94A6', '#9AA0A8', 0.35);
    return group(box(w, 0.012, d, shade(col, 0.75), 0, 0, 0, { shadow: false }), box(w - 0.3, 0.016, d - 0.3, col, 0, 0, 0, { shadow: false }));
  },

  shelves: (_p, _c, r) => {
    const g = new THREE.Group();
    for (const x of [-0.97, 0.97]) for (const z of [-0.22, 0.22]) g.add(box(0.05, 2.2, 0.05, '#5E6773', x, 0, z));
    for (let i = 0; i < 5; i++) {
      g.add(box(2.0, 0.03, 0.5, '#7D8794', 0, 0.12 + i * 0.5, 0, { shadow: false }));
      if (i === 4) continue;
      let x = -0.9;
      while (x < 0.85) {
        const kind = r();
        if (kind < 0.45) {
          const w = 0.3 + r() * 0.15;
          g.add(box(w, 0.3, 0.38, r() < 0.5 ? '#C9A66B' : '#B8925A', x + w / 2, 0.15 + i * 0.5, 0, { shadow: false }));
          x += w + 0.04;
        } else if (kind < 0.85) {
          for (const b of books(x, x + 0.35, 0.15 + i * 0.5, 0, 0.3, r, 0.34)) g.add(b);
          x += 0.4;
        } else x += 0.25;
      }
    }
    return g;
  },

  archive_boxes: (_p, _c, r) => {
    const g = new THREE.Group();
    const n = 3 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const x = (i % 2) * 0.5 - 0.25, y = Math.floor(i / 2) * 0.36, rot = (r() - 0.5) * 0.3;
      const b = group(box(0.46, 0.34, 0.36, i % 3 ? '#C9A66B' : '#B8925A', 0, 0, 0), box(0.48, 0.03, 0.38, '#A9874F', 0, 0.33, 0, { shadow: false }));
      b.position.set(x, y, 0); b.rotation.y = rot;
      g.add(b);
    }
    return g;
  },

  terminal: (p, c) => {
    const face = box(0.6, 0.42, 0.02, '', 0, 0, 0, { material: glow('#123'), shadow: false });
    c.screen(p.screen, face);
    const head = group(box(0.7, 0.52, 0.1, '#2B313B', 0, -0.05, -0.06), face);
    head.position.set(0, 1.12, 0.05);
    head.rotation.x = -0.4;
    return group(
      box(0.7, 0.95, 0.5, '#3B4250', 0, 0, -0.02),
      box(0.72, 0.04, 0.52, '#2B313B', 0, 0.95, -0.02),
      box(0.5, 0.02, 0.18, '#59626F', 0, 0.97, 0.12, { shadow: false }),
      head,
    );
  },

  ladder: () => {
    const g = group(box(0.05, 2.3, 0.05, WOOD_L, -0.22, 0, 0), box(0.05, 2.3, 0.05, WOOD_L, 0.22, 0, 0));
    for (let i = 0; i < 6; i++) g.add(box(0.44, 0.04, 0.04, WOOD_L, 0, 0.25 + i * 0.36, 0, { shadow: false }));
    g.rotation.x = -0.15;
    return group(g);
  },

  blackboard: () => {
    const g = group(
      box(2.6, 1.3, 0.05, WOOD_D, 0, 0.85, 0),
      box(2.44, 1.14, 0.02, '#2F4F3E', 0, 0.93, 0.03, { shadow: false }),
      box(2.4, 0.04, 0.1, WOOD_D, 0, 0.85, 0.06, { shadow: false }),
    );
    for (const [x, y, w, a] of [[-0.6, 1.6, 0.9, 0.05], [-0.4, 1.4, 1.2, -0.03], [0.5, 1.7, 0.6, 0], [0.55, 1.3, 0.8, 0.12], [-0.7, 1.15, 0.5, 0]]) {
      const s = box(w, 0.025, 0.005, '#E9F0EA', x, y, 0.045, { shadow: false });
      s.rotation.z = a;
      g.add(s);
    }
    return g;
  },

  globe: () => {
    const g = group(box(0.45, 0.6, 0.45, WOOD_D, 0, 0, 0), cyl(0.04, 0.12, '#B08D57', 0, 0.6, 0, { low: true }), ball(0.26, '#4D86C9', 0, 0.98, 0));
    for (const [x, y, z, rr] of [[0.12, 1.05, 0.18, 0.1], [-0.15, 0.92, 0.15, 0.09], [0.05, 0.86, -0.2, 0.11]]) g.add(ball(rr, '#6DAA5C', x, y, z));
    return g;
  },

  lamp: () => group(
    cyl(0.18, 0.03, BLACK, 0, 0, 0),
    cyl(0.02, 1.45, '#3B4250', 0, 0.03, 0, { low: true }),
    (() => { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.26, 0.32, 14, 1, true), glow('#FFE7B0')); s.position.y = 1.55; return s; })(),
  ),

  trophy_case: () => {
    const g = group(
      box(1.7, 1.95, 0.45, WOOD_D, 0, 0, -0.02),
      box(1.56, 1.75, 0.02, '', 0, 0.12, 0.21, { material: glass('#DDEEF5', 0.25), shadow: false }),
    );
    for (let i = 0; i < 3; i++) {
      g.add(box(1.56, 0.03, 0.38, WOOD, 0, 0.1 + i * 0.6, 0, { shadow: false }));
      for (let k = 0; k < 3; k++) {
        const x = -0.5 + k * 0.5, y = 0.13 + i * 0.6, gold = (i + k) % 3 === 0 ? '#C0C0C0' : '#D4AF37';
        g.add(box(0.14, 0.06, 0.14, '#3B2A1E', x, y, 0, { shadow: false }), cyl(0.025, 0.12, gold, x, y + 0.06, 0, { low: true }), cyl(0.09, 0.14, gold, x, y + 0.18, 0, { shadow: false }));
      }
    }
    return g;
  },

  notice_board: (_p, _c, r) => {
    const g = group(box(1.9, 1.15, 0.04, WOOD_D, 0, 1.0, 0), box(1.78, 1.03, 0.02, '#C49A6C', 0, 1.06, 0.025, { shadow: false }));
    const notes = ['#FFF07A', '#7ED3F7', '#F7A1C4', '#B6F09C', '#FFFFFF'];
    for (let i = 0; i < 9; i++) {
      const n = box(0.22 + r() * 0.12, 0.22 + r() * 0.08, 0.01, notes[i % notes.length], -0.7 + (i % 5) * 0.35, 1.15 + Math.floor(i / 5) * 0.45 + r() * 0.08, 0.04, { shadow: false });
      n.rotation.z = (r() - 0.5) * 0.3;
      g.add(n);
    }
    return g;
  },

  easel: () => {
    const legs = new THREE.Group();
    for (const [x, a] of [[-0.3, 0.12], [0.3, -0.12]] as const) { const l = box(0.04, 1.7, 0.04, WOOD_L, x, 0, 0); l.rotation.z = a; legs.add(l); }
    const back = box(0.04, 1.6, 0.04, WOOD_L, 0, 0, -0.35); back.rotation.x = 0.22;
    const canvas = group(box(0.85, 0.65, 0.03, WHITE, 0, 0, 0), ball(0.12, '#E07A5F', -0.15, 0.35, 0.03), ball(0.09, '#5B9BFF', 0.18, 0.25, 0.03), ball(0.08, '#F2A541', 0.05, 0.45, 0.03));
    canvas.position.set(0, 0.8, 0.06); canvas.rotation.x = -0.1;
    return group(legs, back, box(0.8, 0.05, 0.12, WOOD_L, 0, 0.78, 0.06), canvas);
  },

  guitar: () => {
    const body = group(cyl(0.2, 0.09, '#B5562F', 0, 0, 0), cyl(0.15, 0.09, '#B5562F', 0, 0, -0.3), cyl(0.06, 0.095, BLACK, 0, 0, -0.12, { shadow: false }));
    body.rotation.x = Math.PI / 2;
    body.position.set(0, 0.45, 0);
    const neck = box(0.06, 0.7, 0.03, WOOD_D, 0, 0.6, 0.05);
    const g = group(box(0.3, 0.04, 0.3, BLACK, 0, 0, 0.1), body, neck);
    g.rotation.x = -0.12;
    return g;
  },

  kitchen_counter: (p, _c, r) => {
    const [w, d] = p.size ?? [3, 0.7];
    const g = group(
      box(w, 0.86, d, WHITE, 0, 0, 0),
      box(w + 0.04, 0.05, d + 0.04, '#CFCBC3', 0, 0.86, 0),
      box(w, 0.5, 0.03, '#E6EEF0', 0, 0.91, -d / 2 + 0.015, { shadow: false }),
      box(0.6, 0.02, 0.42, '#9AA3AD', -w / 4, 0.905, 0.02, { shadow: false }),
      box(0.04, 0.3, 0.04, STEEL, -w / 4, 0.91, -0.22),
      box(0.45, 0.03, 0.3, WOOD_L, w / 8, 0.91, 0.05, { shadow: false }),
      cyl(0.18, 0.08, WHITE, w / 3, 0.91, 0.02),
    );
    for (let i = 0; i < Math.floor(w / 0.6); i++) g.add(box(0.012, 0.7, 0.01, '#D8D8D2', -w / 2 + 0.6 * (i + 1), 0.08, d / 2, { shadow: false }));
    const fruit = ['#E74C3C', '#F39C12', '#7DBE4C', '#F1C40F'];
    for (let i = 0; i < 5; i++) g.add(ball(0.06, fruit[i % 4], w / 3 + (r() - 0.5) * 0.18, 1.02, 0.02 + (r() - 0.5) * 0.18));
    for (let i = 0; i < 3; i++) g.add(ball(0.05, ['#7DBE4C', '#E74C3C', '#F39C12'][i], w / 8 - 0.1 + i * 0.1, 0.97, 0.05));
    return g;
  },

  fridge: () => group(
    box(0.75, 1.85, 0.7, '#E8ECEF', 0, 0, 0),
    box(0.74, 0.012, 0.01, '#B9C1C8', 0, 1.2, 0.351, { shadow: false }),
    box(0.03, 0.35, 0.04, STEEL, 0.3, 1.32, 0.37),
    box(0.03, 0.5, 0.04, STEEL, 0.3, 0.55, 0.37),
  ),

  meal_board: () => {
    const g = group(box(1.8, 1.1, 0.04, '#D9DDE0', 0, 0.95, 0), box(1.7, 1.0, 0.02, WHITE, 0, 1.0, 0.025, { shadow: false }));
    const food = ['#E74C3C', '#7DBE4C', '#F39C12'];
    for (let i = 0; i < 6; i++) {
      const x = -0.55 + (i % 3) * 0.55, y = 1.25 + Math.floor(i / 3) * -0.45 + 0.2;
      g.add(lying('z', 0.17, 0.01, '#F4F4F4', x, y, 0.04, false), lying('z', 0.08, 0.012, food[i % 3], x + 0.03, y, 0.05, false));
    }
    return g;
  },

  body_scale: () => group(box(0.36, 0.05, 0.36, '#E8ECEF', 0, 0, 0), box(0.12, 0.01, 0.06, '', 0, 0.05, -0.1, { material: glow('#6FE3E0'), shadow: false })),

  cafe_bar: (p, c) => {
    // Slatted wood front, stone top, a chrome espresso machine, grinder, cups, a lit pastry case, a menu board and stools.
    const [w, d] = p.size ?? [4, 0.8];
    const g = group(box(w, 1.0, d, '#5E3B26', 0, 0, 0), box(w + 0.1, 0.06, d + 0.12, '#D9D6CF', 0, 1.0, 0.02));
    for (let i = 0; i < Math.floor(w / 0.18); i++) g.add(box(0.06, 0.9, 0.02, '#7A5234', -w / 2 + 0.12 + i * 0.18, 0.05, d / 2 + 0.01, { shadow: false }));
    const mx = -w / 2 + 0.7;
    g.add(
      box(0.75, 0.5, 0.45, '#B9C1C8', mx, 1.06, -0.12),
      box(0.75, 0.06, 0.45, '#8E99A8', mx, 1.56, -0.12),
      box(0.3, 0.06, 0.04, '', mx, 1.42, 0.11, { material: glow('#F2A541'), shadow: false }),
      cyl(0.04, 0.12, '#3B4250', mx - 0.18, 1.18, 0.12), cyl(0.04, 0.12, '#3B4250', mx + 0.18, 1.18, 0.12),
      cyl(0.09, 0.4, '#2B2F36', mx + 0.6, 1.06, -0.15), cone(0.12, 0.18, '#2B2F36', mx + 0.6, 1.46, -0.15),
    );
    for (let i = 0; i < 6; i++) g.add(cyl(0.045, 0.09, WHITE, mx + 0.95 + (i % 3) * 0.11, 1.06 + Math.floor(i / 3) * 0.09, 0.1, { low: true }));
    const caseX = w / 2 - 0.85;
    g.add(
      box(1.3, 0.45, 0.5, '', caseX, 1.06, -0.05, { material: glass('#E8F4F8', 0.3), shadow: false }),
      box(1.3, 0.03, 0.5, '', caseX, 1.5, -0.05, { material: glow('#FFE7B0'), shadow: false }),
      box(1.24, 0.02, 0.44, '#EEF2F4', caseX, 1.25, -0.05, { shadow: false }),
    );
    const cakes = ['#E8B4BC', '#C68B59', '#F3E1A9', '#9B6A4A', '#F7D154', '#D98BA8'];
    for (let i = 0; i < 10; i++) g.add(cyl(0.07, 0.07, cakes[i % cakes.length], caseX - 0.48 + (i % 5) * 0.24, 1.08 + Math.floor(i / 5) * 0.19, -0.05, { shadow: false }));
    // Menu board above the back of the bar.
    const menu = group(box(2.0, 0.7, 0.04, '#1C2027', 0, 0, 0));
    for (let k = 0; k < 5; k++) menu.add(box(0.7 + (k % 2) * 0.3, 0.04, 0.01, k === 0 ? (p.color ?? c.accent) : '#E9F0EA', -0.2, 0.55 - k * 0.11, 0.025, { shadow: false }));
    menu.position.set(-w / 2 + 1.4, c.wallHeight - 0.9, -d / 2 - 0.1);
    g.add(menu);
    const n = Math.max(2, Math.floor(w / 1.0));
    for (let i = 0; i < n; i++) { const st = stool(); st.position.set(-w / 2 + (i + 0.5) * (w / n), 0, d / 2 + 0.45); g.add(st); }
    return g;
  },

  coffee_machine: () => group(box(0.45, 0.5, 0.4, '#3B4250', 0, 0.9, 0), box(0.3, 0.1, 0.05, '', 0, 1.2, 0.21, { material: glow('#F2A541'), shadow: false })),

  cafe_table: () => {
    const g = group(cyl(0.22, 0.03, BLACK, 0, 0, 0), cyl(0.03, 0.72, METAL, 0, 0, 0, { low: true }), cyl(0.4, 0.04, WHITE, 0, 0.72, 0), cyl(0.04, 0.08, WHITE, 0.1, 0.76, 0.05, { low: true }));
    for (const a of [0, Math.PI]) {
      const ch = group(box(0.4, 0.05, 0.4, WOOD_L, 0, 0.45, 0), box(0.4, 0.45, 0.04, WOOD_L, 0, 0.48, -0.18));
      for (const [x, z] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) ch.add(box(0.03, 0.45, 0.03, METAL, x, 0, z));
      ch.position.set(Math.sin(a) * 0.7, 0, Math.cos(a) * 0.7);
      ch.rotation.y = a + Math.PI;
      g.add(ch);
    }
    return g;
  },

  sofa: p => {
    // Chunky: a plinth on feet, three seat cushions, three back cushions, round-topped arms.
    const col = p.color ?? '#4A5363', dk = shade(col, 0.78), lt = shade(col, 1.12);
    const g = group(box(2.3, 0.3, 0.95, dk, 0, 0.08, 0));
    for (const x of [-1.05, 1.05]) for (const z of [-0.38, 0.38]) g.add(box(0.07, 0.08, 0.07, BLACK, x, 0, z));
    for (let i = 0; i < 3; i++) {
      g.add(box(0.62, 0.16, 0.66, lt, -0.64 + i * 0.64, 0.38, 0.1));
      const back = box(0.62, 0.5, 0.2, col, -0.64 + i * 0.64, 0.4, -0.3);
      back.rotation.x = -0.12;
      g.add(back);
    }
    for (const x of [-1.05, 1.05]) g.add(box(0.2, 0.32, 0.95, dk, x, 0.38, 0), lying('z', 0.1, 0.95, dk, x, 0.7, 0));
    return g;
  },

  armchair: p => {
    const col = p.color ?? '#4A5363', dk = shade(col, 0.78), lt = shade(col, 1.12);
    const g = group(box(1.0, 0.3, 0.9, dk, 0, 0.08, 0), box(0.62, 0.16, 0.62, lt, 0, 0.38, 0.08));
    const back = box(0.66, 0.5, 0.2, col, 0, 0.4, -0.28);
    back.rotation.x = -0.12;
    g.add(back);
    for (const x of [-0.41, 0.41]) g.add(box(0.18, 0.32, 0.9, dk, x, 0.38, 0), lying('z', 0.09, 0.9, dk, x, 0.7, 0));
    for (const x of [-0.42, 0.42]) for (const z of [-0.36, 0.36]) g.add(box(0.06, 0.08, 0.06, BLACK, x, 0, z));
    return g;
  },

  coffee_table: () => group(
    box(1.3, 0.08, 0.72, '#363C46', 0, 0.3, 0),
    box(1.22, 0.3, 0.64, '#2B3038', 0, 0, 0),
    box(0.34, 0.04, 0.24, WHITE, -0.3, 0.38, 0.02, { shadow: false }),
    box(0.3, 0.03, 0.22, '#E07A5F', -0.3, 0.42, 0.04, { shadow: false }),
    cyl(0.05, 0.1, WHITE, 0.32, 0.38, 0.08, { low: true, shadow: false }),
    blob(0.1, '#5BAE68', 0.1, 0.46, -0.15),
  ),

  bean_bag: p => { const b = ball(0.42, p.color ?? '#F2A541', 0, 0.25, 0); b.scale.y = 0.5; return group(b); },

  water_cooler: () => group(
    box(0.36, 0.95, 0.36, WHITE, 0, 0, 0),
    cyl(0.15, 0.42, '', 0, 0.95, 0, { material: glass('#7FC4E8', 0.55), shadow: false }),
    box(0.06, 0.04, 0.04, '#3B82C4', 0.08, 0.75, 0.19, { shadow: false }),
  ),

  speaker: (_p, c) => {
    const y = c.wallHeight - 0.47;
    const mark = new THREE.Object3D();
    mark.position.set(0, y, 0.25);
    c.speaker(mark);
    return group(box(0.38, 0.26, 0.2, '#2B313B', 0, y - 0.13, 0), lying('z', 0.09, 0.02, '#596270', 0, y, 0.11, false), mark);
  },

  mirror: p => {
    const [w, h] = p.size ?? [4, 2];
    return group(box(w + 0.08, h + 0.08, 0.04, '#9AA3AD', 0, 0.26, 0), box(w, h, 0.02, '#D6E7EE', 0, 0.3, 0.025, { shadow: false }));
  },

  dumbbell_rack: () => {
    const g = group(box(1.9, 0.08, 0.5, BLACK, 0, 0.35, 0), box(1.9, 0.08, 0.5, BLACK, 0, 0.7, -0.05));
    for (const x of [-0.9, 0.9]) g.add(box(0.06, 0.8, 0.5, METAL, x, 0, 0));
    for (let tier = 0; tier < 2; tier++) for (let i = 0; i < 6; i++) {
      const s = 0.06 + i * 0.008, x = -0.78 + i * 0.31, y = 0.43 + tier * 0.35 + s, z = -tier * 0.05;
      g.add(lying('z', s, 0.07, '#2B2F36', x, y, z - 0.11, false), lying('z', s, 0.07, '#2B2F36', x, y, z + 0.11, false), lying('z', 0.02, 0.22, STEEL, x, y, z, false));
    }
    return g;
  },

  squat_rack: () => {
    // A power rack on a lifting platform: uprights with holes, J-hooks, a loaded bar and plates stored on the back.
    const g = group(box(1.8, 0.05, 1.8, '#6E4A2E', 0, 0, 0), box(1.0, 0.052, 1.8, '#2B2F36', 0, 0, 0, { shadow: false }));
    for (const x of [-0.62, 0.62]) for (const z of [-0.6, 0.6]) {
      g.add(box(0.08, 2.3, 0.08, '#1C2027', x, 0.05, z));
      for (let k = 0; k < 9; k++) g.add(box(0.02, 0.02, 0.01, '#596270', x, 0.6 + k * 0.17, z + (z > 0 ? 0.045 : -0.045), { shadow: false }));
    }
    for (const z of [-0.6, 0.6]) g.add(box(1.32, 0.08, 0.08, '#1C2027', 0, 2.27, z));
    for (const x of [-0.62, 0.62]) g.add(box(0.08, 0.08, 1.28, '#1C2027', x, 2.27, 0), box(0.08, 0.06, 0.16, '#C0392B', x, 1.32, 0.66));
    g.add(lying('x', 0.022, 2.1, STEEL, 0, 1.4, 0.66));
    for (const [x, r, col] of [[-0.86, 0.23, '#1C2027'], [-0.93, 0.2, '#C0392B'], [0.86, 0.23, '#1C2027'], [0.93, 0.2, '#C0392B']] as const) g.add(lying('x', r, 0.05, col, x, 1.4, 0.66));
    for (const [y, r, col] of [[0.5, 0.23, '#1C2027'], [0.95, 0.2, '#2E86AB']] as const) {
      g.add(lying('x', 0.02, 0.22, STEEL, -0.75, y, -0.6), lying('x', r, 0.05, col, -0.8, y, -0.6), lying('x', 0.02, 0.22, STEEL, 0.75, y, -0.6), lying('x', r, 0.05, col, 0.8, y, -0.6));
    }
    return g;
  },

  weight_bench: () => group(
    box(0.32, 0.1, 1.2, '#2B2F36', 0, 0.42, 0),
    box(0.06, 0.42, 0.06, METAL, 0, 0, -0.45), box(0.06, 0.42, 0.06, METAL, 0, 0, 0.45),
    box(0.45, 0.04, 0.08, METAL, 0, 0, -0.45), box(0.45, 0.04, 0.08, METAL, 0, 0, 0.45),
  ),

  treadmill: (_p, c) => {
    // Deck and belt, a motor hood, side rails and a lit console.
    const scr = box(0.42, 0.22, 0.02, '', 0, 1.36, 0.73, { material: glow(SCREEN), shadow: false });
    scr.rotation.x = 0.35;
    c.screen(null, scr);
    return group(
      box(0.85, 0.22, 2.0, '#2B2F36', 0, 0, 0),
      box(0.62, 0.03, 1.7, '#1C2027', 0, 0.22, -0.08, { shadow: false }),
      box(0.85, 0.3, 0.35, '#3B4250', 0, 0.05, 0.85),
      box(0.06, 1.1, 0.06, '#59626F', -0.38, 0.22, 0.8), box(0.06, 1.1, 0.06, '#59626F', 0.38, 0.22, 0.8),
      box(0.05, 0.05, 0.6, '#59626F', -0.38, 1.0, 0.52), box(0.05, 0.05, 0.6, '#59626F', 0.38, 1.0, 0.52),
      box(0.85, 0.3, 0.16, '#2B2F36', 0, 1.25, 0.8),
      box(0.85, 0.02, 0.02, '', 0, 0.23, -1.0, { material: glow('#5B9BFF'), shadow: false }),
      scr,
    );
  },

  exercise_bike: () => {
    const wheel = lying('x', 0.25, 0.06, '#2B2F36', 0, 0.35, 0.4);
    return group(
      box(0.5, 0.06, 1.1, '#2B2F36', 0, 0, 0),
      wheel,
      box(0.08, 0.85, 0.08, '#C0392B', 0, 0.06, -0.25),
      box(0.25, 0.08, 0.32, BLACK, 0, 0.9, -0.28),
      box(0.08, 1.0, 0.08, '#C0392B', 0, 0.06, 0.45),
      box(0.5, 0.05, 0.08, BLACK, 0, 1.05, 0.45),
    );
  },

  yoga_mat: p => {
    const col = p.color ?? '#81B29A';
    const roll = lying('x', 0.08, 0.6, col, 0, 0.08, -0.95);
    return group(box(0.6, 0.012, 1.8, col, 0, 0, 0, { shadow: false }), roll);
  },

  kettlebells: () => {
    const g = new THREE.Group();
    const cols = ['#2B2F36', '#C0392B', '#2E86AB', '#F2A541'];
    cols.forEach((c, i) => {
      const s = 0.1 + i * 0.025, x = -0.45 + i * 0.3;
      const handle = new THREE.Mesh(new THREE.TorusGeometry(s * 0.6, 0.02, 6, 12, Math.PI), mat(c));
      handle.position.set(x, s * 1.7, 0);
      g.add(ball(s, c, x, s, 0), handle);
    });
    return g;
  },

  lockers: () => {
    const g = new THREE.Group();
    const doors = ['#D7DEE3', '#E07A5F', '#D7DEE3', '#D7DEE3', '#E07A5F', '#D7DEE3'];
    doors.forEach((c, i) => {
      const x = -1.0 + i * 0.4;
      g.add(box(0.39, 1.9, 0.45, c, x, 0, 0));
      for (let k = 0; k < 3; k++) g.add(box(0.2, 0.015, 0.01, '#8E99A8', x, 1.6 + k * 0.05, 0.226, { shadow: false }));
      g.add(box(0.03, 0.12, 0.03, '#596270', x + 0.12, 1.0, 0.24, { shadow: false }));
    });
    return g;
  },

  server_rack: (_p, c, r) => serverRack(c, r),

  holo_table: (p, c, r) => CATALOGUE.hologram(p, c, r),

  /** A curved wall of five angled screens: my mail, then the departments shared out over four boards. Raised above the console (13 Oct). */
  screen_wall: (p, c) => {
    const [w, h] = p.size ?? [12, 2];
    const n = 5, gap = 0.12, pw = (w - gap * (n - 1)) / n, step = 0.2;
    const g = new THREE.Group();
    for (let i = 0; i < n; i++) {
      const k = i - (n - 1) / 2;
      const panel = new THREE.Group();
      const id = i === 0 ? 'mail' : `boards:${i - 1}/${n - 1}`;
      const face = box(pw, h, 0.02, '', 0, SCREEN_WALL_BASE, 0.09, { material: glow(SCREEN), shadow: false });
      c.screen(id, face);
      panel.add(
        box(pw + 0.12, SCREEN_WALL_BASE + h + 0.18, 0.16, '#222936', 0, 0, 0),
        box(pw + 0.12, 0.05, 0.18, '', 0, SCREEN_WALL_BASE + h + 0.13, 0.01, { material: glow(TEAL), shadow: false }),
        box(pw - 0.2, 0.05, 0.03, '', 0, SCREEN_WALL_BASE - 0.25, 0.09, { material: glow(i === 0 ? '#F2A93B' : TEAL), shadow: false }),
        face,
      );
      // The ends come forward and turn inwards, so the wall curves around the room.
      panel.position.set(k * (pw + gap) * Math.cos(k * step * 0.5), 0, -0.4 + k * k * 0.16);
      panel.rotation.y = -k * step;
      g.add(panel);
    }
    return g;
  },

  /** A raised round platform with a glowing rim, and a glowing ring on the floor around it. */
  platform: p => {
    const rr = p.size?.[0] ?? 2.6;
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(rr + 0.06, rr + 0.1, 0.14, 56), mat('#2A3140'));
    base.position.y = 0.07; base.receiveShadow = true; base.castShadow = true;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, 0.05, 56), mat('#E8EEF0'));
    top.position.y = 0.155; top.receiveShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(rr - 0.02, 0.03, 8, 72), glow(TEAL));
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.18;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rr + 0.65, 0.025, 6, 80), glow(TEAL));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.012;
    const wash = new THREE.Mesh(new THREE.CircleGeometry(rr + 1.0, 64), new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.1, depthWrite: false, toneMapped: false }));
    wash.rotation.x = -Math.PI / 2; wash.position.y = 0.008;
    g.add(wash, base, top, rim, ring);
    return g;
  },

  /** A round projector with a cone of light and slowly turning panels: today's brief. */
  hologram: (_p, c) => {
    const g = group(
      cyl(0.8, 0.12, '#1E2430', 0, 0, 0),
      cyl(0.62, 0.26, '#2A3140', 0, 0.12, 0),
      cyl(0.5, 0.02, '', 0, 0.38, 0, { material: glow('#BFF7F5'), shadow: false }),
    );
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.03, 8, 48), glow(TEAL));
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.38;
    const floorRing = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.02, 6, 64), glow(TEAL));
    floorRing.rotation.x = Math.PI / 2; floorRing.position.y = 0.012;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.0, 0.5, 2.0, 32, 1, true),
      new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }),
    );
    beam.position.y = 0.4 + 1.0;
    const core = cyl(0.04, 1.9, '', 0, 0.4, 0, { material: glow('#BFF7F5'), shadow: false });
    const panels = new THREE.Group();
    panels.position.y = 1.6;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 1.1), briefPanel(i));
      pl.position.set(Math.sin(a) * 0.42, 0, Math.cos(a) * 0.42);
      pl.rotation.y = a;
      panels.add(pl);
    }
    g.add(rim, floorRing, beam, core, panels);
    // Three white stools around it.
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      g.add(cyl(0.2, 0.45, '#EEF2F4', Math.sin(a) * 1.6, 0, Math.cos(a) * 1.6), cyl(0.21, 0.04, '#2A3140', Math.sin(a) * 1.6, 0.45, Math.cos(a) * 1.6));
    }
    c.animate(t => {
      panels.rotation.y = t * 0.35;
      panels.position.y = 1.6 + Math.sin(t * 1.4) * 0.05;
    });
    return g;
  },

  /** A row of server racks side by side, with a cable tray on top. */
  server_row: (p, c, r) => {
    const [w] = p.size ?? [4, 0.95];
    const n = Math.max(1, Math.floor(w / 0.66));
    const g = new THREE.Group();
    for (let i = 0; i < n; i++) {
      const rack = serverRack(c, r);
      rack.position.x = (i - (n - 1) / 2) * 0.66;
      g.add(rack);
    }
    g.add(box(n * 0.66, 0.08, 0.3, '#3B4250', 0, 2.22, -0.2), box(n * 0.66, 0.03, 0.04, '', 0, 2.12, 0.47, { material: glow(TEAL), shadow: false }));
    return g;
  },

  /** A warm corner office: wood floor and low walls on its two open sides, with a door gap. */
  corner_office: p => {
    const [w, d] = p.size ?? [6, 5];
    const H = 1.15, t = 0.16, wallC = '#ECE8E1', capC = '#9A6B43';
    const low = (len: number, x: number, z: number, along: 'x' | 'z') => group(
      along === 'x' ? box(len, H, t, wallC, x, 0, z) : box(t, H, len, wallC, x, 0, z),
      along === 'x' ? box(len + 0.02, 0.06, t + 0.04, capC, x, H, z) : box(t + 0.04, 0.06, len + 0.02, capC, x, H, z),
    );
    // The same walls the layout routes walkers round (`propWalls`).
    const door = 1.3, side = (d - door) / 2;
    return group(
      floorPatch(w, d, 'wood', -w / 2, 0.012, -d / 2),
      low(w, 0, -d / 2 + t / 2, 'x'),
      low(side, -w / 2 + t / 2, -d / 2 + side / 2, 'z'),
      low(side, -w / 2 + t / 2, d / 2 - side / 2, 'z'),
      box(w * 0.55, 0.014, d * 0.45, '#A35D3F', 0.4, 0.015, 0.5, { shadow: false }),
    );
  },

  /** A large wood desk with a drawer pedestal, a monitor, a lamp and a leather chair. */
  exec_desk: (_p, c) => {
    const top = '#B98A5E', side = '#2B2F36';
    const g = group(
      box(2.0, 0.07, 0.9, top, 0, 0.72, 0),
      box(0.06, 0.72, 0.84, side, -0.96, 0, 0),
      box(0.55, 0.72, 0.8, shade(top, 0.85), 0.68, 0, 0),
      box(0.5, 0.01, 0.01, '#6E4E33', 0.68, 0.48, 0.405, { shadow: false }),
      box(0.5, 0.01, 0.01, '#6E4E33', 0.68, 0.24, 0.405, { shadow: false }),
      box(1.3, 0.45, 0.03, side, -0.2, 0.25, -0.38),
      monitorOn(c, -0.25, 0.79, -0.22, 0.72, 0.42),
      box(0.45, 0.02, 0.15, '#D8DEE3', -0.25, 0.79, 0.12, { shadow: false }),
      box(0.26, 0.03, 0.34, PAPER, 0.35, 0.79, 0.05, { shadow: false }),
      cyl(0.045, 0.1, WHITE, -0.75, 0.79, 0.15, { low: true, shadow: false }),
      cyl(0.06, 0.02, BLACK, 0.75, 0.79, -0.2, { low: true }), cyl(0.012, 0.32, BLACK, 0.75, 0.8, -0.2, { low: true }),
      cyl(0.09, 0.08, '', 0.75, 1.12, -0.2, { material: glow('#FFE7B0'), shadow: false }),
    );
    const ch = chair('#3A3F48');
    ch.scale.setScalar(1.12);
    ch.position.z = 0.85; ch.rotation.y = Math.PI;
    g.add(ch);
    return g;
  },

  /** A screen on two posts, with a lit bar in the place's colour. */
  screen_stand: (p, c) => {
    const [w, h] = p.size ?? [2.4, 1.0];
    const face = box(w, h, 0.02, '', 0, 1.0, 0.05, { material: glow(SCREEN), shadow: false });
    c.screen(p.screen, face);
    return group(
      box(0.08, 1.0 + h, 0.08, '#2B2F36', -w / 2 + 0.2, 0, -0.02), box(0.08, 1.0 + h, 0.08, '#2B2F36', w / 2 - 0.2, 0, -0.02),
      box(w + 0.1, h + 0.1, 0.06, '#151A22', 0, 0.95, 0.01),
      box(w + 0.1, 0.05, 0.08, '', 0, 1.0 + h + 0.04, 0.02, { material: glow(p.color ?? c.accent), shadow: false }),
      face,
    );
  },

  /** A painted guide line on the floor, `size` long by wide, running along the prop's front. */
  guide_line: p => {
    const [len, wid] = p.size ?? [4, 0.12];
    return group(box(wid, 0.006, len, '', 0, 0.004, 0, { material: mat(p.color ?? '#E3A23B'), shadow: false }));
  },

  /** A bright ball on the floor, for a bit of fun in a lounge corner. */
  ball: p => group(ball(0.22, p.color ?? '#F2A541', 0, 0.22, 0)),

  /** A room's name on a slim screen high on the wall. */
  name_sign: (p, c) => {
    const [w, h] = p.size ?? [2.6, 0.36];
    const y0 = c.wallHeight - 0.1 - h;
    const face = box(w, h, 0.02, '', 0, y0, 0.035, { material: nameSign(c.label, p.color ?? c.accent), shadow: false });
    return group(box(w + 0.08, h + 0.08, 0.05, '#11161E', 0, y0 - 0.04, 0), face);
  },

  /** The brain: a lit hexagonal base, a glowing pulsing orb in a turning cage, orbit rings and a beam of light. */
  brain_core: (p, c) => {
    const accent = p.color ?? c.accent;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.25, 0.35, 6), mat('#1B2230'));
    base.position.y = 0.175; base.castShadow = true; base.receiveShadow = true;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.1, 0.06, 6), mat('#2A3342'));
    top.position.y = 0.38;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.03, 6, 6), glow(TEAL));
    ring.rotation.x = Math.PI / 2; ring.rotation.z = Math.PI / 6; ring.position.y = 0.42;
    const floorRing = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.025, 6, 64), glow(accent));
    floorRing.rotation.x = Math.PI / 2; floorRing.position.y = 0.012;
    const orb = ball(0.42, '', 0, 1.55, 0, { material: glow('#BFF7F5'), shadow: false });
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 16), new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    halo.position.y = 1.55;
    const cage = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8, 1), new THREE.MeshBasicMaterial({ color: TEAL, wireframe: true, transparent: true, opacity: 0.7, toneMapped: false }));
    cage.position.y = 1.55;
    const orbitA = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.018, 6, 64), glow(accent));
    const orbitB = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.018, 6, 64), glow(TEAL));
    orbitA.position.y = orbitB.position.y = 1.55;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.3, 1.2, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: TEAL, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }),
    );
    beam.position.y = 0.95;
    const g = group(base, top, ring, floorRing, cyl(0.28, 0.5, '#2A3342', 0, 0.4, 0), beam, orb, halo, cage, orbitA, orbitB);
    c.animate(t => {
      const s = 1 + Math.sin(t * 2.2) * 0.06;
      orb.scale.setScalar(0.84 * s);
      halo.scale.setScalar(s * 1.05);
      cage.rotation.y = t * 0.4; cage.rotation.x = t * 0.15;
      orbitA.rotation.set(Math.PI / 2 + 0.5, t * 0.8, 0);
      orbitB.rotation.set(Math.PI / 2 - 0.6, -t * 0.6, 0.3);
    });
    return g;
  },

  /** A museum-style glass case on a pedestal, with a glowing memory crystal floating inside. */
  memory_case: (p, c, r) => {
    const accent = p.color ?? c.accent;
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), glow(r() < 0.5 ? accent : TEAL));
    crystal.position.y = 1.35;
    const g = group(
      box(0.8, 0.9, 0.8, '#1E2530', 0, 0, 0),
      box(0.84, 0.05, 0.84, '#2E3746', 0, 0.9, 0),
      box(0.7, 0.02, 0.7, '', 0, 0.95, 0, { material: glow('#2A6F7A'), shadow: false }),
      box(0.78, 0.8, 0.78, '', 0, 0.95, 0, { material: glass('#D9F6FA', 0.18), shadow: false }),
      box(0.8, 0.04, 0.8, '#2E3746', 0, 1.75, 0),
      crystal,
    );
    const phase = r() * 6;
    c.animate(t => { crystal.rotation.y = t * 0.9 + phase; crystal.position.y = 1.35 + Math.sin(t * 1.6 + phase) * 0.05; });
    return g;
  },

  /** A wall of data: a big network graph and two columns of flowing data. */
  data_wall: (p, c) => {
    const [w, h] = p.size ?? [5, 1.5];
    const y0 = 0.6;
    const gw = w * 0.6, sw = (w - gw - 0.2) / 2;
    const graph = box(gw, h, 0.02, '', -w / 2 + gw / 2, y0, 0.05, { material: networkPicture(c.label, p.color ?? c.accent), shadow: false });
    const g = group(box(w + 0.14, h + 0.14, 0.07, '#11161E', 0, y0 - 0.07, 0), graph);
    for (let i = 0; i < 2; i++) {
      const m = scrolling('stream', p.color ?? c.accent, `${c.label}:${i}`);
      const x = -w / 2 + gw + 0.1 + sw * i + sw / 2 + i * 0.1;
      g.add(box(sw, h, 0.02, '', x, y0, 0.05, { material: m, shadow: false }));
      const speed = 0.06 + i * 0.03;
      c.animate(t => { m.map!.offset.y = (t * speed) % 1; });
    }
    return g;
  },

  /** A glowing line on the floor with packets of light running along it towards its front end. */
  light_line: (p, c) => {
    const [len, wid] = p.size ?? [2, 0.08];
    const accent = p.color ?? TEAL;
    const g = group(box(wid, 0.006, len, '', 0, 0.006, 0, { material: glow(accent), shadow: false }));
    const packets = [0, 1, 2].map(() => box(wid * 2.2, 0.03, 0.22, '', 0, 0.008, 0, { material: glow('#FFFFFF'), shadow: false }));
    g.add(...packets);
    packets.forEach((pk, i) => { pk.position.z = -len / 2 + (len * i) / 3; });
    c.animate(t => packets.forEach((pk, i) => { pk.position.z = -len / 2 + ((t * 0.9 / len + i / 3) % 1) * len; }));
    return g;
  },

  /** A big round vault door set in the wall, with its frame, bolts and spoked wheel. */
  vault_door: () => {
    const d = 2.3;
    const frame = lying('z', d / 2 + 0.18, 0.3, '#59626F', 0, 0.12 + d / 2 + 0.05, 0.05);
    const door = lying('z', d / 2, 0.22, '#8E99A8', 0, 0.12 + d / 2 + 0.05, 0.2);
    const g = group(box(d + 0.6, d + 0.5, 0.12, '#3B4250', 0, 0, -0.08), frame, door);
    const cy = 0.12 + d / 2 + 0.05;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.add(lying('z', 0.05, 0.08, '#D4AF37', Math.cos(a) * (d / 2 - 0.12), cy + Math.sin(a) * (d / 2 - 0.12), 0.33));
    }
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.05, 8, 24), mat('#C9A227'));
    wheel.position.set(0, cy, 0.42);
    g.add(wheel, lying('z', 0.1, 0.16, '#C9A227', 0, cy, 0.38));
    for (let i = 0; i < 3; i++) {
      const spoke = box(0.84, 0.05, 0.05, '#C9A227', 0, 0, 0);
      spoke.position.set(0, cy, 0.42);
      spoke.rotation.z = (i / 3) * Math.PI;
      g.add(spoke);
    }
    return g;
  },

  /** A wall of safe-deposit boxes: small steel doors with brass keyholes. */
  deposit_boxes: p => {
    const [w, h] = p.size ?? [2.6, 2.0];
    const g = group(box(w, h, 0.4, '#6B7584', 0, 0.1, 0));
    const cols = Math.max(2, Math.round(w / 0.32)), rows = Math.max(2, Math.round(h / 0.28));
    const cw = w / cols, rh = h / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = -w / 2 + cw * (i + 0.5), y = 0.1 + rh * j;
      g.add(box(cw - 0.03, rh - 0.03, 0.02, j % 3 === 0 ? '#AEB7C2' : '#9AA4B1', x, y + 0.015, 0.21, { shadow: false }));
      g.add(box(0.03, 0.03, 0.01, '#D4AF37', x + cw / 3, y + rh / 2, 0.225, { shadow: false }));
    }
    return g;
  },

  /** A wide trading desk: six screens in two rows, the lower ones light while the trader works. */
  trading_desk: (p, c) => {
    const g = group(
      box(3.0, 0.07, 0.95, '#2B2F36', 0, 0.72, 0),
      box(3.06, 0.03, 0.06, '', 0, 0.74, 0.47, { material: glow(p.color ?? c.accent), shadow: false }),
      box(0.08, 0.72, 0.9, '#1C2027', -1.45, 0, 0), box(0.08, 0.72, 0.9, '#1C2027', 1.45, 0, 0),
      box(2.8, 0.5, 0.04, '#1C2027', 0, 0.2, -0.42),
      box(0.12, 0.6, 0.12, '#3B4250', 0, 0.79, -0.32),
      box(2.7, 0.06, 0.08, '#3B4250', 0, 1.33, -0.32),
    );
    for (const x of [-0.95, 0, 0.95]) {
      const low = box(0.86, 0.48, 0.02, '', x, 0.82, -0.26, { material: glow(SCREEN), shadow: false });
      c.monitor(low);
      const high = box(0.86, 0.48, 0.02, '', x, 1.36, -0.3, { material: glow(SCREEN), shadow: false });
      c.screen(null, high);
      g.add(box(0.92, 0.54, 0.04, '#151A22', x, 0.79, -0.28), low, box(0.92, 0.54, 0.04, '#151A22', x, 1.33, -0.32), high);
    }
    g.add(box(0.5, 0.02, 0.16, '#D8DEE3', 0, 0.79, 0.12, { shadow: false }), box(0.3, 0.03, 0.22, PAPER, 0.9, 0.79, 0.15, { shadow: false }), cyl(0.045, 0.1, WHITE, -1.1, 0.79, 0.2, { low: true }));
    const ch = chair(p.color ? shade(p.color, 0.6) : '#2B3342');
    ch.position.z = 0.85; ch.rotation.y = Math.PI;
    g.add(ch);
    return g;
  },

  /** A long LED strip of prices scrolling past. */
  ticker_board: (p, c) => {
    const [w, h] = p.size ?? [3, 0.32];
    const m = scrolling('ticker', p.color ?? c.accent, `${c.label}:ticker`);
    m.map!.repeat.x = w / 3.2;
    const y0 = c.wallHeight - 0.1 - h;
    c.animate(t => { m.map!.offset.x = (t * 0.05) % 1; });
    return group(box(w + 0.08, h + 0.08, 0.06, '#0A0D12', 0, y0 - 0.04, 0), box(w, h, 0.02, '', 0, y0, 0.04, { material: m, shadow: false }));
  },

  /** A trolley of cash bundles and gold bars. */
  cash_cart: (_p, _c, r) => {
    const g = group(
      box(1.0, 0.05, 0.6, '#8E99A8', 0, 0.12, 0),
      box(1.0, 0.05, 0.6, '#8E99A8', 0, 0.55, 0),
      ...[[-0.46, -0.26], [0.46, -0.26], [-0.46, 0.26], [0.46, 0.26]].map(([x, z]) => box(0.04, 0.6, 0.04, '#59626F', x, 0.0, z)),
      ...[[-0.42, -0.24], [0.42, -0.24], [-0.42, 0.24], [0.42, 0.24]].map(([x, z]) => ball(0.05, BLACK, x, 0.05, z)),
      box(0.04, 0.4, 0.04, '#59626F', 0.5, 0.6, 0),
    );
    for (let i = 0; i < 8; i++) g.add(box(0.2, 0.08, 0.1, r() < 0.5 ? '#5FA35A' : '#73B86A', -0.33 + (i % 4) * 0.22, 0.6 + Math.floor(i / 4) * 0.09, -0.12, { shadow: false }));
    for (let i = 0; i < 6; i++) g.add(box(0.22, 0.07, 0.1, '#D4AF37', -0.3 + (i % 3) * 0.25, 0.17 + Math.floor(i / 3) * 0.075, 0.05, { shadow: false }));
    return g;
  },

  /** A small study desk with a lamp, a book and a chair; the student faces its front. */
  study_desk: (p, c) => {
    const g = group(
      box(1.1, 0.05, 0.6, WOOD_L, 0, 0.72, 0),
      box(0.05, 0.72, 0.55, '#3B4250', -0.52, 0, 0), box(0.05, 0.72, 0.55, '#3B4250', 0.52, 0, 0),
      box(1.0, 0.25, 0.03, '#3B4250', 0, 0.45, -0.27),
      box(0.3, 0.04, 0.22, BOOKS[Math.floor(Math.abs(p.x * 7 + p.z * 3)) % BOOKS.length], -0.18, 0.77, 0.04, { shadow: false }),
      box(0.26, 0.012, 0.2, PAPER, -0.18, 0.81, 0.05, { shadow: false }),
      cyl(0.07, 0.02, BLACK, 0.4, 0.77, -0.18, { low: true }), cyl(0.01, 0.3, BLACK, 0.4, 0.78, -0.18, { low: true }),
      cyl(0.08, 0.07, '', 0.4, 1.06, -0.18, { material: glow('#FFE7B0'), shadow: false }),
    );
    if (p.station) g.add(monitorOn(c, 0.1, 0.77, -0.15, 0.5, 0.32));
    const ch = chair(p.color ?? '#4A5A7A');
    ch.scale.setScalar(0.9);
    ch.position.z = 0.65; ch.rotation.y = Math.PI;
    g.add(ch);
    return g;
  },

  /** A big project table with models on it: a rocket, a robot and some blocks. */
  project_table: (_p, _c, r) => {
    const g = group(
      box(2.6, 0.07, 1.3, '#EEF2F4', 0, 0.85, 0),
      box(2.4, 0.85, 1.1, '#3B4250', 0, 0, 0),
      box(0.8, 0.012, 0.6, '#5B9BFF', -0.7, 0.92, 0.2, { shadow: false }),
      cyl(0.08, 0.5, WHITE, 0.6, 0.92, -0.2), cone(0.08, 0.16, '#E07A5F', 0.6, 1.42, -0.2),
      box(0.18, 0.2, 0.14, '#8E99A8', -0.2, 0.92, -0.25), box(0.12, 0.12, 0.12, '#8E99A8', -0.2, 1.12, -0.25),
      ball(0.02, '', -0.23, 1.2, -0.18, { material: glow(TEAL), shadow: false }), ball(0.02, '', -0.17, 1.2, -0.18, { material: glow(TEAL), shadow: false }),
    );
    for (let i = 0; i < 7; i++) g.add(box(0.1, 0.06 + r() * 0.12, 0.1, BOOKS[i % BOOKS.length], 0.1 + (i % 4) * 0.13, 0.92, 0.25 + Math.floor(i / 4) * 0.13, { shadow: false }));
    for (const [x, z] of [[-0.9, 0.85], [0.3, 0.85], [-0.3, -0.85]]) {
      const s = stool();
      s.position.set(x, 0, z);
      g.add(s);
    }
    return g;
  },

  /** A table of paints, brushes in a jar and a palette. */
  paint_table: () => {
    const g = group(box(1.2, 0.05, 0.6, WOOD_L, 0, 0.72, 0), ...[[-0.55, -0.25], [0.55, -0.25], [-0.55, 0.25], [0.55, 0.25]].map(([x, z]) => box(0.04, 0.72, 0.04, '#3B4250', x, 0, z)));
    ['#E07A5F', '#F2A541', '#5B9BFF', '#3FB28F', '#B48CFF'].forEach((col, i) => g.add(cyl(0.05, 0.1, col, -0.45 + i * 0.13, 0.77, -0.12)));
    g.add(cyl(0.06, 0.14, '', 0.35, 0.77, 0.1, { material: glass('#E8F4F8', 0.5) }), box(0.3, 0.015, 0.22, '#E9D8B4', 0.1, 0.77, 0.12, { shadow: false }));
    for (let i = 0; i < 4; i++) g.add(box(0.01, 0.22, 0.01, WOOD_D, 0.33 + (i % 2) * 0.03, 0.85, 0.08 + (i >> 1) * 0.03, { shadow: false }));
    return g;
  },

  /** A music corner's keyboard on its stand, with a stool. */
  keyboard_stand: () => {
    const g = group(
      box(1.3, 0.1, 0.36, '#1C2027', 0, 0.78, 0),
      box(1.2, 0.02, 0.14, '#F4F4F2', 0, 0.88, 0.08, { shadow: false }),
      box(0.05, 0.78, 0.05, '#3B4250', -0.45, 0, 0), box(0.05, 0.78, 0.05, '#3B4250', 0.45, 0, 0),
      box(1.0, 0.04, 0.05, '#3B4250', 0, 0.3, 0),
    );
    for (let i = 0; i < 14; i++) if (i % 7 !== 2 && i % 7 !== 6) g.add(box(0.035, 0.02, 0.08, '#1C2027', -0.55 + i * 0.085, 0.9, 0.04, { shadow: false }));
    const s = stool(); s.position.z = 0.6; g.add(s);
    return g;
  },

  /** A guitar amp. */
  amp: () => group(
    box(0.6, 0.55, 0.32, '#1C2027', 0, 0, 0),
    box(0.52, 0.36, 0.01, '#3B4250', 0, 0.06, 0.165, { shadow: false }),
    box(0.6, 0.08, 0.32, '#C9A66B', 0, 0.55, 0),
    ...[0, 1, 2, 3].map(i => cyl(0.02, 0.02, '#D8DEE3', -0.2 + i * 0.13, 0.6, 0.12, { low: true, shadow: false })),
  ),

  /** A small drum kit: bass drum, snare, a tom and two cymbals, with a stool. */
  drum_kit: () => {
    const g = group(lying('z', 0.32, 0.36, '#C0392B', 0, 0.32, 0), lying('z', 0.27, 0.37, '#F4F4F2', 0, 0.32, 0.005));
    g.add(cyl(0.2, 0.15, '#C0392B', -0.45, 0.5, 0.3), cyl(0.18, 0.18, '#C0392B', 0.25, 0.65, -0.05));
    for (const [x, z, h] of [[-0.7, -0.1, 1.05], [0.65, -0.2, 1.15]] as const) {
      g.add(cyl(0.015, h, '#8E99A8', x, 0, z, { low: true }));
      const cym = cyl(0.26, 0.01, '#D4AF37', x, h, z);
      cym.rotation.x = 0.15;
      g.add(cym);
    }
    const s = stool(); s.scale.y = 0.75; s.position.set(0, 0, 0.75); g.add(s);
    return g;
  },

  /** Shelves of coloured craft bins. */
  craft_shelf: (_p, _c, r) => {
    const g = group(box(1.6, 1.8, 0.4, '#EEF2F4', 0, 0, 0));
    const bins = ['#E07A5F', '#F2A541', '#3FB28F', '#5B9BFF', '#B48CFF', '#F7D154'];
    for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) g.add(box(0.46, 0.34, 0.36, bins[Math.floor(r() * bins.length)], -0.52 + i * 0.52, 0.06 + j * 0.43, 0.04));
    return g;
  },

  /**
   * A library bookcase with a crown on top. Tall ones (2.4 m, the default)
   * carry a brass rail for the rolling ladder; `size: [1.2, h]` makes a lower one.
   */
  tall_bookshelf: (p, _c, r) => {
    const wood = '#5E3B26', dark = '#43291A';
    const h = p.size?.[1] ?? 2.4, tiers = Math.max(1, Math.round((h - 0.12) / 0.38));
    const g = group(
      box(1.2, h, 0.04, dark, 0, 0, -0.18),
      box(0.05, h, 0.4, wood, -0.575, 0, 0),
      box(0.05, h, 0.4, wood, 0.575, 0, 0),
      box(1.3, 0.1, 0.46, wood, 0, h, 0.01),
      box(1.2, 0.12, 0.4, dark, 0, 0, 0),
    );
    if (h > 2) g.add(lying('x', 0.015, 1.2, '#C9A227', 0, h - 0.2, 0.26));
    for (let i = 0; i < tiers; i++) {
      const y = 0.12 + i * 0.38;
      g.add(box(1.12, 0.03, 0.36, wood, 0, y, 0, { shadow: false }));
      for (const b of books(-0.54, 0.54, y + 0.03, 0.01, 0.28, r, 0.32)) g.add(b);
    }
    return g;
  },

  /** A rolling library ladder leaning on the shelves, hooked on their rail. */
  library_ladder: () => {
    const g = group(box(0.05, 2.4, 0.05, '#7A5234', -0.22, 0, 0), box(0.05, 2.4, 0.05, '#7A5234', 0.22, 0, 0));
    for (let i = 0; i < 7; i++) g.add(box(0.44, 0.04, 0.05, '#7A5234', 0, 0.25 + i * 0.32, 0, { shadow: false }));
    g.add(ball(0.04, '#C9A227', -0.22, 0.02, 0), ball(0.04, '#C9A227', 0.22, 0.02, 0));
    g.rotation.x = -0.22;
    g.position.z = 0.28;
    return group(g);
  },

  /** A cork calendar wall: a grid of days covered in sticky notes, one colour per course, with red pins for exams. */
  deadline_wall: (p, c, r) => {
    const [w, h] = p.size ?? [3.4, 1.5];
    const y0 = 0.65;
    const g = group(box(w + 0.14, h + 0.14, 0.06, '#5E3B26', 0, y0 - 0.07, 0), box(w, h, 0.02, '#C49A6C', 0, y0, 0.035, { shadow: false }));
    const cols = 7, rows = 5, cw = w / cols, rh = h / rows;
    for (let i = 1; i < cols; i++) g.add(box(0.012, h, 0.005, '#8A6845', -w / 2 + cw * i, y0, 0.048, { shadow: false }));
    for (let j = 1; j < rows; j++) g.add(box(w, 0.012, 0.005, '#8A6845', 0, y0 + rh * j, 0.048, { shadow: false }));
    const courses = [p.color ?? c.accent, '#F2D15C', '#F7A1C4', '#8EDB8E', '#7ED3F7'];
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      if (r() < 0.35) continue;
      const n = 1 + Math.floor(r() * 2);
      for (let k = 0; k < n; k++) {
        const note = box(cw * 0.55, rh * 0.45, 0.006, courses[Math.floor(r() * courses.length)], -w / 2 + cw * (i + 0.3 + k * 0.25), y0 + rh * (j + 0.22 + k * 0.18), 0.052 + k * 0.003, { shadow: false });
        note.rotation.z = (r() - 0.5) * 0.25;
        g.add(note);
      }
      if (r() < 0.12) g.add(ball(0.03, '#D63B3B', -w / 2 + cw * (i + 0.8), y0 + rh * (j + 0.8), 0.07, { shadow: false }));
    }
    return g;
  },

  /** A long library table with green banker's lamps, open books and chairs down both sides. */
  reading_table: (_p, _c, r) => {
    const top = '#6E4630';
    const g = group(
      box(3.6, 0.08, 1.1, top, 0, 0.72, 0),
      box(3.64, 0.03, 1.14, '#4E301F', 0, 0.7, 0, { shadow: false }),
      ...[[-1.65, -0.45], [1.65, -0.45], [-1.65, 0.45], [1.65, 0.45]].map(([x, z]) => box(0.09, 0.7, 0.09, '#4E301F', x, 0, z)),
      box(3.2, 0.06, 0.06, '#4E301F', 0, 0.12, 0),
    );
    for (const x of [-1.1, 0, 1.1]) {
      const shade = lying('x', 0.09, 0.34, '', x, 1.04, 0, false);
      shade.material = glow('#3E9A5B');
      g.add(cyl(0.08, 0.02, '#C9A227', x, 0.8, 0), cyl(0.012, 0.22, '#C9A227', x, 0.8, 0, { low: true }), shade);
    }
    for (const [x, z] of [[-1.5, 0.2], [-0.5, -0.25], [0.6, 0.22], [1.45, -0.2]]) {
      const book = group(box(0.22, 0.03, 0.3, PAPER, -0.11, 0, 0, { shadow: false }), box(0.22, 0.03, 0.3, PAPER, 0.11, 0, 0, { shadow: false }));
      book.children[0].rotation.z = 0.12; book.children[1].rotation.z = -0.12;
      book.position.set(x, 0.8, z);
      book.rotation.y = (r() - 0.5) * 0.6;
      g.add(book);
    }
    for (const x of [-1.2, 0, 1.2]) for (const side of [-1, 1]) {
      const ch = group(box(0.44, 0.06, 0.44, '#6E4630', 0, 0.45, 0), box(0.44, 0.5, 0.06, '#6E4630', 0, 0.48, -0.2));
      for (const [lx, lz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) ch.add(box(0.04, 0.45, 0.04, '#4E301F', lx, 0, lz));
      ch.position.set(x, 0, side * 0.85);
      ch.rotation.y = side < 0 ? 0 : Math.PI;
      g.add(ch);
    }
    return g;
  },

  /** My study desk, buried in work: laptop, book stacks, notes, highlighters, sticky notes and coffee. */
  study_desk_buried: (p, c, r) => {
    const top = '#8C6446';
    const g = group(
      box(1.8, 0.07, 0.85, top, 0, 0.72, 0),
      box(0.5, 0.72, 0.8, shade(top, 0.8), -0.62, 0, 0),
      box(0.06, 0.72, 0.8, shade(top, 0.8), 0.86, 0, 0),
      box(1.2, 0.4, 0.03, shade(top, 0.75), 0.2, 0.3, -0.39),
    );
    // Laptop: its screen lights up while the agent works.
    const screen = box(0.44, 0.28, 0.01, '', 0, 0.16, 0, { material: glow(SCREEN), shadow: false });
    c.monitor(screen);
    const lid = group(box(0.46, 0.3, 0.02, '#3B4250', 0, 0.15, -0.006), screen);
    lid.position.set(0.1, 0.8, -0.12); lid.rotation.x = -0.25;
    g.add(box(0.46, 0.02, 0.32, '#3B4250', 0.1, 0.79, 0.02), lid);
    // Book stacks.
    for (const [x, z, n] of [[-0.68, -0.22, 5], [0.68, -0.25, 3]] as const) {
      for (let i = 0; i < n; i++) {
        const b = box(0.26, 0.05, 0.34, BOOKS[Math.floor(r() * BOOKS.length)], x, 0.79 + i * 0.05, z, { shadow: i === n - 1 });
        b.rotation.y = (r() - 0.5) * 0.4;
        g.add(b);
      }
    }
    // Loose notes, sticky notes and highlighters.
    for (let i = 0; i < 6; i++) {
      const sheet = box(0.21, 0.004, 0.29, PAPER, -0.35 + r() * 0.9, 0.792 + i * 0.002, 0.1 + r() * 0.2, { shadow: false });
      sheet.rotation.y = (r() - 0.5) * 1.2;
      g.add(sheet);
    }
    for (let i = 0; i < 4; i++) g.add(box(0.07, 0.005, 0.07, ['#F2D15C', '#F7A1C4', '#8EDB8E', p.color ?? c.accent][i], 0.45 + (i % 2) * 0.09, 0.8, 0.22 + Math.floor(i / 2) * 0.09, { shadow: false }));
    for (let i = 0; i < 3; i++) {
      const hl = lying('x', 0.012, 0.13, ['#F7E64C', '#FF8FC8', '#7CF29A'][i], -0.2 + i * 0.05, 0.805, 0.3, false);
      hl.rotation.y = 0.3 * i;
      g.add(hl);
    }
    g.add(cyl(0.045, 0.1, WHITE, 0.78, 0.79, 0.2, { low: true }), cyl(0.045, 0.1, '#E07A5F', 0.6, 0.79, 0.3, { low: true }));
    // A desk lamp.
    g.add(cyl(0.07, 0.02, BLACK, -0.35, 0.79, -0.3, { low: true }), cyl(0.012, 0.35, BLACK, -0.35, 0.8, -0.3, { low: true }), cyl(0.09, 0.08, '', -0.3, 1.13, -0.25, { material: glow('#FFE7B0'), shadow: false }));
    const ch = chair(p.color ?? '#4A5A7A');
    ch.position.z = 0.85; ch.rotation.y = Math.PI;
    g.add(ch);
    return g;
  },

  /** A cable machine: two towers with weight stacks, pulleys, cables and a crossbar. */
  cable_machine: () => {
    const g = group(box(1.9, 0.08, 0.9, '#2B2F36', 0, 0, 0), box(1.9, 0.08, 0.1, '#2B2F36', 0, 2.25, -0.3));
    for (const x of [-0.85, 0.85]) {
      g.add(
        box(0.1, 2.3, 0.1, '#3B4250', x, 0.08, -0.3), box(0.1, 2.3, 0.1, '#3B4250', x, 0.08, 0.1),
        box(0.26, 0.9, 0.18, '#1C2027', x, 0.15, -0.1),
        box(0.28, 0.04, 0.2, '#E07A5F', x, 1.05, -0.1),
        lying('z', 0.06, 0.06, STEEL, x, 2.15, 0.2), lying('z', 0.06, 0.06, STEEL, x, 0.3, 0.2),
        box(0.012, 1.85, 0.012, '#1C2027', x, 0.3, 0.26, { shadow: false }),
        box(0.18, 0.04, 0.04, '#E07A5F', x, 1.3, 0.3),
      );
    }
    return g;
  },

  /** A rowing machine: rail, sliding seat, flywheel housing and a small lit monitor. */
  rower: () => group(
    box(0.12, 0.1, 2.2, '#3B4250', 0, 0.12, 0.2),
    box(0.4, 0.06, 0.1, '#3B4250', 0, 0.02, 1.25), box(0.4, 0.06, 0.1, '#3B4250', 0, 0.02, -0.9),
    box(0.3, 0.08, 0.34, '#1C2027', 0, 0.24, 0.5),
    lying('x', 0.26, 0.24, '#1C2027', 0, 0.36, -0.75),
    box(0.4, 0.04, 0.16, '#59626F', 0, 0.22, -0.4),
    box(0.04, 0.5, 0.04, '#59626F', 0, 0.4, -0.55),
    box(0.2, 0.14, 0.03, '', 0, 0.9, -0.55, { material: glow('#5B9BFF'), shadow: false }),
    box(0.46, 0.03, 0.03, BLACK, 0, 0.55, -0.45),
  ),

  /** A weight-plate tree: a post with pegs holding plates of several sizes. */
  plate_tree: () => {
    const g = group(box(0.6, 0.05, 0.6, '#2B2F36', 0, 0, 0), box(0.07, 1.2, 0.07, '#3B4250', 0, 0.05, 0));
    for (const [y, side, r, col] of [[0.35, 1, 0.22, '#C0392B'], [0.35, -1, 0.22, '#2E86AB'], [0.75, 1, 0.16, '#F2A541'], [0.75, -1, 0.16, '#3FB28F'], [1.05, 1, 0.11, '#ECECEC']] as const) {
      g.add(lying('x', 0.02, 0.2, STEEL, side * 0.12, y, 0), lying('x', r, 0.05, col, side * 0.12, y, 0), lying('x', r, 0.05, col, side * 0.18, y, 0));
    }
    return g;
  },

  /** A rack of medicine balls in three colours. */
  med_ball_rack: () => {
    const g = group(box(1.2, 0.04, 0.4, '#3B4250', 0, 0.3, 0), box(1.2, 0.04, 0.4, '#3B4250', 0, 0.75, 0));
    for (const x of [-0.58, 0.58]) g.add(box(0.04, 1.0, 0.4, '#59626F', x, 0, 0));
    ['#C0392B', '#2E86AB', '#F2A541', '#3FB28F', '#1C2027', '#B48CFF'].forEach((col, i) => g.add(ball(0.14, col, -0.36 + (i % 3) * 0.36, (i < 3 ? 0.34 : 0.79) + 0.14, 0)));
    return g;
  },

  /** A bin of foam rollers standing on end. */
  foam_rollers: () => {
    const g = group(box(0.7, 0.35, 0.4, '#3B4250', 0, 0, 0));
    ['#5B9BFF', '#E07A5F', '#3FB28F', '#F2A541', '#B48CFF', '#1C2027'].forEach((col, i) => g.add(cyl(0.07, 0.6, col, -0.22 + (i % 3) * 0.22, 0.2, -0.08 + Math.floor(i / 3) * 0.16)));
    return g;
  },

  /** A whiteboard on a stand with a training plan drawn as coloured blocks in a week grid (no words). */
  plan_board: (_p, _c, r) => {
    const g = group(
      box(0.05, 1.9, 0.05, STEEL, -0.85, 0, 0), box(0.05, 1.9, 0.05, STEEL, 0.85, 0, 0),
      box(0.5, 0.04, 0.05, STEEL, -0.85, 0, 0.1), box(0.5, 0.04, 0.05, STEEL, 0.85, 0, 0.1),
      box(1.8, 1.05, 0.04, '#F4F6F7', 0, 0.85, 0.02),
    );
    for (let i = 1; i < 7; i++) g.add(box(0.008, 0.95, 0.005, '#B9C1C8', -0.9 + (1.8 * i) / 7, 0.9, 0.045, { shadow: false }));
    for (let i = 0; i < 7; i++) for (let j = 0; j < 3; j++) {
      if (r() < 0.4) continue;
      g.add(box(0.2, 0.18, 0.006, ['#E07A5F', '#5B9BFF', '#3FB28F', '#F2A541'][Math.floor(r() * 4)], -0.9 + (1.8 / 7) * (i + 0.5), 1.6 - j * 0.3, 0.046, { shadow: false }));
    }
    return g;
  },

  /** Hanging lights in a row along the prop's width: cords from the ceiling and glowing shades. */
  pendant_lights: (p, c) => {
    const [len] = p.size ?? [4, 0];
    const n = Math.max(2, Math.round(len / 1.4));
    const g = new THREE.Group();
    for (let i = 0; i < n; i++) {
      const x = -len / 2 + (len * (i + 0.5)) / n;
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.22, 0.2, 16, 1, true), mat('#2B2F36'));
      shade.position.set(x, c.wallHeight + 0.1 - 0.8, 0);
      g.add(box(0.01, 0.7, 0.01, '#1C2027', x, c.wallHeight + 0.1 - 0.7, 0, { shadow: false }), shade, ball(0.07, '', x, c.wallHeight + 0.1 - 0.88, 0, { material: glow('#FFE2A8'), shadow: false }));
    }
    return g;
  },

  /** A ping-pong table with its net, paddles and a ball. */
  ping_pong: () => {
    const g = group(
      box(2.74, 0.05, 1.52, '#1F6E5A', 0, 0.71, 0),
      box(2.74, 0.006, 0.02, WHITE, 0, 0.76, 0.75, { shadow: false }), box(2.74, 0.006, 0.02, WHITE, 0, 0.76, -0.75, { shadow: false }),
      box(0.02, 0.006, 1.52, WHITE, 1.36, 0.76, 0, { shadow: false }), box(0.02, 0.006, 1.52, WHITE, -1.36, 0.76, 0, { shadow: false }),
      box(2.74, 0.006, 0.01, WHITE, 0, 0.76, 0, { shadow: false }),
      box(0.02, 0.15, 1.7, '', 0, 0.76, 0, { material: glass('#FFFFFF', 0.55), shadow: false }),
      ...[[-1.2, -0.6], [1.2, -0.6], [-1.2, 0.6], [1.2, 0.6]].map(([x, z]) => box(0.06, 0.71, 0.06, '#2B2F36', x, 0, z)),
      lying('x', 0.08, 0.02, '#C0392B', 0.7, 0.78, 0.35), lying('x', 0.08, 0.02, '#1C2027', -0.8, 0.78, -0.3),
      ball(0.025, '#FFFFFF', 0.2, 0.79, 0.1),
    );
    return g;
  },

  /** An arcade cabinet with a glowing screen, a lit marquee and buttons. */
  arcade: (p, c) => {
    const accent = p.color ?? c.accent;
    const scr = box(0.5, 0.42, 0.02, '', 0, 1.1, 0.2, { material: glow(SCREEN), shadow: false });
    scr.rotation.x = -0.2;
    c.screen(null, scr);
    const g = group(
      box(0.72, 1.85, 0.75, '#1C2027', 0, 0, 0),
      box(0.74, 1.4, 0.02, accent, 0, 0.2, 0.38, { shadow: false }),
      box(0.62, 0.22, 0.08, '', 0, 1.6, 0.34, { material: glow(accent), shadow: false }),
      box(0.64, 0.08, 0.3, '#2B2F36', 0, 0.85, 0.42),
      scr,
    );
    ['#FF6B6B', '#F2D15C', '#6FE3E0'].forEach((col, i) => g.add(cyl(0.03, 0.03, '', -0.05 + i * 0.1, 0.93, 0.48, { material: glow(col), shadow: false })));
    g.add(cyl(0.015, 0.1, BLACK, -0.2, 0.93, 0.46, { low: true }), ball(0.03, '#C0392B', -0.2, 1.04, 0.46));
    return g;
  },

  /** A nap pod: a white capsule, half open, softly lit inside, with a pillow. */
  nap_pod: () => {
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.0, 24, 1, false, 0, Math.PI * 1.25), mat('#EEF2F4'));
    shell.rotation.z = Math.PI / 2;
    shell.rotation.x = -Math.PI * 0.62;
    shell.position.y = 0.75;
    shell.castShadow = true;
    return group(
      box(2.1, 0.3, 1.1, '#D8DEE3', 0, 0, 0),
      box(1.9, 0.12, 0.9, '#B9C7D8', 0, 0.3, 0),
      box(0.4, 0.1, 0.6, WHITE, -0.7, 0.42, 0),
      box(1.8, 0.02, 0.04, '', 0, 0.3, 0.46, { material: glow('#A9D8FF'), shadow: false }),
      shell,
    );
  },

  /** A clinic scale: a platform, a tall column with a height rod and a lit display. */
  clinic_scale: () => group(
    box(0.42, 0.08, 0.42, '#E8ECEF', 0, 0, 0),
    box(0.06, 1.9, 0.06, '#B9C1C8', 0, 0.08, -0.18),
    box(0.26, 0.03, 0.06, '#B9C1C8', 0, 1.9, -0.12),
    box(0.16, 0.12, 0.05, '#E8ECEF', 0, 1.05, -0.15),
    box(0.1, 0.05, 0.01, '', 0, 1.09, -0.12, { material: glow('#6FE3E0'), shadow: false }),
  ),

  /** A padded examination couch with a roll of paper. */
  exam_couch: () => group(
    box(1.9, 0.12, 0.7, '#5B9BFF', 0, 0.62, 0),
    box(0.6, 0.12, 0.7, '#5B9BFF', -0.65, 0.74, 0),
    box(1.9, 0.006, 0.5, WHITE, 0.1, 0.745, 0, { shadow: false }),
    box(1.8, 0.62, 0.6, '#E8ECEF', 0, 0, 0),
    lying('z', 0.06, 0.55, WHITE, 0.96, 0.7, 0),
  ),

  /** A food-pyramid poster: bands of colour narrowing to the top (no words). */
  food_pyramid: () => {
    const g = group(box(1.2, 1.2, 0.03, '#FFFFFF', 0, 0.9, 0));
    ['#D9A066', '#7DBE4C', '#E74C3C', '#F7D154', '#B48CFF'].forEach((col, i) => {
      const w = 1.0 - i * 0.19;
      g.add(box(w, 0.19, 0.01, col, 0, 0.98 + i * 0.2, 0.02, { shadow: false }));
    });
    return g;
  },

  /** A small round table with a bowl of fruit. */
  fruit_bowl: (_p, _c, r) => {
    const g = group(cyl(0.35, 0.03, WHITE, 0, 0.7, 0), cyl(0.04, 0.7, '#B9C1C8', 0, 0, 0, { low: true }), cyl(0.22, 0.03, '#B9C1C8', 0, 0, 0), cyl(0.2, 0.1, '#E8DCC8', 0, 0.73, 0));
    const fruit = ['#E74C3C', '#F39C12', '#7DBE4C', '#F1C40F', '#8E44AD'];
    for (let i = 0; i < 7; i++) g.add(ball(0.06, fruit[i % fruit.length], (r() - 0.5) * 0.24, 0.86 + (i > 4 ? 0.06 : 0), (r() - 0.5) * 0.24));
    return g;
  },

  /** A patch of a different floor (`finish`), e.g. a gym's cardio or stretching zone. */
  floor_zone: p => {
    const [w, d] = p.size ?? [4, 4];
    return group(floorPatch(w, d, p.finish ?? 'sport_floor', -w / 2, 0.006, -d / 2));
  },

  /** A lane of artificial turf with white side lines and yard lines across it. */
  turf_strip: p => {
    const [len, wid] = p.size ?? [10, 1.5];
    const g = group(floorPatch(wid, len, 'turf', -wid / 2, 0.007, -len / 2));
    for (const x of [-wid / 2 + 0.05, wid / 2 - 0.05]) g.add(box(0.04, 0.004, len, '#9DB3A0', x, 0.009, 0, { shadow: false }));
    for (let z = -len / 2 + 1; z < len / 2; z += 2) g.add(box(wid - 0.1, 0.004, 0.03, '#9DB3A0', 0, 0.009, z, { shadow: false }));
    return g;
  },

  /** A push sled loaded with plates. */
  sled: () => group(
    box(0.7, 0.06, 1.0, '#2B2F36', 0, 0, 0),
    box(0.06, 0.06, 1.0, '#C0392B', -0.32, 0.06, 0), box(0.06, 0.06, 1.0, '#C0392B', 0.32, 0.06, 0),
    lying('x', 0.03, 0.5, STEEL, 0, 0.3, 0),
    box(0.05, 1.0, 0.05, '#C0392B', -0.25, 0.06, 0.4), box(0.05, 1.0, 0.05, '#C0392B', 0.25, 0.06, 0.4),
    lying('x', 0.25, 0.06, '#1C2027', -0.12, 0.3, 0), lying('x', 0.25, 0.06, '#1C2027', 0.12, 0.3, 0),
  ),

  /** A big turf zone with white markings: a border, rows of dots, an agility ladder and a hexagon. */
  turf_zone: p => {
    const [w, d] = p.size ?? [9, 7];
    const L = '#F4F4F2', y = 0.012;
    const g = group(floorPatch(w, d, 'turf', -w / 2, 0.008, -d / 2));
    g.add(
      box(w, 0.004, 0.06, L, 0, y, -d / 2 + 0.05, { shadow: false }), box(w, 0.004, 0.06, L, 0, y, d / 2 - 0.05, { shadow: false }),
      box(0.06, 0.004, d, L, -w / 2 + 0.05, y, 0, { shadow: false }), box(0.06, 0.004, d, L, w / 2 - 0.05, y, 0, { shadow: false }),
    );
    // Agility ladder along the back.
    const lx0 = -w / 2 + 0.8, lx1 = w / 2 - 2.6, lz = -d / 2 + 0.9;
    g.add(box(lx1 - lx0, 0.004, 0.04, L, (lx0 + lx1) / 2, y, lz - 0.3, { shadow: false }), box(lx1 - lx0, 0.004, 0.04, L, (lx0 + lx1) / 2, y, lz + 0.3, { shadow: false }));
    for (let x = lx0; x <= lx1 + 1e-6; x += 0.45) g.add(box(0.04, 0.004, 0.6, L, x, y, lz, { shadow: false }));
    // Rows of dots across the middle.
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) {
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.16, 20), mat(L));
      dot.rotation.x = -Math.PI / 2;
      dot.position.set(-w / 2 + 1.0 + i * 0.8, y + 0.001, -0.2 + j * 0.9);
      g.add(dot);
    }
    // A hexagon on the right.
    const hx = w / 2 - 1.7, hz = 0.1, hr = 0.9;
    for (let k = 0; k < 6; k++) {
      const a0 = (k / 6) * Math.PI * 2, a1 = ((k + 1) / 6) * Math.PI * 2;
      const x0 = hx + Math.cos(a0) * hr, z0 = hz + Math.sin(a0) * hr, x1 = hx + Math.cos(a1) * hr, z1 = hz + Math.sin(a1) * hr;
      const seg = box(Math.hypot(x1 - x0, z1 - z0) + 0.04, 0.004, 0.05, L, (x0 + x1) / 2, y, (z0 + z1) / 2, { shadow: false });
      seg.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      g.add(seg);
    }
    return g;
  },

  /** Three soft plyo boxes in green, blue and red, numbered 01, 02 and 03. */
  plyo_boxes: () => {
    const g = new THREE.Group();
    [['#3DB84A', 0.45, '01'], ['#2F5FD0', 0.6, '02'], ['#D93A3A', 0.75, '03']].forEach(([col, h, num], i) => {
      const x = -0.95 + i * 0.95, hh = h as number;
      const b = group(
        box(0.9, hh, 0.75, col as string, 0, 0, 0),
        box(0.7, 0.01, 0.55, shade(col as string, 0.6), 0, hh, 0, { shadow: false }),
        box(0.9, 0.04, 0.75, shade(col as string, 0.8), 0, hh - 0.04, 0, { shadow: false }),
      );
      const label = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.36), decal(num as string));
      label.position.set(0, Math.min(0.3, hh * 0.5), 0.377);
      b.add(label);
      b.position.x = x;
      g.add(b);
    });
    return g;
  },

  /** A frame with three hanging punch bags that sway a little. */
  punch_bags: (_p, c, r) => {
    const g = group(
      box(0.12, 2.5, 0.12, '#2B2F36', -1.5, 0, 0), box(0.12, 2.5, 0.12, '#2B2F36', 1.5, 0, 0),
      box(3.2, 0.12, 0.12, '#2B2F36', 0, 2.45, 0),
      box(0.6, 0.06, 0.6, '#2B2F36', -1.5, 0, 0), box(0.6, 0.06, 0.6, '#2B2F36', 1.5, 0, 0),
    );
    [-0.9, 0, 0.9].forEach((x, i) => {
      const bag = group(
        box(0.015, 0.45, 0.015, '#8E99A8', 0, -0.45, 0, { shadow: false }),
        cyl(0.2, 1.05, i === 1 ? '#C0392B' : '#1C2027', 0, -1.5, 0),
        cyl(0.21, 0.08, '#3B4250', 0, -0.55, 0),
      );
      bag.position.set(x, 2.45, 0);
      g.add(bag);
      const ph = r() * 6;
      c.animate(t => { bag.rotation.z = Math.sin(t * 1.3 + ph) * 0.03; bag.rotation.x = Math.sin(t * 1.1 + ph * 2) * 0.025; });
    });
    return g;
  },

  /** A small boxing ring: a raised mat, corner posts with pads, and three ropes a side. */
  boxing_ring: p => {
    const s = p.size?.[0] ?? 3.6, h = 0.45;
    const g = group(
      box(s, h, s, '#E8ECEF', 0, 0, 0),
      box(s - 0.25, 0.03, s - 0.25, '#2F5FD0', 0, h, 0),
      // The red band stops 1 cm below the top, so it never fights the mat for the same surface.
      box(s + 0.02, 0.11, s + 0.02, '#C0392B', 0, h - 0.13, 0, { shadow: false }),
    );
    const c0 = s / 2 - 0.15;
    const pads = ['#C0392B', '#2F5FD0', '#F4F4F2', '#F4F4F2'];
    [[-c0, -c0], [c0, -c0], [c0, c0], [-c0, c0]].forEach(([x, z], i) => g.add(box(0.1, 1.4, 0.1, '#3B4250', x, h, z), box(0.16, 0.9, 0.16, pads[i], x, h + 0.4, z)));
    const ropes = ['#C0392B', '#F4F4F2', '#2F5FD0'];
    ropes.forEach((col, k) => {
      const y = h + 0.5 + k * 0.32;
      g.add(
        box(s - 0.3, 0.03, 0.03, col, 0, y, -c0, { shadow: false }), box(s - 0.3, 0.03, 0.03, col, 0, y, c0, { shadow: false }),
        box(0.03, 0.03, s - 0.3, col, -c0, y, 0, { shadow: false }), box(0.03, 0.03, s - 0.3, col, c0, y, 0, { shadow: false }),
      );
    });
    // Steps up to it.
    g.add(box(0.8, 0.15, 0.4, '#8E99A8', s / 2 - 0.6, 0, s / 2 + 0.2), box(0.8, 0.3, 0.2, '#8E99A8', s / 2 - 0.6, 0, s / 2 + 0.1));
    return g;
  },

  /** A row of TV screens on a bar, held up by two posts (screens face the front). */
  tv_row: (p, c) => {
    const [len] = p.size ?? [5, 0.2];
    const n = Math.max(2, Math.round(len / 1.25));
    const g = group(
      box(0.08, 2.5, 0.08, '#2B2F36', -len / 2, 0, -0.05), box(0.08, 2.5, 0.08, '#2B2F36', len / 2, 0, -0.05),
      box(len + 0.1, 0.08, 0.08, '#2B2F36', 0, 2.42, -0.05),
    );
    for (let i = 0; i < n; i++) {
      const x = -len / 2 + (len * (i + 0.5)) / n;
      const face = box(0.95, 0.55, 0.02, '', x, 1.82, 0.04, { material: glow(SCREEN), shadow: false });
      c.screen(null, face);
      g.add(box(1.0, 0.6, 0.05, '#151A22', x, 1.795, 0.0), box(0.04, 0.05, 0.04, '#2B2F36', x, 2.4, -0.03), face);
    }
    return g;
  },

  /** Industrial dome lights on cords, in rows across the prop's width and depth. */
  dome_pendants: (p, c) => {
    const [w, d] = p.size ?? [10, 4];
    const cols = Math.max(1, Math.round(w / 3.2)), rows = Math.max(1, Math.round(d / 3.2));
    const g = new THREE.Group();
    const domeGeo = new THREE.SphereGeometry(0.28, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = -w / 2 + (w * (i + 0.5)) / cols, z = -d / 2 + (d * (j + 0.5)) / rows;
      const top = c.wallHeight + 0.5, hang = c.wallHeight - 0.25;
      const dome = new THREE.Mesh(domeGeo, mat('#5E666E'));
      dome.position.set(x, hang, z);
      g.add(box(0.012, top - hang, 0.012, '#1C2027', x, hang, z, { shadow: false }), dome, ball(0.1, '', x, hang - 0.02, z, { material: glow('#FFF4D6'), shadow: false }));
    }
    return g;
  },

  /** A red lane stripe with white dashes down both edges. */
  lane_stripe: p => {
    const [len, wid] = p.size ?? [10, 0.4];
    const g = group(box(wid, 0.004, len, '#C8352F', 0, 0.009, 0, { shadow: false }));
    for (let z = -len / 2 + 0.3; z < len / 2; z += 0.9) {
      for (const x of [-wid / 2 - 0.12, wid / 2 + 0.12]) g.add(box(0.05, 0.004, 0.4, '#F4F4F2', x, 0.009, z + 0.2, { shadow: false }));
    }
    return g;
  },

  crate: p => {
    const c = p.color ?? '#C9A66B';
    return group(box(0.8, 0.7, 0.8, shade(c, 0.85), 0, 0, 0), box(0.82, 0.08, 0.82, shade(c, 0.6), 0, 0.62, 0, { shadow: false }));
  },
};

export function buildProp(p: PropL, c: PropCtx): THREE.Object3D {
  const r = rng(p.x * 13.7 + p.z * 7.3 + p.type.length);
  const make = CATALOGUE[p.type] ?? CATALOGUE.crate;
  const o = make(p, c, r);
  o.position.set(p.x, p.y, p.z);
  o.rotation.y = p.rot;
  o.userData.prop = p.type;
  return o;
}

export function knownProps(): string[] { return Object.keys(CATALOGUE); }
