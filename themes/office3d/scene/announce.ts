// The announcement (spec §3, §16): when a resting agent is called, all three
// styles from the 12 Oct lineup play together in its rest place. The room's
// speaker sends out sound rings under a "Calling <name>" banner, the room's
// screens flash in the unit's colour with the name, and a spotlight drops on
// the agent while it hears the call.

import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { THREE } from './kit.ts';

const RING_COLOR = '#F2A93B';
/** How long the speaker and screens keep calling, ms. */
export const CALL_MS = 3200;

const torus = new THREE.TorusGeometry(0.25, 0.02, 6, 32).rotateX(Math.PI / 2);
const beamGeo = new THREE.CylinderGeometry(0.15, 0.6, 3.2, 32, 1, true).translate(0, 1.6, 0);
const floorRing = new THREE.RingGeometry(0.4, 0.46, 40).rotateX(-Math.PI / 2);

function tag(cls: string, html: string): CSS2DObject {
  const el = document.createElement('div');
  el.className = cls;
  el.innerHTML = html;
  const o = new CSS2DObject(el);
  o.center.set(0.5, 1);
  return o;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** One call: lives in the rest place's floor group until it is done. */
export class Call {
  readonly root = new THREE.Group();
  readonly started: number;
  private rings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
  private banner: CSS2DObject;
  private screenTags: CSS2DObject[] = [];
  private screens: { mesh: THREE.Mesh; was: THREE.Material | THREE.Material[] }[];
  private flash: THREE.MeshBasicMaterial;
  private flashDim: THREE.MeshBasicMaterial;
  private beam: THREE.Mesh;
  private beamMat: THREE.MeshBasicMaterial;
  private spotRing: THREE.Mesh;
  private spotMat: THREE.MeshBasicMaterial;

  /**
   * `speaker`: where the sound comes from, in floor coordinates. `screens`: the
   * room's screen faces. The spotlight is moved onto the agent by `follow`.
   */
  constructor(now: number, name: string, color: string, speaker: THREE.Vector3, screens: THREE.Mesh[]) {
    this.started = now;
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: RING_COLOR, transparent: true, opacity: 0, toneMapped: false, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(torus, mat);
      mesh.position.copy(speaker);
      this.root.add(mesh);
      this.rings.push({ mesh, mat });
    }
    this.banner = tag('call-banner', `Calling ${esc(name)}`);
    this.banner.position.copy(speaker).add(new THREE.Vector3(0, 0.75, 0));
    this.root.add(this.banner);

    this.flash = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    this.flashDim = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.5), toneMapped: false });
    this.screens = screens.map(mesh => ({ mesh, was: mesh.material }));
    for (const s of this.screens) {
      // The name, centred on each big screen (small ones just flash).
      const box = new THREE.Box3().setFromObject(s.mesh);
      const size = box.getSize(new THREE.Vector3());
      if (Math.max(size.x, size.z) < 1.5) continue;
      const t = tag('call-screen', `<small>CALLING</small><b>${esc(name)}</b>`);
      t.center.set(0.5, 0.5);
      // Screen meshes live in the floor group; their world box is in floor terms plus the floor's height.
      t.userData.at = box.getCenter(new THREE.Vector3());
      this.screenTags.push(t);
    }

    this.beamMat = new THREE.MeshBasicMaterial({ color: '#FFF1C9', transparent: true, opacity: 0, toneMapped: false, depthWrite: false, side: THREE.DoubleSide });
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.spotMat = new THREE.MeshBasicMaterial({ color: RING_COLOR, transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
    this.spotRing = new THREE.Mesh(floorRing, this.spotMat);
    this.spotRing.position.y = 0.015;
    this.root.add(this.beam, this.spotRing);
  }

  /** Screen name tags need the floor's height to sit on their screens. */
  placeScreenTags(floorY: number): void {
    for (const t of this.screenTags) {
      t.position.copy(t.userData.at as THREE.Vector3).sub(new THREE.Vector3(0, floorY, 0));
      this.root.add(t);
    }
  }

  /** Keep the spotlight on the agent while it hears the call. */
  follow(x: number, z: number, y = 0): void {
    this.beam.position.set(x, y, z);
    this.spotRing.position.set(x, y + 0.015, z);
  }

  /** Animate; returns false once the call is over (then call dispose). */
  update(now: number, beatMs: number, animate: boolean): boolean {
    const age = now - this.started;
    if (age > CALL_MS) return false;
    const p = age / CALL_MS;
    // With reduced motion: the banner, the screens in the unit's colour (steady) and a still beam; no rings.
    this.rings.forEach(({ mesh, mat }, i) => {
      const q = animate ? ((p * 4 + i / 3) % 1) : 0.3;
      mat.opacity = animate ? 0.9 * (1 - q) * (p < 0.9 ? 1 : (1 - p) * 10) : 0;
      mesh.scale.setScalar(1 + q * 3);
      mesh.position.y = (mesh.userData.y ??= mesh.position.y) - q * 0.6;
    });
    const on = animate ? Math.floor(age / 220) % 2 === 0 : true;
    for (const s of this.screens) s.mesh.material = on ? this.flash : this.flashDim;
    const spot = age < beatMs + 300;
    this.beamMat.opacity = spot ? 0.3 * Math.min(1, age / 150) : Math.max(0, 0.3 - (age - beatMs - 300) / 1000);
    const q = animate ? (age / 500) % 1 : 0;
    this.spotMat.opacity = spot && animate ? 0.9 * (1 - q) : 0;
    this.spotRing.scale.setScalar(1 + q * 1.5);
    return true;
  }

  dispose(): void {
    for (const s of this.screens) s.mesh.material = s.was;
    this.root.removeFromParent();
    // CSS2D elements leave the page when their object leaves the scene graph on the next render.
    for (const t of [this.banner, ...this.screenTags]) t.element.remove();
    this.flash.dispose(); this.flashDim.dispose(); this.beamMat.dispose(); this.spotMat.dispose();
    for (const r of this.rings) r.mat.dispose();
  }
}
