// Building blocks for everything the scene draws: cached materials, shared
// geometries and small helpers for boxes, cylinders and balls. Every shape is
// made in code; there are no image or model files.

import * as THREE from 'three';

const box1 = new THREE.BoxGeometry(1, 1, 1);
const cyl1 = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
const cyl1lo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
const ball1 = new THREE.SphereGeometry(0.5, 14, 10);
const blob1 = new THREE.IcosahedronGeometry(0.5, 0);
const cone1 = new THREE.ConeGeometry(0.5, 1, 14);

const mats = new Map<string, THREE.Material>();

/** A matte material in this colour, shared by everything that uses it. */
export function mat(color: string, opts: { flat?: boolean } = {}): THREE.MeshLambertMaterial {
  const key = `l:${color}:${opts.flat ? 1 : 0}`;
  let m = mats.get(key) as THREE.MeshLambertMaterial | undefined;
  if (!m) { m = new THREE.MeshLambertMaterial({ color, flatShading: !!opts.flat }); mats.set(key, m); }
  return m;
}

/** A material that ignores lighting: screens, LEDs, light strips. */
export function glow(color: string): THREE.MeshBasicMaterial {
  const key = `b:${color}`;
  let m = mats.get(key) as THREE.MeshBasicMaterial | undefined;
  if (!m) { m = new THREE.MeshBasicMaterial({ color, toneMapped: false }); mats.set(key, m); }
  return m;
}

/** See-through glass. */
export function glass(color = '#BFE6EE', opacity = 0.22): THREE.MeshLambertMaterial {
  const key = `g:${color}:${opacity}`;
  let m = mats.get(key) as THREE.MeshLambertMaterial | undefined;
  if (!m) { m = new THREE.MeshLambertMaterial({ color, transparent: true, opacity, depthWrite: false }); mats.set(key, m); }
  return m;
}

type Opt = { shadow?: boolean; material?: THREE.Material };

function place(mesh: THREE.Mesh, x: number, y: number, z: number, o: Opt): THREE.Mesh {
  mesh.position.set(x, y, z);
  const s = o.shadow ?? true;
  mesh.castShadow = s;
  mesh.receiveShadow = true;
  return mesh;
}

/** A box `w` wide, `h` tall, `d` deep, standing with its base at y. */
export function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0, o: Opt = {}): THREE.Mesh {
  const m = new THREE.Mesh(box1, o.material ?? mat(color));
  m.scale.set(w, h, d);
  return place(m, x, y + h / 2, z, o);
}

/** An upright cylinder of radius r and height h, base at y. */
export function cyl(r: number, h: number, color: string, x = 0, y = 0, z = 0, o: Opt & { low?: boolean } = {}): THREE.Mesh {
  const m = new THREE.Mesh(o.low ? cyl1lo : cyl1, o.material ?? mat(color));
  m.scale.set(r * 2, h, r * 2);
  return place(m, x, y + h / 2, z, o);
}

/** A cone pointing up, base at y. */
export function cone(r: number, h: number, color: string, x = 0, y = 0, z = 0, o: Opt = {}): THREE.Mesh {
  const m = new THREE.Mesh(cone1, o.material ?? mat(color));
  m.scale.set(r * 2, h, r * 2);
  return place(m, x, y + h / 2, z, o);
}

/** A ball of radius r centred at (x, y, z). */
export function ball(r: number, color: string, x = 0, y = 0, z = 0, o: Opt = {}): THREE.Mesh {
  const m = new THREE.Mesh(ball1, o.material ?? mat(color));
  m.scale.setScalar(r * 2);
  return place(m, x, y, z, o);
}

/** A faceted lump, for foliage. Centred at (x, y, z). */
export function blob(r: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(blob1, mat(color, { flat: true }));
  m.scale.setScalar(r * 2);
  return place(m, x, y, z, {});
}

export function group(...children: THREE.Object3D[]): THREE.Group {
  const g = new THREE.Group();
  for (const c of children) g.add(c);
  return g;
}

/** A small deterministic random sequence, so props look varied but the same every load. */
export function rng(seed: number): () => number {
  let s = Math.floor(Math.abs(seed) * 9301 + 49297) % 233280 || 1;
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
}

export function shade(hex: string, f: number): string {
  const c = new THREE.Color(hex);
  const h = { h: 0, s: 0, l: 0 };
  c.getHSL(h);
  c.setHSL(h.h, h.s, Math.min(1, Math.max(0, h.l * f)));
  return `#${c.getHexString()}`;
}

/** Floor finishes: a base colour and a pattern drawn in code. */
const FINISHES: Record<string, { base: string; line: string; pattern: 'planks' | 'tiles' | 'grid' | 'speckle' | 'plain' | 'marble' | 'raised' | 'rubber' | 'stripes' | 'checker' | 'concrete'; size: number }> = {
  gym_rubber: { base: '#2B2F35', line: '#202328', pattern: 'rubber', size: 1 },
  sport_floor: { base: '#9AAABA', line: '#8A9AAB', pattern: 'tiles', size: 2 },
  soft_mat: { base: '#24434E', line: '#2B4F5B', pattern: 'checker', size: 1.2 },
  // The gym: grey polished concrete in big slabs, and bright mown turf.
  polished_concrete: { base: '#7D8388', line: '#73797E', pattern: 'concrete', size: 3 },
  turf: { base: '#3E9E4A', line: '#46AB53', pattern: 'stripes', size: 2 },
  marble: { base: '#E4E0D8', line: '#CDC6BA', pattern: 'marble', size: 1.6 },
  raised_floor: { base: '#2A3340', line: '#3A4656', pattern: 'raised', size: 0.6 },
  studio_wood: { base: '#D6B488', line: '#C29F72', pattern: 'planks', size: 1.6 },
  study_carpet: { base: '#6E86AE', line: '#647CA3', pattern: 'speckle', size: 1 },
  hq_tile: { base: '#C9D5D1', line: '#A3B4AF', pattern: 'tiles', size: 1.2 },
  dark: { base: '#242D3D', line: '#2F3B50', pattern: 'grid', size: 1 },
  wood: { base: '#B98A5E', line: '#A57A50', pattern: 'planks', size: 2 },
  wood_dark: { base: '#8C6446', line: '#7A563B', pattern: 'planks', size: 2 },
  light_wood: { base: '#E2CBA6', line: '#D3BA93', pattern: 'planks', size: 2 },
  light: { base: '#E9ECEA', line: '#DADFDC', pattern: 'tiles', size: 1 },
  tile: { base: '#F1F3F1', line: '#D9DEDA', pattern: 'tiles', size: 0.6 },
  concrete: { base: '#A9A9A4', line: '#9A9A95', pattern: 'tiles', size: 2 },
  carpet: { base: '#7C8698', line: '#727C8E', pattern: 'speckle', size: 1 },
  carpet_blue: { base: '#5D7397', line: '#546A8D', pattern: 'speckle', size: 1 },
  rubber: { base: '#C9D2D6', line: '#BAC4C9', pattern: 'speckle', size: 1 },
  hall: { base: '#9EA3A8', line: '#8F959A', pattern: 'tiles', size: 1.5 },
  hall_dark: { base: '#1D2431', line: '#283246', pattern: 'grid', size: 1.5 },
  hall_light: { base: '#D8DCDA', line: '#C8CDCA', pattern: 'tiles', size: 1.5 },
};

const textures = new Map<string, THREE.CanvasTexture>();

function finishTexture(name: string): THREE.CanvasTexture {
  let t = textures.get(name);
  if (t) return t;
  const f = FINISHES[name] ?? FINISHES.carpet;
  const n = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  g.fillStyle = f.base;
  g.fillRect(0, 0, n, n);
  g.strokeStyle = f.line;
  g.fillStyle = f.line;
  g.lineWidth = 2;
  const r = rng(name.length * 7);
  if (f.pattern === 'planks') {
    for (let i = 0; i < 4; i++) {
      g.beginPath(); g.moveTo(0, i * 32 + 1); g.lineTo(n, i * 32 + 1); g.stroke();
      const x = (i % 2 ? 0.25 : 0.75) * n;
      g.beginPath(); g.moveTo(x, i * 32); g.lineTo(x, i * 32 + 32); g.stroke();
    }
  } else if (f.pattern === 'tiles') {
    // Grout, with a faint light edge so each tile reads as a slab.
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, n - 3, n - 3);
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(3, n - 3); g.lineTo(3, 3); g.lineTo(n - 3, 3); g.stroke();
  } else if (f.pattern === 'grid') {
    g.strokeRect(1, 1, n - 2, n - 2);
    g.fillRect(n / 2 - 1, n / 2 - 1, 2, 2);
  } else if (f.pattern === 'marble') {
    // Large slabs with soft grey veins.
    g.strokeRect(1, 1, n - 2, n - 2);
    g.strokeStyle = 'rgba(150,140,128,0.45)';
    g.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      let x = r() * n, y = 0;
      g.moveTo(x, y);
      while (y < n) { x += (r() - 0.5) * 30; y += 12 + r() * 14; g.lineTo(x, y); }
      g.stroke();
    }
  } else if (f.pattern === 'rubber') {
    // Interlocking rubber tiles: dark, with flecks of colour and a seam round each tile.
    const flecks = ['#4A5466', '#5B6A80', '#3E6E8E', '#7A3B3B', '#59616C'];
    for (let i = 0; i < 520; i++) { g.fillStyle = flecks[i % flecks.length]; g.fillRect(r() * n, r() * n, 2, 2); }
    g.strokeStyle = f.line;
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, n - 3, n - 3);
  } else if (f.pattern === 'concrete') {
    // Polished concrete: soft cloudy patches and a faint saw-cut joint.
    for (let i = 0; i < 40; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)';
      g.beginPath(); g.arc(r() * n, r() * n, 6 + r() * 22, 0, Math.PI * 2); g.fill();
    }
    g.lineWidth = 1.5;
    g.strokeRect(0.75, 0.75, n - 1.5, n - 1.5);
  } else if (f.pattern === 'stripes') {
    // Mown turf: two bands of green.
    g.fillRect(0, 0, n / 2, n);
  } else if (f.pattern === 'checker') {
    // Soft puzzle mats in two shades.
    g.fillRect(0, 0, n / 2, n / 2);
    g.fillRect(n / 2, n / 2, n / 2, n / 2);
  } else if (f.pattern === 'raised') {
    // Raised-floor panels: a seam round each panel and a grid of air holes in some.
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, n - 3, n - 3);
    g.fillStyle = '#1F2732';
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) g.fillRect(24 + i * 16, 24 + j * 16, 6, 6);
  } else if (f.pattern === 'speckle') {
    for (let i = 0; i < 220; i++) g.fillRect(r() * n, r() * n, 2, 2);
  }
  t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  textures.set(name, t);
  return t;
}

/** A floor patch w × d with its finish, top surface at y. Pattern repeats every `size` metres. */
export function floorPatch(w: number, d: number, finish: string, x: number, y: number, z: number): THREE.Mesh {
  const f = FINISHES[finish] ?? FINISHES.carpet;
  const geo = new THREE.PlaneGeometry(w, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / f.size, uv.getY(i) * d / f.size);
  const key = `f:${finish}`;
  let m = mats.get(key) as THREE.MeshLambertMaterial | undefined;
  if (!m) { m = new THREE.MeshLambertMaterial({ map: finishTexture(finish) }); mats.set(key, m); }
  const mesh = new THREE.Mesh(geo, m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x + w / 2, y, z + d / 2);
  mesh.receiveShadow = true;
  return mesh;
}

/** Wall colours per floor finish: body, the cap that shows the cut (glowing on HQ), and the skirting. */
export function wallColours(floorFinish: string): { body: string; cap: string; base: string; glowCap: boolean } {
  if (floorFinish === 'dark') return { body: '#2B3342', cap: '#5CE6E1', base: '#1E2430', glowCap: true };
  if (floorFinish === 'light') return { body: '#F3F3F0', cap: '#5E666E', base: '#DADDD9', glowCap: false };
  return { body: '#DCD6CB', cap: '#3E434B', base: '#B9B1A3', glowCap: false };
}

/** Blend two colours: t = 0 gives a, 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  return `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;
}

export { THREE };
