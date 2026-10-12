// The scene: draws the building with three.js and reports what I do in it as
// intents. It never calls the API; main.ts gives it the layout, the world, the
// cues to act out, the server clock and what HQ's screens show, and passes its
// intents on to the panels. Clicking an agent, a screen or a room is an intent;
// main.ts decides what opens.

import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { roomAt, type Layout } from '../layout/layout.ts';
import { fitStand, screenWallStand, type Box, type Insets } from '../layout/view.ts';
import { AutoQuality, QUALITY, startLevel, type QualityLevel, type QualityPref } from '../layout/quality.ts';
import { buildFloors, cutaway, type FloorView } from './building.ts';
import { ViewControl, type Manual } from './camera.ts';
import { addShaft, makeCar } from './elevator.ts';
import { HqScreens } from './boards.ts';
import { dimmer, MemoryGlow } from './inside.ts';
import { Moment, type MomentKind } from './moments.ts';
import { People } from './people.ts';
import type { Cue, HqData, World } from '../model.ts';
import { THREE } from './kit.ts';

export type ViewInfo = {
  floor: string;
  az: number;
  el: number;
  /** Relative to the fitted zoom. */
  zoom: number;
  manual: boolean;
  moved: boolean;
  /** The part of the floor on screen, in floor x/z. */
  footprint: { x: number; z: number }[];
};

export type Intent =
  | { type: 'view'; view: ViewInfo }
  | { type: 'floor'; floor: string }
  | { type: 'place'; place: string }
  | { type: 'agent'; agent: string }
  | { type: 'screen'; screen: string }
  /** The first-person view of HQ's screens started or ended. */
  | { type: 'screens'; on: boolean }
  | { type: 'counts'; counts: Record<string, number> }
  /** The drawing quality in use, and whether the automatic setting chose it. */
  | { type: 'quality'; level: QualityLevel; auto: boolean };

/** Name tags: all of them, only the focused agent's (Low quality), or none. */
export type TagsMode = 'all' | 'tap' | 'none';

/** How close the camera comes to an agent it focuses on, relative to the fitted floor. */
const FOCUS_ZOOM = 2.2;

export type SceneOptions = { reducedMotion: boolean };

export class Scene {
  private host: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private tags: CSS2DRenderer;
  private scene = new THREE.Scene();
  private view: ViewControl;
  private sun: THREE.DirectionalLight;
  private layout: Layout | null = null;
  private floors: FloorView[] = [];
  private root = new THREE.Group();
  private car: THREE.Group | null = null;
  private current = '';
  private listeners: ((i: Intent) => void)[] = [];
  private viewQueued = false;
  private lastAz = NaN;
  private raf = 0;
  private people: People | null = null;
  private world: World | null = null;
  private reducedMotion = false;
  /** Server time in ms; main.ts sets it to the data client's clock. */
  private clock: () => number = () => Date.now();
  private countsKey = '';
  /** The room I have stepped into, with the sheet that dims the rest of its floor. */
  private inside: { place: string; dim: THREE.Mesh } | null = null;
  private memGlow: MemoryGlow | null = null;
  /** The agent the camera keeps in view, until I pan. */
  private follow: { id: string; chase: boolean; at: THREE.Vector3 | null } | null = null;
  private hq = new HqScreens();
  private hqData: HqData | null = null;
  private down: { x: number; y: number } | null = null;
  /** The first-person view of HQ's screens is on. */
  private screensOn = false;
  private ray = new THREE.Raycaster();
  private moments: Moment[] = [];
  private quality: QualityLevel = 'high';
  private autoQ: AutoQuality | null = null;
  private lastT = -1;
  private frameNo = 0;

  constructor(host: HTMLElement, opts: SceneOptions) {
    this.host = host;
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.setClearColor('#000000', 0);
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.domElement.className = 'scene-canvas';
    host.append(r.domElement);
    this.renderer = r;

    this.tags = new CSS2DRenderer();
    this.tags.domElement.className = 'scene-tags';
    host.append(this.tags.domElement);

    this.view = new ViewControl(r.domElement);
    this.view.reducedMotion = opts.reducedMotion;
    this.reducedMotion = opts.reducedMotion;
    this.view.onChange = () => this.queueView();

    // Soft, bright light: a sky/ground fill, a sun with blurred shadows, and a
    // weak light from the other side so no face goes flat black.
    this.scene.add(new THREE.HemisphereLight('#F2F6FF', '#4B5566', 2.3));
    const sun = new THREE.DirectionalLight('#FFF4E6', 2.3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 4;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    const fill = new THREE.DirectionalLight('#DDE8FF', 0.55);
    fill.position.set(30, 18, 40);
    this.scene.add(fill);
    this.scene.add(this.root);

    this.tags.domElement.addEventListener('click', e => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-place], [data-agent]');
      if (el?.dataset.agent) this.emit({ type: 'agent', agent: el.dataset.agent });
      else if (el?.dataset.place) this.emit({ type: 'place', place: el.dataset.place });
    });
    // A click (not a drag) picks an agent, a screen or a room.
    r.domElement.addEventListener('pointerdown', e => { this.down = { x: e.clientX, y: e.clientY }; });
    r.domElement.addEventListener('pointerup', e => {
      const d = this.down;
      this.down = null;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) this.pick(e.clientX, e.clientY);
    });
    // Panning by hand stops the camera chasing a focused agent.
    this.view.controls.addEventListener('start', () => { if (this.follow) this.follow.chase = false; });

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  on(cb: (i: Intent) => void): void { this.listeners.push(cb); }

  /** Build (or rebuild) the building, showing this floor if it exists, else the top one. */
  setLayout(l: Layout, floor: string | null): void {
    this.layout = l;
    this.root.clear();
    this.floors = buildFloors(l);
    addShaft(l, this.floors);
    for (const f of this.floors) this.root.add(f.group);
    this.car = makeCar(l);
    this.root.add(this.car);
    this.people = new People(l, this.floors, this.root, this.car);
    if (this.world) { this.people.sync(this.world.agents, this.world.carriers, this.clock()); this.setPiles(this.world); }
    // HQ's screens get canvases the data can be drawn on.
    for (const f of this.floors) for (const [id, meshes] of f.screens) {
      if (id === 'mail' || id.startsWith('boards:')) for (const m of meshes) m.material = this.hq.material(id);
    }
    this.inside = null;
    this.memGlow = null;
    if (this.hqData) this.drawHq();
    const keep = l.floors.some(f => f.id === floor) ? floor : l.floors[0]?.id;
    this.current = '';
    this.lastAz = NaN;
    if (keep) this.showFloor(keep, false);
    this.autoQ?.reset(performance.now());
  }

  showFloor(id: string, animate = true): void {
    const l = this.layout;
    const f = l?.floors.find(x => x.id === id);
    if (!l || !f || id === this.current) return;
    this.clearInside();
    this.leaveScreens(false);
    this.current = id;
    for (const v of this.floors) {
      const on = v.id === id;
      v.group.visible = on;
      for (const t of v.labels) t.visible = on;
    }
    const box: Box = { min: [l.elevator.x, f.y - 0.5, f.z0], max: [f.w, f.y + l.wallHeight, f.z0 + f.d] };
    const cz = f.z0 + f.d / 2, half = Math.max(f.w, f.d) / 2 + 6;
    this.sun.target.position.set(f.w / 2, f.y, cz);
    this.sun.position.set(f.w / 2 - 14, f.y + 26, cz - 6);
    Object.assign(this.sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 90 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.view.frame(box, f.view, animate);
    this.lastAz = NaN;
    this.emit({ type: 'floor', floor: id });
  }

  floor(): string { return this.current; }

  /** The latest world from the data client: where every agent and carrier is. */
  setWorld(w: World): void {
    this.world = w;
    this.people?.sync(w.agents, w.carriers, this.clock());
    this.setPiles(w);
  }

  /** Each tray's two piles of paper grow with the mail in them (incoming at the front, outgoing on top). */
  private setPiles(w: World): void {
    for (const t of w.trays) for (const f of this.floors) {
      const p = f.trays.get(t.id);
      if (!p) continue;
      for (const [pile, n] of [[p.incoming, t.incoming], [p.outgoing, t.outgoing]] as const) {
        pile.visible = n > 0;
        pile.scale.y = n > 0 ? 0.02 + Math.min(n, 40) * 0.005 : 0.001;
      }
    }
  }

  /** Something to act out now: a call over the announcement, a job finishing or failing. */
  cue(c: Cue): void { this.people?.cue(c); }
  /** The core delivered mail to a tray with this carrier. */
  delivered(carrier: string, tray: string): void { this.people?.delivered(carrier, tray); }

  setClock(now: () => number): void { this.clock = now; }

  /** Home view; when inside a room, step back out to the whole floor first. */
  home(): void {
    if (this.screensOn) this.leaveScreens(true);
    else if (this.inside) this.stepInto(null);
    else this.view.home(true);
  }

  /** Whether HQ has a screen wall to look at, and on which floor. */
  screensFloor(): string | null {
    const l = this.layout;
    return l && screenWallStand(l) ? l.rooms.find(r => r.kind === 'hq')?.floor ?? null : null;
  }

  /**
   * Look at all of HQ's screens in first person, from above and behind my
   * console; false steps back out. Clicking a screen still opens it.
   */
  screensView(on: boolean, animate = true): void {
    if (!on) { this.leaveScreens(true); return; }
    const l = this.layout, s = l ? screenWallStand(l) : null;
    const floor = this.screensFloor();
    if (!l || !s || !floor) return;
    if (floor !== this.current) this.showFloor(floor, false);
    this.clearInside();
    if (this.follow) this.follow.chase = false;
    const was = this.screensOn;
    this.screensOn = true;
    const view = this.floors.find(v => v.id === floor);
    for (const t of view?.labels ?? []) t.visible = false;
    // Fit the wall into the part of the screen the panels leave free, and centre it there.
    const ins = this.view.insets;
    const w = Math.max(1, this.host.clientWidth - ins.left - ins.right), h = Math.max(1, this.host.clientHeight - ins.top - ins.bottom);
    const shift = { x: (ins.right - ins.left) / 2, y: (ins.bottom - ins.top) / 2 };
    const fit = fitStand(s, w / h);
    this.view.standAt(new THREE.Vector3(...fit.eye), new THREE.Vector3(...s.target), fit.fov, shift, animate);
    if (this.people) this.people.clearAround = { floor, x: s.eye[0], z: s.eye[2], r: 2.2 };
    if (!was) this.emit({ type: 'screens', on: true });
  }

  private leaveScreens(animate: boolean): void {
    if (!this.screensOn) return;
    this.screensOn = false;
    if (this.people) this.people.clearAround = null;
    const view = this.floors.find(v => v.id === this.current);
    for (const t of view?.labels ?? []) t.visible = true;
    this.view.leaveStand(animate);
    this.emit({ type: 'screens', on: false });
  }

  /** Step into a room (dive in, dim the rest of the floor), or back out with null. */
  stepInto(place: string | null): void {
    const l = this.layout;
    if (!l) return;
    this.leaveScreens(false);
    const was = this.inside;
    this.clearInside();
    if (!place) {
      if (was) this.frameFloor(true);
      return;
    }
    const r = l.rooms.find(x => x.place === place);
    if (!r) return;
    if (r.floor !== this.current) this.showFloor(r.floor, false);
    const f = l.floors.find(x => x.id === r.floor)!;
    const view = this.floors.find(v => v.id === r.floor)!;
    const dim = dimmer(l, f, r);
    view.group.add(dim);
    this.inside = { place, dim };
    if (r.kind === 'archive') {
      this.memGlow = new MemoryGlow(r);
      view.group.add(this.memGlow.root);
    }
    const R = r.rect;
    this.view.frame({ min: [R.x, f.y, R.z], max: [R.x + R.w, f.y + l.wallHeight, R.z + R.d] }, f.view, true);
  }

  /** The room I am inside, if any. */
  insidePlace(): string | null { return this.inside?.place ?? null; }

  /** Colours for the supply room's memory cases: those of the units whose entries are listed. */
  setMemoryColors(colors: string[]): void { this.memGlow?.setColors(colors); }

  /** Keep the camera on an agent (it glides there, and follows until I pan), or stop with null. */
  focusAgent(id: string | null): void {
    this.follow = id ? { id, chase: true, at: null } : null;
    this.people?.setFocus(id);
  }

  /** Drawing quality: a level, or automatic (starts by device, steps down when frames are slow). */
  setQuality(pref: QualityPref): void {
    const start = startLevel({ coarse: matchMedia('(pointer: coarse)').matches, shortSide: Math.min(screen.width, screen.height) });
    this.autoQ = pref === 'auto' ? new AutoQuality(start) : null;
    this.applyQuality(pref === 'auto' ? start : pref);
  }

  private applyQuality(level: QualityLevel): void {
    const q = QUALITY[level];
    this.quality = level;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    const sun = this.sun;
    sun.castShadow = q.shadowMap > 0;
    if (q.shadowMap && sun.shadow.mapSize.x !== q.shadowMap) {
      sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    this.resize();
    this.autoQ?.reset(performance.now());
    this.emit({ type: 'quality', level, auto: !!this.autoQ });
  }

  /** Where an agent's head is on screen, in CSS pixels of the stage, or null when it is not on the floor shown. */
  screenOf(id: string): { x: number; y: number } | null {
    const p = this.people?.positionOf(id);
    if (!p || this.people?.floorOf(id) !== this.current) return null;
    const s = p.add(new THREE.Vector3(0, 1.5, 0)).project(this.view.camera);
    if (s.z > 1 || Math.abs(s.x) > 1.2 || Math.abs(s.y) > 1.2) return null;
    return { x: (s.x * 0.5 + 0.5) * this.host.clientWidth, y: (-s.y * 0.5 + 0.5) * this.host.clientHeight };
  }

  /**
   * A streak, badge or level moment in a unit's room (null: the overall level,
   * shown in HQ). Returns the floor it plays on, or null when there is no room.
   */
  moment(unit: string | null, kind: MomentKind, text: string): string | null {
    const l = this.layout;
    if (!l) return null;
    const r = (unit ? l.rooms.find(x => x.unit === unit && x.kind === 'unit_home') ?? l.rooms.find(x => x.unit === unit) : null) ?? l.rooms.find(x => x.kind === 'hq');
    const view = r ? this.floors.find(v => v.id === r.floor) : null;
    if (!r || !view) return null;
    const m = new Moment(l, r, kind, text, this.clock());
    view.group.add(m.root);
    this.moments.push(m);
    return r.floor;
  }

  /** What HQ's screens show: my tray, the departments' boards, today's brief. */
  setHq(data: HqData): void {
    this.hqData = data;
    this.drawHq();
  }

  adjust(m: Partial<Manual>): void { this.view.adjust(m); }

  /** Centre the view on a floor point, e.g. from a minimap click. */
  panTo(x: number, z: number): void {
    const f = this.layout?.floors.find(v => v.id === this.current);
    if (f) this.view.lookAt(new THREE.Vector3(x, f.y, z), null, true);
  }

  /** Room the panels leave free, in CSS pixels. */
  setInsets(i: Insets): void {
    const old = this.view.insets;
    if (old.top === i.top && old.right === i.right && old.bottom === i.bottom && old.left === i.left) return;
    this.view.insets = i;
    this.resize();
  }

  setTags(mode: TagsMode): void {
    this.tags.domElement.classList.toggle('tags-off', mode === 'none');
    this.tags.domElement.classList.toggle('tags-tap', mode === 'tap');
  }

  setReducedMotion(on: boolean): void { this.view.reducedMotion = on; this.reducedMotion = on; }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.host.replaceChildren();
  }

  private drawHq(): void {
    const l = this.layout;
    if (!l || !this.hqData) return;
    const ids = new Set<string>();
    for (const f of this.floors) for (const id of f.screens.keys()) if (id.startsWith('boards:')) ids.add(id);
    const boardIds = [...ids].sort((a, b) => Number(a.split(/[:/]/)[1]) - Number(b.split(/[:/]/)[1]));
    this.hq.draw(this.hqData, l.departments, boardIds);
  }

  private frameFloor(animate: boolean): void {
    const l = this.layout, f = l?.floors.find(x => x.id === this.current);
    if (!l || !f) return;
    this.view.frame({ min: [l.elevator.x, f.y - 0.5, f.z0], max: [f.w, f.y + l.wallHeight, f.z0 + f.d] }, f.view, animate);
  }

  private clearInside(): void {
    if (this.inside) {
      this.inside.dim.removeFromParent();
      this.inside.dim.geometry.dispose();
      (this.inside.dim.material as THREE.Material).dispose();
      this.inside = null;
    }
    this.memGlow?.dispose();
    this.memGlow = null;
  }

  /** What is under a click: an agent, else a screen, else the room on the floor shown. */
  private pick(cx: number, cy: number): void {
    const l = this.layout, f = l?.floors.find(x => x.id === this.current);
    const view = this.floors.find(v => v.id === this.current);
    if (!l || !f || !view) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1), this.view.camera);
    const agent = this.people?.pickAgent(this.ray, this.current) ?? null;
    let screen: { id: string; dist: number } | null = null;
    for (const [id, meshes] of view.screens) {
      const hit = this.ray.intersectObjects(meshes, false)[0];
      if (hit && (!screen || hit.distance < screen.dist)) screen = { id, dist: hit.distance };
    }
    if (agent && (!screen || agent.dist <= screen.dist)) { this.emit({ type: 'agent', agent: agent.id }); return; }
    // My console opens my mail.
    const consoles = view.group.children.filter(o => o.userData.prop === 'console');
    const cons = consoles.length ? this.ray.intersectObjects(consoles, true)[0] : undefined;
    if (cons && (!screen || cons.distance < screen.dist)) { this.emit({ type: 'screen', screen: 'mail' }); return; }
    if (screen) {
      // The supply room's terminal opens memory; HQ's screens open what they show.
      if (screen.id === 'memory') this.emit({ type: 'place', place: l.rooms.find(r => r.kind === 'archive')?.place ?? 'archive' });
      else if (screen.id === 'mail' || screen.id.startsWith('boards:')) this.emit({ type: 'screen', screen: screen.id });
      else this.emitRoomAt(f, this.ray);
      return;
    }
    this.emitRoomAt(f, this.ray);
  }

  private emitRoomAt(f: { id: string; y: number }, ray: THREE.Raycaster): void {
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -f.y), new THREE.Vector3());
    const r = hit && this.layout ? roomAt(this.layout, f.id, hit.x, hit.z) : null;
    if (r) this.emit({ type: 'place', place: r.place });
  }

  /** Keep a followed agent in view: change floor with it, and glide when it has moved on. */
  private chase(): void {
    const fo = this.follow, p = fo && this.people?.positionOf(fo.id);
    if (!fo || !fo.chase || !p || this.view.gliding || this.screensOn) return;
    const floor = this.people!.floorOf(fo.id);
    if (floor && floor !== this.current) { this.showFloor(floor, true); fo.at = null; return; }
    // With reduced motion the camera would jump every few metres; it stays put until the floor changes.
    if (this.reducedMotion && fo.at) return;
    if (fo.at && fo.at.distanceTo(p) < 2.5) return;
    fo.at = p.clone();
    this.view.lookAt(p, FOCUS_ZOOM, true);
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h);
    this.tags.setSize(w, h);
    this.view.resize(w, h);
    // The first-person view refits to the new shape (or the panels that moved) at once.
    if (this.screensOn) this.screensView(true, false);
  }

  private frame(t: number): void {
    if (this.autoQ && this.lastT >= 0) {
      const next = this.autoQ.frame(t, t - this.lastT);
      if (next) this.applyQuality(next);
    }
    this.lastT = t;
    this.frameNo++;
    this.view.update(t);
    const f = this.floors.find(v => v.id === this.current);
    if (f && this.view.az !== this.lastAz) {
      this.lastAz = this.view.az;
      cutaway(f, this.view.az);
    }
    // Small ambient motion (blinking lights, the hologram); none when motion is reduced.
    if (f && !this.reducedMotion && this.frameNo % QUALITY[this.quality].idleEvery === 0) for (const a of f.animators) a(t / 1000);
    if (this.inside) {
      const m = this.inside.dim.material as THREE.MeshBasicMaterial;
      if (m.opacity < 0.55) m.opacity = this.reducedMotion ? 0.55 : Math.min(0.55, m.opacity + 0.04);
    }
    this.memGlow?.update(t / 1000, !this.reducedMotion);
    this.moments = this.moments.filter(m => { const live = m.update(this.clock(), !this.reducedMotion); if (!live) m.dispose(); return live; });
    if (this.people) {
      this.people.update(this.clock(), t / 1000, !this.reducedMotion, this.current);
      this.chase();
      const key = JSON.stringify(this.people.counts);
      if (key !== this.countsKey) { this.countsKey = key; this.emit({ type: 'counts', counts: this.people.counts }); }
    }
    this.renderer.render(this.scene, this.view.camera);
    this.tags.render(this.scene, this.view.camera);
  }

  private queueView(): void {
    if (this.viewQueued) return;
    this.viewQueued = true;
    requestAnimationFrame(() => {
      this.viewQueued = false;
      const f = this.layout?.floors.find(v => v.id === this.current);
      if (!f) return;
      this.emit({
        type: 'view',
        view: {
          floor: this.current, az: this.view.az, el: this.view.el, zoom: this.view.zoomFactor(),
          manual: !!this.view.manual, moved: this.view.moved, footprint: this.view.footprint(f.y),
        },
      });
    });
  }

  private emit(i: Intent): void { for (const cb of this.listeners) cb(i); }
}
