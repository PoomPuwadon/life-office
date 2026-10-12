// Agents, drawn in code, in the "big-head mini" style chosen on 12 Oct: a big
// round head with shiny eyes on a small body. Each unit's agents share its
// colour, a hat, items and an outfit from the manifest's `agents` look, so
// departments can be told apart. Every agent has a little idle motion:
// breathing, glancing round, blinking and shifting weight.

import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { AgentLook } from '../layout/manifest.ts';
import { ball, box, cyl, glow, group, mat, rng, shade, THREE } from './kit.ts';
import type { RestPose } from '../layout/rest.ts';

export type Figure = { root: THREE.Group; update(t: number): void };

const SKIN = ['#F1C9A5', '#E0AC86', '#C68863', '#9C6644', '#F5D7BD'];
const HAIR = ['#2B1D14', '#4A3222', '#6B4A2B', '#1C1C1C', '#A0522D'];
const DARK = '#1C2027';

function rbox(w: number, h: number, d: number, radius: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, w * 0.49, h * 0.49, d * 0.49)), mat(color));
  m.position.set(x, y + h / 2, z);
  m.castShadow = true;
  return m;
}

/** A baseball cap: a low, snug crown, a curved peak, a button on top and a strap gap at the back. */
function baseballCap(r: number, y: number, accent: string): THREE.Group {
  const crown = new THREE.Mesh(new THREE.SphereGeometry(r * 1.03, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(accent));
  crown.scale.y = 0.62;
  crown.position.y = y - r * 0.42;
  const peak = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.0, r * 1.0, r * 0.05, 20, 1, false, -Math.PI * 0.32, Math.PI * 0.64), mat(shade(accent, 0.8)));
  peak.scale.z = 1.25;
  peak.position.set(0, y - r * 0.44, r * 0.32);
  return group(crown, peak, ball(r * 0.08, shade(accent, 0.7), 0, y + r * 0.2, 0), box(r * 0.3, r * 0.12, r * 0.04, '#2B2F36', 0, y - r * 0.4, -r * 1.0));
}

/** A hat on a head of radius r whose top is at y. */
function hat(kind: string | undefined, accent: string, r: number, y: number): THREE.Object3D | null {
  switch (kind) {
    case 'headset': {
      const band = new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, r * 0.07, 6, 20, Math.PI), mat('#2B2F36'));
      band.position.y = y - r;
      return group(band, ball(r * 0.22, '#2B2F36', -r * 1.02, y - r, 0), ball(r * 0.22, '#2B2F36', r * 1.02, y - r, 0),
        box(r * 0.07, r * 0.07, r * 0.65, '#2B2F36', r * 0.95, y - r * 1.5, r * 0.3), ball(r * 0.09, '', r * 0.95, y - r * 1.45, r * 0.65, { material: glow(accent) }));
    }
    case 'visor': {
      const brim = box(r * 1.6, r * 0.06, r * 0.9, '', 0, y - r * 0.55, r * 0.75, { material: new THREE.MeshLambertMaterial({ color: '#2E9C6E', transparent: true, opacity: 0.8 }) });
      return group(box(r * 2.06, r * 0.18, r * 2.06, shade(accent, 0.7), 0, y - r * 0.62, 0), brim);
    }
    case 'eyeshade': {
      // An accountant's green eyeshade: a curved see-through brim on a thin band.
      const brim = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 1.06, r * 1.42, r * 0.32, 24, 1, true, -Math.PI * 0.42, Math.PI * 0.84),
        new THREE.MeshLambertMaterial({ color: '#2E9C6E', transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
      );
      brim.position.y = y - r * 0.5;
      const band = new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, r * 0.05, 6, 24), mat('#1F6E4E'));
      band.rotation.x = Math.PI / 2;
      band.position.y = y - r * 0.42;
      return group(brim, band);
    }
    case 'headband': {
      const band = new THREE.Mesh(new THREE.TorusGeometry(r * 1.0, r * 0.1, 8, 28), mat(accent));
      band.rotation.x = Math.PI / 2 - 0.12;
      band.position.y = y - r * 0.55;
      return group(band, box(r * 0.25, r * 0.12, r * 0.03, '#FAFAFA', 0, y - r * 0.6, r * 1.0));
    }
    case 'cap_back': {
      // A baseball cap worn backwards: the strap gap shows at the front.
      const g = baseballCap(r, y, accent);
      g.rotation.y = Math.PI;
      return g;
    }
    case 'cap':
      return baseballCap(r, y, accent);
    case 'chef':
      return group(cyl(r * 0.85, r * 0.7, '#FAFAFA', 0, y - r * 0.35, 0), ball(r * 0.6, '#FAFAFA', -r * 0.35, y + r * 0.45, 0), ball(r * 0.6, '#FAFAFA', r * 0.35, y + r * 0.45, 0), ball(r * 0.65, '#FAFAFA', 0, y + r * 0.6, 0));
    case 'grad_cap': {
      const board = box(r * 2.2, r * 0.08, r * 2.2, DARK, 0, y + r * 0.02, 0);
      board.rotation.y = Math.PI / 4;
      return group(cyl(r * 0.8, r * 0.3, DARK, 0, y - r * 0.28, 0), board, box(r * 0.05, r * 0.6, r * 0.05, '#F2C14E', r * 0.9, y - r * 0.5, r * 0.4), ball(r * 0.1, '#F2C14E', r * 0.9, y - r * 0.55, r * 0.4));
    }
    case 'beanie': {
      const dome = new THREE.Mesh(new THREE.SphereGeometry(r * 1.06, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2), mat(accent));
      dome.position.y = y - r * 0.45;
      return group(dome, cyl(r * 1.08, r * 0.22, shade(accent, 0.75), 0, y - r * 0.6, 0), ball(r * 0.28, '#FAFAFA', 0, y + r * 0.55, 0));
    }
    default:
      return null;
  }
}

/** An item held in a hand (origin at the hand). */
function item(kind: string | undefined, accent: string): THREE.Object3D | null {
  switch (kind) {
    case 'tablet': return group(box(0.2, 0.26, 0.02, DARK, 0, -0.13, 0.05), box(0.17, 0.22, 0.005, '', 0, -0.11, 0.062, { material: glow('#6FE3E0'), shadow: false }));
    case 'calculator': return group(box(0.1, 0.15, 0.03, '#2B2F36', 0, -0.08, 0.05), box(0.08, 0.03, 0.005, '', 0, -0.03, 0.067, { material: glow('#9FF7B0'), shadow: false }));
    case 'clipboard': return group(box(0.2, 0.27, 0.015, '#8C6446', 0, -0.15, 0.05), box(0.17, 0.2, 0.006, '#F7F5EF', 0, -0.17, 0.06), box(0.08, 0.03, 0.02, '#8E99A8', 0, -0.04, 0.06));
    case 'stopwatch': return group(cyl(0.05, 0.025, '#C9CED6', 0, -0.06, 0.05), cyl(0.012, 0.03, '#C9CED6', 0, -0.03, 0.05), cyl(0.038, 0.027, '#F7F5EF', 0, -0.06, 0.05));
    case 'whistle': return group(box(0.01, 0.2, 0.01, accent, 0, -0.18, 0.04), cyl(0.025, 0.06, '#C9CED6', 0, -0.32, 0.04));
    case 'apple': return group(ball(0.06, '#D93A3A', 0, -0.06, 0.05), box(0.01, 0.04, 0.01, '#5E3B26', 0, 0, 0.05), ball(0.02, '#5BAE68', 0.025, 0.01, 0.05));
    case 'book': return group(box(0.16, 0.22, 0.05, accent, 0, -0.12, 0.05), box(0.15, 0.21, 0.045, '#F7F5EF', 0.005, -0.12, 0.05));
    case 'badge': return group(box(0.09, 0.12, 0.01, '#FAFAFA', 0, -0.07, 0.05), box(0.07, 0.03, 0.012, accent, 0, -0.04, 0.05));
    default: return null;
  }
}

/** Something worn round the neck, hanging on the chest (origin at the neck). */
function neckwear(kind: string | undefined, accent: string, chestZ: number, drop: number): THREE.Object3D | null {
  if (kind !== 'whistle') return null;
  const cord = new THREE.Mesh(new THREE.TorusGeometry(drop * 0.55, 0.008, 4, 16, Math.PI), mat(shade(accent, 0.6)));
  cord.rotation.z = Math.PI;
  cord.position.set(0, 0, chestZ);
  const w = group(cyl(0.025, 0.05, '#C9CED6', 0, 0, 0), ball(0.022, '#C9CED6', 0, 0.05, 0));
  w.rotation.x = Math.PI / 2;
  w.position.set(0, -drop * 0.55, chestZ + 0.02);
  return group(cord, w);
}

type FaceKind = 'dot' | 'oval' | 'shiny';

/** Eyes (blinkable), and optionally brows, a mouth and a nose, on the front of a head. */
function face(kind: FaceKind, r: number, z: number, opts: { mouth?: boolean; brows?: boolean; nose?: string }): { g: THREE.Group; eyes: THREE.Object3D[] } {
  const g = new THREE.Group();
  const eyes: THREE.Object3D[] = [];
  const ex = r * (kind === 'shiny' ? 0.38 : 0.34);
  for (const x of [-ex, ex]) {
    let e: THREE.Group;
    if (kind === 'dot') { e = group(ball(r * 0.08, DARK, 0, 0, 0)); e.scale.set(0.9, 1.25, 0.6); }
    else if (kind === 'oval') { e = group(ball(r * 0.12, '#FFFFFF', 0, 0, 0), ball(r * 0.075, DARK, 0, -r * 0.01, r * 0.07)); e.scale.set(0.85, 1.15, 0.5); }
    else { e = group(ball(r * 0.15, DARK, 0, 0, 0), ball(r * 0.05, '#FFFFFF', r * 0.05, r * 0.06, r * 0.12)); e.scale.set(0.9, 1.15, 0.5); }
    e.position.set(x, r * 0.08, z);
    g.add(e);
    eyes.push(e);
    if (opts.brows) {
      const b = box(r * 0.22, r * 0.045, r * 0.04, '#3A2A1E', x, r * 0.3, z - r * 0.02);
      b.rotation.z = x > 0 ? -0.12 : 0.12;
      g.add(b);
    }
  }
  if (opts.mouth) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r * 0.13, r * 0.025, 6, 12, Math.PI * 0.8), mat('#5A2A2A'));
    m.rotation.z = Math.PI + Math.PI * 0.1;
    m.position.set(0, -r * 0.2, z - r * 0.02);
    g.add(m);
  }
  if (opts.nose) g.add(ball(r * 0.07, opts.nose, 0, -r * 0.04, z + r * 0.02));
  return { g, eyes };
}

/** The body plan, in metres: a big head on a small body. */
const SP = {
  headR: 0.33, headY: 0.9,
  torsoW: 0.3, torsoH: 0.26, torsoD: 0.22, torsoY: 0.24,
  legH: 0.24, legR: 0.055,
  armL: 0.22, armR: 0.045, shoulderY: 0.48,
};

/** An agent figure in its unit's colour and look. */
export function makeAgent(look: AgentLook, accent: string, seed: number): AgentFigure {
  const sp = SP;
  const r = rng(seed);
  const skin = SKIN[Math.floor(r() * SKIN.length)], hair = HAIR[Math.floor(r() * HAIR.length)];
  const color = look.color ?? accent;
  const outfit = look.outfit ?? 'shirt';
  const athletic = look.build === 'athletic';
  const sporty = outfit === 'tracksuit' || outfit === 'tank' || outfit === 'tee' || outfit === 'polo';
  const trousers = outfit === 'tracksuit' ? shade(color, 0.45) : sporty ? '#2B2F36' : '#2E3440';
  // How far down the arm the sleeve goes: long, short or none.
  const sleeve = outfit === 'tank' ? 0 : outfit === 'tee' || outfit === 'polo' ? 0.4 : 1;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // Legs and shoes, each in a group that swings from the hip.
  const legs: THREE.Group[] = [];
  for (const x of [-sp.torsoW * 0.24, sp.torsoW * 0.24]) {
    const before = body.children.length;
    if (look.legs === 'shorts') {
      // Bare lower legs under shorts that stop just above the knee.
      body.add(cyl(sp.legR * 0.85, sp.legH * 0.6, skin, x, 0.05, 0), cyl(sp.legR * 1.2, sp.legH * 0.45, trousers, x, 0.05 + sp.legH * 0.55, 0));
    } else {
      body.add(cyl(sp.legR, sp.legH, trousers, x, 0.05, 0));
    }
    if (outfit === 'tracksuit') body.add(box(0.015, sp.legH * 0.9, 0.015, '#FAFAFA', x + sp.legR * 0.95, 0.08, 0, { shadow: false }));
    const shoe = rbox(sp.legR * 2.3, 0.09, sp.legR * 3.2, 0.04, sporty ? '#FAFAFA' : DARK, x, 0, sp.legR * 0.5);
    if (sporty) body.add(box(sp.legR * 2.32, 0.02, sp.legR * 3.22, color, x, 0.03, sp.legR * 0.5, { shadow: false }));
    body.add(shoe);
    const leg = new THREE.Group();
    leg.position.set(x, HIP, 0);
    for (const c of body.children.slice(before)) { c.position.x -= x; c.position.y -= HIP; leg.add(c); }
    body.add(leg);
    legs.push(leg);
  }

  // Torso, with the outfit's details.
  const torso = new THREE.Group();
  torso.position.y = sp.torsoY;
  const tw = sp.torsoW * (athletic ? 1.15 : 1);
  {
    const make = (w: number, h: number, d: number, c: string, x = 0, y = 0, z = 0) => rbox(w, h, d, Math.min(w, d) * 0.45, c, x, y, z);
    if (outfit === 'jacket') {
      // A white shirt under an open jacket in the unit colour.
      torso.add(make(tw, sp.torsoH, sp.torsoD, color), box(tw * 0.28, sp.torsoH * 0.85, 0.02, '#F4F6F7', 0, sp.torsoH * 0.12, sp.torsoD / 2 - 0.005, { shadow: false }), box(0.03, sp.torsoH * 0.5, 0.025, shade(color, 0.5), 0, sp.torsoH * 0.35, sp.torsoD / 2 + 0.005, { shadow: false }));
    } else if (outfit === 'suit') {
      // A suit jacket in the unit colour over a white shirt, with a tie.
      torso.add(make(tw, sp.torsoH, sp.torsoD, color), box(tw * 0.3, sp.torsoH * 0.6, 0.02, '#F4F6F7', 0, sp.torsoH * 0.38, sp.torsoD / 2 - 0.005, { shadow: false }));
    } else if (outfit === 'tank') {
      // A sleeveless top: bare shoulders, straps over them.
      torso.add(make(tw, sp.torsoH, sp.torsoD, color), box(tw * 0.62, sp.torsoH * 0.16, sp.torsoD * 0.8, skin, 0, sp.torsoH * 0.86, 0, { shadow: false }));
      for (const x of [-tw * 0.22, tw * 0.22]) torso.add(box(tw * 0.12, sp.torsoH * 0.18, sp.torsoD * 1.02, color, x, sp.torsoH * 0.84, 0, { shadow: false }));
    } else if (outfit === 'polo') {
      torso.add(make(tw, sp.torsoH, sp.torsoD, color), box(tw * 0.5, sp.torsoH * 0.1, sp.torsoD * 1.04, '#FAFAFA', 0, sp.torsoH * 0.9, 0, { shadow: false }), box(0.03, sp.torsoH * 0.3, 0.02, '#FAFAFA', 0, sp.torsoH * 0.6, sp.torsoD / 2, { shadow: false }));
    } else if (outfit === 'tee') {
      torso.add(make(tw, sp.torsoH, sp.torsoD, color), box(tw * 0.5, 0.025, sp.torsoD * 0.3, shade(color, 0.7), 0, sp.torsoH * 0.95, sp.torsoD * 0.32, { shadow: false }));
    } else if (outfit === 'tracksuit') {
      torso.add(make(tw, sp.torsoH, sp.torsoD, color), box(0.015, sp.torsoH * 0.9, 0.02, '#FAFAFA', 0, sp.torsoH * 0.05, sp.torsoD / 2, { shadow: false }), box(tw * 0.5, sp.torsoH * 0.12, sp.torsoD * 1.02, '#FAFAFA', 0, sp.torsoH * 0.9, 0, { shadow: false }));
    } else {
      torso.add(make(tw, sp.torsoH, sp.torsoD, color), box(tw * 0.42, sp.torsoH * 0.12, sp.torsoD * 1.02, shade(color, 0.75), 0, sp.torsoH * 0.88, 0, { shadow: false }));
    }
  }
  body.add(torso);

  // Arms, the right one holding the item, the left one the second item.
  const armColour = color;
  const arm = (side: number) => {
    const a = new THREE.Group();
    a.position.set(side * (tw / 2 + sp.armR * 0.6), sp.shoulderY, 0);
    if (sleeve > 0) a.add(cyl(sp.armR * (sleeve < 1 ? 1.15 : 1), sp.armL * sleeve, armColour, 0, -sp.armL * sleeve, 0));
    if (sleeve < 1) a.add(cyl(sp.armR * 0.92, sp.armL * (1 - sleeve) + 0.01, skin, 0, -sp.armL, 0));
    if (outfit === 'tracksuit') a.add(box(0.012, sp.armL * 0.9, 0.012, '#FAFAFA', side * sp.armR, -sp.armL * 0.95, 0, { shadow: false }));
    const hand = ball(sp.armR * 1.25, skin, 0, -sp.armL - sp.armR * 0.6, 0);
    a.add(hand);
    a.rotation.z = side * 0.12;
    body.add(a);
    return a;
  };
  const armR = arm(1), armL = arm(-1);
  const it = item(look.item, color);
  if (it) { it.position.set(0, -sp.armL - sp.armR * 0.6, 0.03); it.scale.setScalar(sp.armL / 0.4 * 0.9 + 0.2); armR.add(it); }
  const it2 = item(look.item2, color);
  if (it2) { it2.position.set(0, -sp.armL - sp.armR * 0.6, 0.03); armL.add(it2); }
  if (look.wristband) armL.add(box(sp.armR * 2.3, 0.04, sp.armR * 2.3, '#FAFAFA', 0, -sp.armL * 0.85, 0, { shadow: false }));

  // Head.
  const head = new THREE.Group();
  head.position.y = sp.headY;
  const hr = sp.headR;
  const faceZ = hr * 0.93;
  {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(hr * 1.06, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), mat(hair));
    cap.position.set(0, hr * 0.06, -hr * 0.06);
    const fringe = box(hr * 1.2, hr * 0.22, hr * 0.3, hair, 0, hr * 0.42, hr * 0.68);
    fringe.rotation.x = 0.4;
    head.add(ball(hr, skin, 0, 0, 0), cap, fringe, ball(hr * 0.16, skin, -hr * 0.98, -hr * 0.05, 0), ball(hr * 0.16, skin, hr * 0.98, -hr * 0.05, 0));
  }
  const f = face('shiny', hr, faceZ, { mouth: true });
  head.add(f.g);
  if (look.glasses) {
    // Round frames over the eyes, joined by a bridge.
    const ex = hr * 0.38;
    for (const x of [-ex, ex]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(hr * 0.2, hr * 0.03, 6, 20), mat('#2B2F36'));
      rim.position.set(x, hr * 0.08, faceZ + hr * 0.06);
      head.add(rim);
    }
    head.add(box(ex * 0.9, hr * 0.03, hr * 0.03, '#2B2F36', 0, hr * 0.12, faceZ + hr * 0.07));
  }
  const h = hat(look.hat, color, hr, hr);
  if (h) head.add(h);
  body.add(head);
  if (look.tie || outfit === 'suit') {
    const tie = group(box(0.05, 0.04, 0.02, shade(color, 0.5), 0, -0.04, 0), box(0.05, sp.torsoH * 0.5, 0.015, shade(color, 0.5), 0, -0.04 - sp.torsoH * 0.5, 0));
    tie.position.set(0, sp.torsoY + sp.torsoH * 0.98, sp.torsoD / 2 + 0.012);
    body.add(tie);
  }
  const nw = neckwear(look.neck, color, sp.torsoD / 2 + 0.01, sp.torsoH * 0.5);
  if (nw) { nw.position.y = sp.torsoY + sp.torsoH * 0.98; body.add(nw); }

  root.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  const ph = r() * 10;
  const rig: Rig = { body, torso, head, legs: legs as [THREE.Group, THREE.Group], armR, armL, eyes: f.eyes };
  return {
    root,
    update(t: number) { pose(rig, 'stand', t + ph, {}); },
    act(p, t, o = {}) { pose(rig, p, t + ph, o); },
  };
}

/* ---------- poses ---------- */

/** Hip height: legs swing from here, and a seated body drops by it. */
const HIP = SP.legH + 0.05;

/** Everything an agent can be seen doing. Work poses come from a room's `work`; rest poses from `layout/rest.ts`. */
export type Pose =
  | 'stand' | 'walk' | 'run' | 'wait' | 'ride'
  | 'type' | 'monitor' | 'stamp' | 'read' | 'plan' | 'chop' | 'clipboard' | 'desk_idle'
  | 'cheer' | 'slump' | 'hop'
  | RestPose;

export type AgentFigure = Figure & {
  /** Pose the figure for time t (seconds). `speed` is m/s while walking. */
  act(p: Pose, t: number, o?: PoseOpts): void;
};

/** `speed`: m/s while walking. `legs`: how far seated legs swing forward from hanging straight down (radians, negative). */
export type PoseOpts = { speed?: number; legs?: number };

type Rig = { body: THREE.Group; torso: THREE.Group; head: THREE.Group; legs: [THREE.Group, THREE.Group]; armR: THREE.Group; armL: THREE.Group; eyes: THREE.Object3D[] };

/** Work done standing at the desk; the other work poses sit. */
export const STANDING_WORK = new Set<string>(['chop', 'clipboard']);
/** Poses where the figure sits on whatever it is placed on (its root is at seat height). */
export const SEATED = new Set<Pose>(['type', 'monitor', 'stamp', 'read', 'plan', 'desk_idle', 'sit', 'sip_sit', 'bike', 'row', 'curl']);

function pose(g: Rig, p: Pose, s: number, o: PoseOpts): void {
  const { body, torso, head, legs: [lL, lR], armR, armL } = g;
  body.position.set(0, 0, 0);
  body.rotation.set(0, 0, 0);
  torso.scale.y = 1 + Math.sin(s * 1.6) * 0.015;
  head.rotation.set(0, 0, 0);
  lL.rotation.set(0, 0, 0); lR.rotation.set(0, 0, 0);
  armR.rotation.set(0, 0, 0.12); armL.rotation.set(0, 0, -0.12);
  armR.position.z = armL.position.z = 0;
  let blink = (s % 4.2) < 0.12 ? 0.15 : 1;
  const wave = (k: number) => Math.sin(s * k);

  if (SEATED.has(p)) {
    body.position.y = -HIP + 0.02;
    // Legs hang down off the seat (sitting 2, chosen 13 Oct).
    lL.rotation.x = lR.rotation.x = o.legs ?? -0.85;
    armR.rotation.x = armL.rotation.x = -0.35;
  }
  switch (p) {
    case 'stand':
      head.rotation.y = Math.sin(s * 0.35) * 0.35 * Math.max(0, Math.sin(s * 0.17));
      body.rotation.z = wave(0.5) * 0.015;
      armR.rotation.x = wave(0.8) * 0.04;
      break;
    case 'walk': case 'run': {
      // 'run' with no speed is running on the spot (a treadmill).
      const run = p === 'run' || (o.speed ?? 1) > 2.4;
      const k = run ? 13 : 8 + Math.min(4, (o.speed ?? 1) * 1.5);
      const c = Math.sin(s * k);
      lL.rotation.x = c * (run ? 0.85 : 0.55); lR.rotation.x = -lL.rotation.x;
      armR.rotation.x = -c * (run ? 0.9 : 0.5); armL.rotation.x = -armR.rotation.x;
      body.position.y = Math.abs(Math.cos(s * k)) * (run ? 0.05 : 0.025);
      body.rotation.x = run ? 0.16 : 0.04;
      break;
    }
    case 'wait': case 'ride':
      head.rotation.x = -0.25;
      if (p === 'wait') lR.rotation.x = Math.max(0, wave(6)) * -0.15;
      break;
    case 'desk_idle':
      head.rotation.y = wave(0.4) * 0.3;
      break;
    case 'type':
      armR.rotation.x = -1.25 + wave(14) * 0.1; armL.rotation.x = -1.25 - wave(14) * 0.1;
      armR.rotation.z = 0.35; armL.rotation.z = -0.35;
      head.rotation.x = 0.1;
      break;
    case 'monitor':
      armR.rotation.x = armL.rotation.x = -1.1;
      armR.rotation.z = 0.3; armL.rotation.z = -0.3;
      head.rotation.y = Math.sin(s * 0.6) * 0.5;
      head.rotation.x = -0.05;
      break;
    case 'stamp': {
      const q = (s % 1.3) / 1.3;
      armL.rotation.x = -1.1; armL.rotation.z = -0.3;
      armR.rotation.x = q < 0.6 ? -1.1 - (q / 0.6) * 0.9 : -2.0 + ((q - 0.6) / 0.4) * 0.9;
      head.rotation.x = 0.25;
      break;
    }
    case 'read':
      armR.rotation.x = armL.rotation.x = -1.0;
      armR.rotation.z = 0.45; armL.rotation.z = -0.45;
      head.rotation.x = 0.3;
      // Now and then, turn a page.
      if ((s % 6) > 5.4) armL.rotation.z = -0.45 + Math.sin((((s % 6) - 5.4) / 0.6) * Math.PI) * 0.6;
      break;
    case 'plan':
      armL.rotation.x = -1.0; armL.rotation.z = -0.3;
      armR.rotation.x = -1.2 + Math.sin(s * 4) * 0.12; armR.rotation.z = 0.3 + Math.cos(s * 4) * 0.12;
      head.rotation.x = 0.25;
      break;
    case 'chop':
      armL.rotation.x = -0.9; armL.rotation.z = -0.25;
      armR.rotation.x = -0.9 - Math.abs(wave(10)) * 0.6; armR.rotation.z = 0.2;
      head.rotation.x = 0.3;
      break;
    case 'clipboard':
      armR.rotation.x = -1.35; armR.rotation.z = 0.45;
      armL.rotation.x = -1.15 + wave(9) * 0.06; armL.rotation.z = -0.3;
      head.rotation.x = (s % 5) > 4 ? -0.1 : 0.3;
      break;
    case 'cheer':
      body.position.y = Math.abs(wave(9)) * 0.08;
      armR.rotation.z = 2.5; armL.rotation.z = -2.5;
      head.rotation.x = -0.2;
      break;
    case 'slump':
      head.rotation.x = 0.45; head.rotation.y = wave(5) * 0.25;
      body.rotation.x = 0.12;
      armR.rotation.z = 0.05; armL.rotation.z = -0.05;
      break;
    case 'hop':
      body.position.y = Math.max(0, wave(10)) * 0.12;
      head.rotation.x = -0.45;
      armR.rotation.z = 0.6; armL.rotation.z = -0.6;
      break;
    case 'bike':
      lL.rotation.x = -1.2 + wave(9) * 0.4; lR.rotation.x = -1.2 - wave(9) * 0.4;
      armR.rotation.x = armL.rotation.x = -1.2;
      body.rotation.x = 0.25;
      break;
    case 'row': {
      const c = wave(2.6);
      lL.rotation.x = lR.rotation.x = -1.35 + c * 0.25;
      armR.rotation.x = armL.rotation.x = -1.35 - c * 0.35;
      body.rotation.x = -c * 0.22;
      break;
    }
    case 'curl':
      armR.rotation.x = -0.25 - Math.max(0, wave(2.4)) * 1.8;
      armL.rotation.x = -0.25 - Math.max(0, -wave(2.4)) * 1.8;
      armR.rotation.z = 0.1; armL.rotation.z = -0.1;
      break;
    case 'press': {
      const c = (wave(2) + 1) / 2;
      armR.rotation.x = armL.rotation.x = -2.2 - c * 0.85;
      armR.rotation.z = 0.35; armL.rotation.z = -0.35;
      body.position.y = -0.025 * (1 - c);
      break;
    }
    case 'box': {
      const c = wave(6);
      armR.rotation.x = -1.5 - Math.max(0, c) * 0.15; armR.position.z = Math.max(0, c) * 0.08;
      armL.rotation.x = -1.5 - Math.max(0, -c) * 0.15; armL.position.z = Math.max(0, -c) * 0.08;
      armR.rotation.z = 0.3; armL.rotation.z = -0.3;
      body.rotation.y = c * 0.15;
      lR.rotation.x = 0.2; lL.rotation.x = -0.2;
      break;
    }
    case 'stretch':
      armR.rotation.z = 2.9; armL.rotation.z = -2.9;
      body.rotation.z = Math.sin(s * 0.8) * 0.28;
      break;
    case 'sit':
      armR.rotation.x = armL.rotation.x = -0.6;
      head.rotation.y = Math.sin(s * 0.3) * 0.4;
      break;
    case 'sip': case 'sip_sit': {
      const q = s % 5;
      armL.rotation.x = p === 'sip' ? 0 : -0.6;
      armR.rotation.x = q < 1.2 ? -2.3 : -0.9; armR.rotation.z = q < 1.2 ? 0.55 : 0.2;
      head.rotation.x = q < 1.2 ? -0.15 : 0;
      break;
    }
    case 'play':
      armR.rotation.x = armL.rotation.x = -1.3;
      armR.rotation.z = 0.35 + wave(16) * 0.08; armL.rotation.z = -0.35;
      head.rotation.x = -0.1;
      body.rotation.z = wave(1.3) * 0.05;
      break;
    case 'pong':
      armR.rotation.x = -1.0 + Math.sin(s * 3.2) * 0.4; armR.rotation.z = 0.5 + Math.cos(s * 3.2) * 0.4;
      body.rotation.y = Math.sin(s * 3.2) * 0.15;
      break;
    case 'nap':
      // Lying on its back along the bed, head towards -z, eyes shut.
      body.rotation.x = -Math.PI / 2;
      body.position.set(0, 0.22, 0.55);
      armR.rotation.z = 0.25; armL.rotation.z = -0.25;
      head.rotation.x = 0.15;
      torso.scale.y = 1 + Math.sin(s * 0.9) * 0.03;
      blink = 0.1;
      break;
    case 'chat':
      armR.rotation.x = -0.6 + Math.sin(s * 2.3) * 0.35; armR.rotation.z = 0.35;
      head.rotation.x = Math.sin(s * 1.7) * 0.08;
      head.rotation.y = Math.sin(s * 0.5) * 0.15;
      break;
  }
  for (const e of g.eyes) e.scale.y = (e.userData.sy ??= e.scale.y) * blink;
}
