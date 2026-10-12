// Streak, badge and level moments (spec §16; style 3 with confetti, chosen
// 13 Oct): a rosette pins itself to the back wall of the unit's room by its
// sign, the wall's top glows, a label says what happened, and confetti bursts
// over the room. Orange for a streak, gold for a badge, violet for a level;
// a broken streak is a grey, drooping rosette with a red glow and no confetti.

import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { inward, type Layout, type RoomL } from '../layout/layout.ts';
import { box, group, THREE } from './kit.ts';

export type MomentKind = 'extended' | 'broken' | 'badge' | 'level';

const COLOR: Record<MomentKind, string> = { extended: '#F2A93B', broken: '#7A7F87', badge: '#F2C14E', level: '#B48CFF' };
const CONFETTI = ['#F2A93B', '#6FE3E0', '#FF6B6B', '#B48CFF', '#3FB28F'];
/** How long a moment shows, ms. */
const SHOW_MS = 4200;

export class Moment {
  readonly root = new THREE.Group();
  private t0: number;
  private kind: MomentKind;
  private rosette: THREE.Group;
  private glowMat: THREE.MeshBasicMaterial;
  private tag: CSS2DObject;
  private bits: { m: THREE.Mesh; v: THREE.Vector3; spin: number }[] = [];
  private centre: THREE.Vector3;

  /** In floor coordinates of the room's floor. */
  constructor(l: Layout, r: RoomL, kind: MomentKind, text: string, now: number) {
    this.t0 = now;
    this.kind = kind;
    const R = r.rect, into = inward(r.door.side);
    // The back wall is the one opposite the door; the rosette sits on it, right of the middle, facing into the room.
    const cx = R.x + R.w / 2, cz = R.z + R.d / 2;
    const half = Math.abs(into.z) > 0 ? R.d / 2 : R.w / 2;
    const span = Math.abs(into.z) > 0 ? R.w : R.d;
    // `into` points from the door into the room, so the back wall is that way from the middle.
    const back = new THREE.Vector3(cx + into.x * (half - 0.24), 0, cz + into.z * (half - 0.24));
    const side = new THREE.Vector3(into.z, 0, -into.x);
    const face = Math.atan2(-into.x, -into.z);
    const color = COLOR[kind];
    const rosM = new THREE.MeshBasicMaterial({ color, toneMapped: false, side: THREE.DoubleSide });
    const centre = new THREE.Mesh(new THREE.CircleGeometry(0.15, 24), new THREE.MeshBasicMaterial({ color: '#FFF4D6', toneMapped: false }));
    centre.position.z = 0.005;
    const tailL = box(0.09, 0.4, 0.01, '', -0.09, -0.42, -0.01, { material: rosM, shadow: false });
    const tailR = box(0.09, 0.4, 0.01, '', 0.09, -0.42, -0.01, { material: rosM, shadow: false });
    tailL.rotation.z = 0.12;
    tailR.rotation.z = -0.12;
    this.rosette = group(new THREE.Mesh(new THREE.CircleGeometry(0.24, 24), rosM), centre, tailL, tailR);
    this.rosette.position.copy(back).addScaledVector(side, Math.min(1.4, span * 0.2)).setY(l.wallHeight - 0.6);
    this.rosette.rotation.y = face;
    this.glowMat = new THREE.MeshBasicMaterial({ color: kind === 'broken' ? '#FF6B6B' : color, transparent: true, opacity: 0, toneMapped: false, depthWrite: false, side: THREE.DoubleSide });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(span * 0.85, 0.45), this.glowMat);
    glow.position.copy(back).setY(l.wallHeight - 0.3);
    glow.rotation.y = face;
    const el = document.createElement('div');
    el.className = `moment-tag${kind === 'broken' ? ' bad' : ''}`;
    el.textContent = text;
    this.tag = new CSS2DObject(el);
    this.tag.center.set(0.5, 1);
    // Above the room's name sign, so the two never overlap.
    this.tag.position.copy(this.rosette.position).setY(l.wallHeight + 1.3);
    this.root.add(this.rosette, glow, this.tag);
    this.centre = new THREE.Vector3(cx, l.wallHeight + 0.3, cz);
    if (kind !== 'broken') {
      for (let i = 0; i < 90; i++) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.06), new THREE.MeshBasicMaterial({ color: CONFETTI[i % CONFETTI.length], side: THREE.DoubleSide, toneMapped: false }));
        const a = Math.random() * Math.PI * 2, s = 0.6 + Math.random() * 2;
        this.bits.push({ m, v: new THREE.Vector3(Math.cos(a) * s, 2.5 + Math.random() * 2.5, Math.sin(a) * s), spin: 4 + Math.random() * 8 });
        this.root.add(m);
      }
    }
  }

  /** Animate; false once it is over (then call dispose). */
  update(now: number, animate: boolean): boolean {
    const age = now - this.t0;
    if (age > SHOW_MS) return false;
    const k = age / SHOW_MS;
    const pin = Math.min(1, age / 300);
    const broken = this.kind === 'broken';
    this.rosette.scale.setScalar(pin * (animate && !broken ? 1 + Math.sin(age / 160) * 0.05 : 1));
    this.rosette.rotation.z = broken ? -0.5 : animate ? Math.sin(age / 330) * 0.08 : 0;
    this.glowMat.opacity = (k < 0.85 ? 1 : (1 - k) / 0.15) * 0.4 * (animate ? 0.6 + 0.4 * Math.sin(age / 120) : 1);
    this.tag.visible = k < 0.92;
    const s = age / 1000;
    for (const b of this.bits) {
      b.m.visible = animate && s < 2.6;
      if (!b.m.visible) continue;
      b.m.position.set(this.centre.x + b.v.x * s, this.centre.y + b.v.y * s - 4.9 * s * s * 0.6, this.centre.z + b.v.z * s);
      b.m.rotation.set(b.spin * s, b.spin * s * 0.7, 0);
    }
    return true;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.tag.element.remove();
    this.root.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    });
  }
}
