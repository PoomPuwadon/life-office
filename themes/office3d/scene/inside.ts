// Stepping inside a room (step d): the rest of the floor dims under a dark
// sheet with a hole over the room. In the supply room, the memory cases glow
// in the colours of the units whose entries are listed, and the browse
// terminal pulses (memory style i, chosen 13 Oct).

import type { FloorL, Layout, RoomL } from '../layout/layout.ts';
import { THREE } from './kit.ts';

/** A dark sheet over the whole floor, just above the walls, with a hole over the room. In floor coordinates. */
export function dimmer(l: Layout, f: FloorL, r: RoomL): THREE.Mesh {
  const x0 = l.elevator.x - 3, x1 = f.w + 3, z0 = f.z0 - 3, z1 = f.z0 + f.d + 3;
  const R = r.rect;
  // Shape space is (x, -z); the sheet is laid flat afterwards.
  const s = new THREE.Shape([new THREE.Vector2(x0, -z0), new THREE.Vector2(x0, -z1), new THREE.Vector2(x1, -z1), new THREE.Vector2(x1, -z0)]);
  s.holes.push(new THREE.Path([new THREE.Vector2(R.x, -R.z), new THREE.Vector2(R.x + R.w, -R.z), new THREE.Vector2(R.x + R.w, -R.z - R.d), new THREE.Vector2(R.x, -R.z - R.d)]));
  const m = new THREE.Mesh(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#05070A', transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  m.position.y = l.wallHeight + 0.05;
  m.renderOrder = 5;
  m.userData.fade = 0;
  return m;
}

/** Glowing columns round the memory cases and a pulse at the terminal. */
export class MemoryGlow {
  readonly root = new THREE.Group();
  private mats: THREE.MeshBasicMaterial[] = [];
  private pulse: { ring: THREE.Mesh; mat: THREE.MeshBasicMaterial } | null = null;

  constructor(room: RoomL) {
    for (const p of room.props.filter(x => x.type === 'memory_case')) {
      const mat = new THREE.MeshBasicMaterial({ color: '#E06AB4', transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 2.1, 32, 1, true), mat);
      col.position.set(p.x, 1.05, p.z);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.7, 40).rotateX(-Math.PI / 2), mat);
      ring.position.set(p.x, 0.02, p.z);
      this.root.add(col, ring);
      this.mats.push(mat);
    }
    const term = room.props.find(x => x.type === 'terminal');
    if (term) {
      const mat = new THREE.MeshBasicMaterial({ color: '#6FE3E0', transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.62, 40).rotateX(-Math.PI / 2), mat);
      ring.position.set(term.x, 0.02, term.z);
      this.root.add(ring);
      this.pulse = { ring, mat };
    }
  }

  /** The colours of the units listed, shared round the cases; none: the room's own colour. */
  setColors(colors: string[]): void {
    this.mats.forEach((m, i) => m.color.set(colors.length ? colors[i % colors.length] : '#E06AB4'));
  }

  update(t: number, animate: boolean): void {
    this.mats.forEach((m, i) => { m.opacity = animate ? 0.18 + 0.12 * Math.sin(t * 2 + i) : 0.24; });
    if (this.pulse) {
      const q = animate ? (t * 0.8) % 1 : 0.3;
      this.pulse.ring.scale.setScalar(1 + q * 0.8);
      this.pulse.mat.opacity = 0.9 * (1 - q);
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    for (const m of this.mats) m.dispose();
    this.pulse?.mat.dispose();
  }
}
