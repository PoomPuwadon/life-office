// The observer camera: a narrow-angle perspective view from above, with pan
// and zoom (mouse, wheel, touch). It fits the shown floor to the screen shape
// by itself until I adjust it by hand; my choice stays until home view.

import { MapControls } from 'three/addons/controls/MapControls.js';
import { axes, bestFit, DEG, fit, FOV, type Box, type Insets, type Pose } from '../layout/view.ts';
import { THREE } from './kit.ts';

const GLIDE_MS = 650;

/** Angles in radians; zoom is relative to the fitted view (2 = twice as close). */
export type Manual = { az: number; el: number; zoom: number };

type Live = { az: number; el: number; dist: number; target: THREE.Vector3 };

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const v3 = (p: [number, number, number]) => new THREE.Vector3(p[0], p[1], p[2]);

export class ViewControl {
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: MapControls;
  az = Math.PI / 4;
  el = 0.6;
  manual: Manual | null = null;
  /** I have panned or zoomed since the last home view. */
  moved = false;
  insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  reducedMotion = false;
  onChange: () => void = () => {};

  private box: Box | null = null;
  private prefer = { az: Math.PI / 4, el: (35 * Math.PI) / 180 };
  private fitDist = 30;
  private w = 1;
  private h = 1;
  private glide: { from: Live; to: Live; t0: number } | null = null;
  /** First person (HQ's screens): pan and zoom are off, and the field of view is the stand's. */
  private fp = false;
  private fov = { from: FOV / DEG, to: FOV / DEG };
  private quiet = false;

  constructor(dom: HTMLElement) {
    this.camera = new THREE.PerspectiveCamera(FOV / (Math.PI / 180), 1, 0.5, 600);
    const c = new MapControls(this.camera, dom);
    c.enableRotate = false;
    c.enableDamping = false;
    c.screenSpacePanning = false;
    c.zoomToCursor = true;
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    c.addEventListener('start', () => { this.glide = null; });
    c.addEventListener('change', () => {
      if (this.quiet) return;
      this.moved = true;
      this.clamp();
      this.onChange();
    });
    this.controls = c;
  }

  resize(w: number, h: number): void {
    this.w = w; this.h = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.fp) { this.onChange(); return; }
    if (this.box && !this.moved) this.refit(false);
    else this.onChange();
  }

  /** Show this box (a floor), leaning towards its preferred angle. Keeps a manual angle and zoom if I set one. */
  frame(box: Box, prefer: { az: number; el: number }, animate: boolean): void {
    this.box = box;
    this.prefer = prefer;
    this.moved = false;
    this.refit(animate);
  }

  home(animate = true): void {
    this.manual = null;
    this.moved = false;
    this.refit(animate);
  }

  adjust(m: Partial<Manual>): void {
    const cur = this.manual ?? { az: this.az, el: this.el, zoom: this.zoomFactor() };
    this.manual = { ...cur, ...m };
    this.moved = false;
    this.refit(false);
  }

  /** Glide so this world point is in the middle of the free area. */
  lookAt(p: THREE.Vector3, zoomFactor: number | null, animate: boolean): void {
    const dist = zoomFactor == null ? this.dist() : this.fitDist / zoomFactor;
    this.moved = true;
    this.go({ az: this.az, el: this.el, dist, target: this.centreOn(p, dist) }, animate);
  }

  get firstPerson(): boolean { return this.fp; }

  /**
   * Stand at `eye` and look at `target` with this vertical field of view
   * (degrees). `shift` moves the picture (CSS px) so its middle is the middle
   * of the part of the screen the panels leave free.
   */
  standAt(eye: THREE.Vector3, target: THREE.Vector3, fovDeg: number, shift: { x: number; y: number }, animate: boolean): void {
    this.fp = true;
    this.controls.enabled = false;
    const d = eye.clone().sub(target);
    const dist = d.length();
    d.normalize();
    this.camera.setViewOffset(this.w, this.h, shift.x, shift.y, this.w, this.h);
    this.fov = { from: this.camera.fov, to: fovDeg };
    this.go({ az: Math.atan2(d.x, d.z), el: Math.asin(d.y), dist, target: target.clone() }, animate);
  }

  /** Back from first person to the fitted view. */
  leaveStand(animate: boolean): void {
    if (!this.fp) return;
    this.fp = false;
    this.controls.enabled = true;
    this.camera.clearViewOffset();
    this.fov = { from: this.camera.fov, to: FOV / DEG };
    this.moved = false;
    this.refit(animate);
  }

  /** A glide (home view, a floor change, a focus) is under way. */
  get gliding(): boolean { return !!this.glide; }

  /** How much closer than the fitted view the camera is. */
  zoomFactor(): number { return this.fitDist / this.dist(); }

  /** The part of the floor plane at height y that is on screen, as x/z points. */
  footprint(y: number): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    const cam = this.camera.position;
    for (const [nx, ny] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const dir = new THREE.Vector3(nx, ny, 0.5).unproject(this.camera).sub(cam).normalize();
      // A ray that never comes down to the floor is cut off far away.
      const t = dir.y < -1e-3 ? (y - cam.y) / dir.y : 400;
      out.push({ x: cam.x + dir.x * t, z: cam.z + dir.z * t });
    }
    return out;
  }

  update(now: number): boolean {
    if (!this.glide) return false;
    const { from, to, t0 } = this.glide;
    const k = Math.min(1, (now - t0) / GLIDE_MS);
    const e = ease(k);
    if (this.fov.from !== this.fov.to) {
      this.camera.fov = this.fov.from + (this.fov.to - this.fov.from) * e;
      this.camera.updateProjectionMatrix();
      if (k >= 1) this.fov.from = this.fov.to;
    }
    this.apply({
      az: from.az + (to.az - from.az) * e,
      el: from.el + (to.el - from.el) * e,
      dist: from.dist * Math.pow(to.dist / from.dist, e),
      target: from.target.clone().lerp(to.target, e),
    });
    if (k >= 1) this.glide = null;
    return true;
  }

  private dist(): number { return this.camera.position.distanceTo(this.controls.target); }

  private refit(animate: boolean): void {
    if (!this.box) return;
    const f: Pose = this.manual
      ? fit(this.box, this.manual.az, this.manual.el, this.w, this.h, this.insets)
      : bestFit(this.box, this.w, this.h, this.insets, undefined, this.prefer);
    this.fitDist = f.dist;
    this.controls.minDistance = f.dist / 6;
    this.controls.maxDistance = f.dist * 2;
    this.go({ az: f.az, el: f.el, dist: f.dist / (this.manual?.zoom ?? 1), target: v3(f.target) }, animate);
  }

  private go(to: Live, animate: boolean): void {
    if (animate && !this.reducedMotion) {
      this.glide = { from: { az: this.az, el: this.el, dist: this.dist(), target: this.controls.target.clone() }, to, t0: performance.now() };
    } else {
      this.glide = null;
      if (this.camera.fov !== this.fov.to) { this.camera.fov = this.fov.to; this.fov.from = this.fov.to; this.camera.updateProjectionMatrix(); }
      this.apply(to);
    }
  }

  /** The target that puts point p in the middle of the free area at this distance. */
  private centreOn(p: THREE.Vector3, dist: number): THREE.Vector3 {
    const wpp = (2 * dist * Math.tan(FOV / 2)) / this.h;
    const { right, up } = axes(this.az, this.el);
    const dx = (this.insets.left - this.insets.right) / 2, dy = (this.insets.top - this.insets.bottom) / 2;
    return p.clone().addScaledVector(v3(right), -dx * wpp).addScaledVector(v3(up), dy * wpp);
  }

  private apply(p: Live): void {
    this.quiet = true;
    this.az = p.az; this.el = p.el;
    this.camera.position.copy(p.target).addScaledVector(v3(axes(p.az, p.el).back), p.dist);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(p.target);
    this.controls.target.copy(p.target);
    this.controls.update();
    this.quiet = false;
    this.onChange();
  }

  /** Keep the view over the floor when panning. */
  private clamp(): void {
    if (!this.box) return;
    const t = this.controls.target;
    const m = 4;
    const x = Math.min(Math.max(t.x, this.box.min[0] - m), this.box.max[0] + m);
    const z = Math.min(Math.max(t.z, this.box.min[2] - m), this.box.max[2] + m);
    if (x === t.x && z === t.z) return;
    const dx = x - t.x, dz = z - t.z;
    t.x = x; t.z = z;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
  }
}
