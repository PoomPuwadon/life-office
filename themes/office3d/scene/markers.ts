// The status marker under each agent (spec §16), style D from the 12 Oct
// lineup: a short column of light rising from a ring. Green working, blue
// resting, amber needs me (pulsing slowly), red error (pulsing fast).

import { THREE } from './kit.ts';

export type Status = 'working' | 'resting' | 'needs_you' | 'error';

export const STATUS_COLOR: Record<Status, string> = {
  working: '#3FB28F', resting: '#5B9BF0', needs_you: '#F2A93B', error: '#FF6B6B',
};

const ringGeo = new THREE.RingGeometry(0.38, 0.42, 40).rotateX(-Math.PI / 2);
const colGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.45, 32, 1, true).translate(0, 0.225, 0);

export class Beacon {
  readonly root = new THREE.Group();
  private ringMat: THREE.MeshBasicMaterial;
  private colMat: THREE.MeshBasicMaterial;
  private col: THREE.Mesh;
  private status: Status = 'resting';

  constructor() {
    const m = (o: number) => new THREE.MeshBasicMaterial({ transparent: true, opacity: o, toneMapped: false, depthWrite: false, side: THREE.DoubleSide });
    this.ringMat = m(0.95);
    this.colMat = m(0.28);
    const ring = new THREE.Mesh(ringGeo, this.ringMat);
    ring.position.y = 0.012;
    this.col = new THREE.Mesh(colGeo, this.colMat);
    this.root.add(ring, this.col);
    this.root.renderOrder = 2;
    this.set('resting');
  }

  set(s: Status): void {
    this.status = s;
    this.ringMat.color.set(STATUS_COLOR[s]);
    this.colMat.color.set(STATUS_COLOR[s]);
  }

  update(t: number, animate: boolean): void {
    const k = this.status === 'needs_you' ? 3 : this.status === 'error' ? 7 : 0;
    const p = k && animate ? 0.5 + 0.5 * Math.sin(t * k) : 1;
    this.colMat.opacity = 0.12 + 0.24 * p;
    this.ringMat.opacity = 0.55 + 0.4 * p;
    this.col.scale.y = 0.6 + 0.4 * p;
  }
}
