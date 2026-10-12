// The mail carriers, drawn in code: the tall delivery pod with a mail locker,
// chosen on 12 Oct. It has a spot (`load`) where carried mail sits, and a
// small idle motion.

import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ball, box, cyl, glow, group, mat, THREE } from './kit.ts';
import type { Figure } from './characters.ts';

export type Robot = Figure & {
  /** How many letters it carries: the lit count on its locker door, and the green light on top while any. */
  setMail(n: number): void;
  /** Open or close the locker door (it swings over a moment). */
  setDoor(open: boolean): void;
  /** Where letters go in and come out, in the robot's own frame. */
  readonly slot: THREE.Vector3;
};

const TEAL = '#6FE3E0';
const WHITE = '#F2F4F5';

function rbox(w: number, h: number, d: number, radius: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, w * 0.49, h * 0.49, d * 0.49)), mat(color));
  m.position.set(x, y + h / 2, z);
  m.castShadow = true;
  return m;
}

function wheel(r: number, w: number, x: number, y: number, z: number): THREE.Mesh {
  const m = cyl(r, w, '#2B2F36', 0, 0, 0);
  m.rotation.z = Math.PI / 2;
  m.position.set(x, y, z);
  return m;
}

/** A pair of glowing eyes in groups, so blinking scales the group, not the eye's own size. */
function eyes(spread: number, y: number, z: number, w: number, h: number): THREE.Group[] {
  return [-spread, spread].map(x => {
    const e = group(box(w, h, 0.01, '', 0, -h / 2, 0, { material: glow(TEAL), shadow: false }));
    e.position.set(x, y, z);
    return e;
  });
}

/**
 * A tall delivery pod: a white six-wheeled base, a rounded column on it with a
 * lit ring, a mail locker whose door swings open to take letters in and give
 * them out (a lit count on the door says how many are inside; chosen 13 Oct),
 * a green light on top that blinks while it carries mail, a screen face near
 * the top and a flag.
 */
export function makeCarrier(): Robot {
  const body = new THREE.Group();
  const ring = new THREE.MeshBasicMaterial({ color: TEAL, toneMapped: false });
  const [eL, eR] = eyes(0.07, 1.06, 0.215, 0.07, 0.035);
  const flag = group(box(0.012, 0.55, 0.012, '#59626F', 0, 0, 0), box(0.15, 0.09, 0.005, '#E07A5F', 0.075, 0.45, 0));
  flag.position.set(-0.13, 1.18, -0.12);
  body.add(
    rbox(0.52, 0.22, 0.62, 0.08, WHITE, 0, 0.1, 0),
    rbox(0.42, 0.82, 0.42, 0.14, WHITE, 0, 0.3, 0),
    box(0.44, 0.03, 0.44, '', 0, 0.62, 0, { material: ring, shadow: false }),
    rbox(0.38, 0.06, 0.38, 0.03, '#DDE2E6', 0, 1.12, 0),
    rbox(0.3, 0.13, 0.02, 0.009, '#1C2027', 0, 0.98, 0.205),
    eL, eR, flag,
  );
  for (const x of [-0.27, 0.27]) for (const z of [-0.2, 0, 0.2]) body.add(wheel(0.07, 0.05, x, 0.07, z));
  // The locker: a dark opening behind a door hinged on its left edge, with a lit count on it.
  body.add(rbox(0.26, 0.28, 0.01, 0.006, '#2B2F36', 0, 0.29, 0.2), box(0.16, 0.02, 0.01, '', 0, 0.54, 0.22, { material: glow('#F2A541'), shadow: false }));
  const countCv = document.createElement('canvas');
  countCv.width = countCv.height = 64;
  const countTex = new THREE.CanvasTexture(countCv);
  countTex.colorSpace = THREE.SRGBColorSpace;
  const count = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial({ map: countTex, transparent: true, toneMapped: false }));
  count.position.set(0.14, 0.17, 0.012);
  const door = group(rbox(0.28, 0.3, 0.02, 0.009, '#E9ECEF', 0.14, 0, 0), box(0.02, 0.06, 0.02, '#8E99A8', 0.24, 0.12, 0.015), count);
  door.position.set(-0.14, 0.28, 0.205);
  body.add(door);
  // The mail light: dark when empty, blinking green while carrying.
  const lightMat = new THREE.MeshBasicMaterial({ color: '#1F3A2A', toneMapped: false });
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), lightMat);
  light.position.set(0.1, 1.18, 0.08);
  body.add(light, cyl(0.05, 0.02, '#59626F', 0.1, 1.16, 0.08));
  const green = new THREE.Color('#3BFF7A'), dim = new THREE.Color('#1F3A2A');
  let mail = -1, doorOpen = false;
  const paint = (n: number) => {
    const g = countCv.getContext('2d')!;
    g.clearRect(0, 0, 64, 64);
    g.fillStyle = n ? '#F2A541' : '#59626F';
    g.font = '700 46px "Chakra Petch", system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(String(Math.min(n, 99)), 32, 48);
    countTex.needsUpdate = true;
  };
  const teal = new THREE.Color(TEAL);
  const robot: Robot = {
    root: group(body),
    slot: new THREE.Vector3(0, 0.45, 0.12),
    setMail(n) { if (n !== mail) { mail = n; paint(n); } },
    setDoor(open) { doorOpen = open; },
    update(t) {
      flag.rotation.y = Math.sin(t * 2.5) * 0.25;
      ring.color.copy(teal).multiplyScalar(0.6 + 0.4 * Math.sin(t * 2));
      body.rotation.z = Math.sin(t * 1.1) * 0.01;
      const b = (t % 4.1) < 0.1 ? 0.1 : 1;
      eL.scale.y = eR.scale.y = b;
      door.rotation.y += ((doorOpen ? -1.7 : 0) - door.rotation.y) * 0.15;
      lightMat.color.copy(mail > 0 && Math.sin(t * 7) > 0 ? green : dim);
    },
  };
  robot.setMail(0);
  return robot;
}

const LILAC = '#B9A8F0';

/**
 * A helper bot (style ii from the 12 Oct lineup): a small caretaker cart with
 * a face screen on a short mast, a spray bottle and a towel on top, and a
 * lilac light strip so it never looks like a teal carrier. Helpers carry no
 * mail; they only keep a floor busy while no carrier roams it.
 */
export function makeHelper(): Figure {
  const eye = (x: number) => box(0.035, 0.035, 0.01, '', x, 0.08, 0.025, { material: glow(LILAC), shadow: false });
  const face = group(box(0.22, 0.15, 0.04, '#2B2F36', 0, 0, 0), eye(-0.05), eye(0.05));
  face.position.set(0, 0.62, -0.05);
  const root = group(
    box(0.4, 0.32, 0.34, WHITE, 0, 0.08, 0),
    box(0.42, 0.03, 0.36, LILAC, 0, 0.4, 0),
    box(0.03, 0.2, 0.03, '#8E99A8', 0, 0.43, -0.05),
    face,
    cyl(0.035, 0.12, '#5B9BF0', 0.1, 0.43, 0.08), box(0.05, 0.03, 0.03, '#E9ECEF', 0.1, 0.55, 0.08),
    box(0.12, 0.03, 0.1, '#F2C14E', -0.1, 0.43, 0.08),
    box(0.4, 0.04, 0.02, '', 0, 0.28, 0.18, { material: glow(LILAC), shadow: false }),
  );
  for (const x of [-0.16, 0.16]) for (const z of [-0.13, 0.13]) root.add(ball(0.05, '#2B2F36', x, 0.05, z));
  return { root, update(t) { face.rotation.y = Math.sin(t * 0.7) * 0.4; } };
}
