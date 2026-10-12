// Moves the agents, carriers and helper bots (step c). Everything visible has
// a reason in the world or in a cue (spec §16):
//
// - A trip in the world becomes a journey along a route timed to the trip's
//   start and arrival, via the lift if it changes floor. A journey that has to
//   wait for the lift arrives late (accepted, plan §18).
// - A finished, failed or called cue just before a trip gives the first ~1 s
//   of it to a beat: a cheer, a slump, or a hop under the announcement.
// - Settled agents work at their desk in their room's way while they have a
//   job, and rest at a prop in their rest place (a treadmill, the nap pod).
// - Idle carriers roam, one per floor where they can (HQ first); a floor with
//   no carrier gets a helper bot instead (your choice, 12 Oct).
//
// It never calls the API: main.ts hands over the world and the cues.

import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Journey, type Where } from '../layout/journey.ts';
import type { Layout, RoomL, Spot } from '../layout/layout.ts';
import { LIFT, LiftSim } from '../layout/lift.ts';
import { hashOf, pickSlot, restSlots, type RestSlot } from '../layout/rest.ts';
import { Navigator, type Pos } from '../layout/walk.ts';
import type { Agent, Carrier, Cue, Trip } from '../model.ts';
import { MY_TRAY } from '../model.ts';
import { Call } from './announce.ts';
import type { FloorView } from './building.ts';
import { makeAgent, SEATED, STANDING_WORK, type AgentFigure, type Figure, type Pose } from './characters.ts';
import { box, group, rng, THREE } from './kit.ts';
import { Beacon, type Status } from './markers.ts';
import { makeCarrier, makeHelper, type Robot } from './robots.ts';

/** How long a beat at the start of a trip lasts, ms. */
const BEAT_MS = 1100;
/** A cue counts for a trip that starts this close to it, ms. */
const CUE_WINDOW = 4000;
/** How long a late agent works at its desk before leaving, when the core has already finished the job, ms. */
const CATCH_UP_MS = 1500;
/** A trip learned later than this after its start begins from when it is learned, ms. */
const LAG_MS = 300;
/** Walking pace when a figure walks to where the world says it is (no timed trip), m/s. */
const SETTLE_SPEED = 1.6;
/** How far towards the front of a seat a sitting agent sits, m. */
const SEAT_FORWARD = 0.14;
/** Poses on a chair, stool or sofa (not a bike, a rower or a bench). */
const SIT_FORWARD = new Set<Pose>(['type', 'monitor', 'stamp', 'read', 'plan', 'desk_idle', 'sit', 'sip_sit']);
/** Height of a desk chair's seat. */
const DESK_SEAT = 0.52;
/** Roaming speed, m/s. */
const ROAM_SPEED = 0.9;

type Base = {
  id: string;
  root: THREE.Group;
  tag: CSS2DObject | null;
  floor: string;
  x: number; z: number; rot: number; y: number;
  journey: Journey | null;
  tripId: string | null;
  /**
   * A trip that came while the figure was still finishing its last one (late
   * after a lift wait). It starts when the figure is free, at `pendingAt`,
   * lasting as long as the core's trip, so nobody ever jumps ahead.
   */
  pending: Trip | null;
  pendingAt: number;
  /** When the trip in force started (ms); an older trip in a stale world is ignored. */
  tripStart: number;
  where: Where | null;
};
type AgentM = Base & {
  kind: 'agent'; fig: AgentFigure; beacon: Beacon; data: Agent;
  slot: RestSlot | null; beatPose: Pose | null;
  /** A short pose shown in place (a tick at the desk when another job follows). */
  flash: { pose: Pose; until: number } | null;
  /** Reached the desk after the core had already finished its job: work briefly before leaving. */
  catchUntil: number;
  /** When the figure last sat down at its desk (ms). */
  atDeskSince: number;
};
type BotM = Base & {
  kind: 'carrier' | 'helper'; fig: Figure; data: Carrier | null;
  /** The floor it roams while idle, or null while busy. */
  roam: string | null;
  pauseUntil: number;
  rand: () => number;
  /** For helpers: 1 shown, falling to 0 while it leaves. */
  life: number; leaving: boolean;
  /** Letters the core says it carries, and the tray they go to (to tell a pickup from a delivery). */
  lastLoad: number; lastTo: string | null;
  /** Letters shown aboard (the door's count): changes only when they are seen going in or out. */
  shown: number;
  /** Letters to move between a tray and the locker once the robot is there, in order. */
  fx: { kind: 'load' | 'unload'; n: number; tray: string }[];
  fxRun: { kind: 'load' | 'unload'; n: number; tray: string; t0: number; letters: THREE.Object3D[] } | null;
};

/** How long letters take to go between a tray and a robot's locker, ms. */
const LETTER_MS = 1400;
/** How much faster than its trip's pace a late robot may drive to catch up. */
const CATCH_UP_SPEED = 1.6;
/** The longest a call waits for a robot to deliver the mail it is about. */
const HOLD_MAX_MS = 20_000;

function nameTag(text: string, color: string, kind: 'agent' | 'carrier' | 'helper', id: string): CSS2DObject {
  const el = document.createElement('div');
  el.className = `tag ${kind}-tag`;
  el.dataset[kind] = id;
  const dot = document.createElement('i');
  dot.style.background = color;
  const name = document.createElement('span');
  name.textContent = text;
  el.append(dot, name);
  const t = new CSS2DObject(el);
  t.center.set(0.5, 1);
  return t;
}

export class People {
  private focused: string | null = null;

  /** Mark the focused agent's tag, so it still shows when other tags are hidden. */
  setFocus(id: string | null): void {
    if (this.focused) this.agents.get(this.focused)?.tag?.element.classList.remove('tag-focus');
    this.focused = id;
    if (id) this.agents.get(id)?.tag?.element.classList.add('tag-focus');
  }

  private layout: Layout;
  private floors: FloorView[];
  private world: THREE.Group;
  private car: THREE.Group;
  private nav: Navigator;
  private lift: LiftSim;
  private agents = new Map<string, AgentM>();
  private bots = new Map<string, BotM>();
  private helpers = new Map<string, BotM>();
  private slots = new Map<string, RestSlot[]>();
  private taken = new Map<string, string>();
  private cues = new Map<string, Cue>();
  private calls: { call: Call; agent: string; floor: string }[] = [];
  /**
   * Calls waiting for a robot to put mail in the agent's tray on screen (the
   * core delivered it already; the robot is still on its way). The walk home
   * waits too, then starts from the moment the mail is in.
   */
  private held = new Map<string, { cue: Cue; tray: string; since: number }>();
  /** Deliveries the core has made, by tray: the carrier that made them, until it is seen at the tray. */
  private delivering = new Map<string, { carrier: string; at: number }>();

  /** The core delivered mail to this tray (the robot on screen may still be on its way). */
  delivered(carrier: string, tray: string): void { this.delivering.set(tray, { carrier, at: this.now }); }
  private freeCache = new Map<string, Pos[]>();
  private dark = new THREE.MeshBasicMaterial({ color: '#1E242D', toneMapped: false });
  private litRooms = '';
  private now = 0;
  /** False while motion is reduced. */
  private animate = true;
  /** While looking from a stand (HQ's screens), nobody is drawn this close to the eye. */
  clearAround: { floor: string; x: number; z: number; r: number } | null = null;
  /** Agents per floor, for the floor rail. */
  counts: Record<string, number> = {};

  constructor(layout: Layout, floors: FloorView[], world: THREE.Group, car: THREE.Group) {
    this.layout = layout;
    this.floors = floors;
    this.world = world;
    this.car = car;
    this.nav = new Navigator(layout);
    this.lift = new LiftSim(LIFT, 0, 0);
  }

  /* ---------- the world ---------- */

  sync(agents: Agent[], carriers: Carrier[], now: number): void {
    this.now = now;
    const seen = new Set<string>();
    for (const a of [...agents].sort((x, y) => x.id.localeCompare(y.id))) {
      seen.add(a.id);
      let m = this.agents.get(a.id);
      const fresh = !m;
      if (!m) m = this.addAgent(a);
      m.data = a;
      if ('trip' in a.location) {
        if (a.location.trip.id !== m.tripId && !this.stale(m, a.location.trip)) this.startAgentTrip(m, a.location.trip, fresh);
      } else if (fresh || (!m.journey && !m.pending)) this.settleAgent(m, !fresh);
    }
    for (const [id, m] of this.agents) if (!seen.has(id)) { this.release(m); m.journey?.cancel(); m.root.removeFromParent(); this.agents.delete(id); }

    const seenC = new Set<string>();
    for (const c of [...carriers].sort((x, y) => x.id.localeCompare(y.id))) {
      seenC.add(c.id);
      let m = this.bots.get(c.id);
      const fresh = !m;
      if (!m) m = this.addBot(c.id, 'carrier');
      m.data = c;
      this.noteLoad(m, c, fresh);
      if ('trip' in c.location) {
        if (c.location.trip.id !== m.tripId && !this.stale(m, c.location.trip)) this.startBotTrip(m, c, c.location.trip, fresh);
      } else if (fresh || (!m.journey && !m.pending && !m.fx.length && !m.fxRun)) this.settleBot(m, c.location.place, !fresh);
    }
    for (const [id, m] of this.bots) if (!seenC.has(id)) { m.journey?.cancel(); m.root.removeFromParent(); this.bots.delete(id); }
    this.assignRoams();
  }

  /** A moment to act out. */
  cue(c: Cue): void {
    const m = this.agents.get(c.agent);
    if (c.kind === 'moved') {
      // A trip straight from the event, without waiting for the next world refresh.
      if (!m || !c.trip || this.stale(m, c.trip) || c.trip.id === m.tripId) return;
      m.data = { ...m.data, state: c.state ?? m.data.state, job: c.state === 'resting' ? null : m.data.job, location: { trip: c.trip } };
      this.startAgentTrip(m, c.trip, false);
      return;
    }
    this.cues.set(c.agent, c);
    if (!m) return;
    if (c.kind === 'called' && c.place) {
      const tray = this.trayOf(m);
      if (tray && this.mailOnTheWay(tray)) { this.held.set(m.id, { cue: c, tray, since: this.now }); return; }
      this.announce(m, c);
    }
    // A tick or a slump at the desk; if a trip follows, its beat takes over.
    if ((c.kind === 'finished' || c.kind === 'failed') && !m.journey) {
      m.flash = { pose: c.kind === 'finished' ? 'cheer' : 'slump', until: Math.max(this.now, c.at) + BEAT_MS };
    }
  }

  /** The nearest agent on a floor that a ray hits (riders in the lift cannot be picked). */
  pickAgent(ray: THREE.Raycaster, floor: string): { id: string; dist: number } | null {
    let best: { id: string; dist: number } | null = null;
    for (const m of this.agents.values()) {
      if (m.floor !== floor || m.where?.phase === 'ride' || !m.root.parent) continue;
      const hit = ray.intersectObject(m.root, true)[0];
      if (hit && (!best || hit.distance < best.dist)) best = { id: m.id, dist: hit.distance };
    }
    return best;
  }

  /** Where an agent is now, in world space (null if it is not shown). */
  positionOf(id: string): THREE.Vector3 | null {
    const m = this.agents.get(id);
    return m && m.root.parent ? m.root.getWorldPosition(new THREE.Vector3()) : null;
  }

  /** The floor an agent is on (the one it is riding to while in the lift). */
  floorOf(id: string): string | null {
    const m = this.agents.get(id);
    return m ? (m.where?.ride?.to ?? m.floor) || null : null;
  }

  /* ---------- each frame ---------- */

  update(now: number, t: number, animate: boolean, shown: string): void {
    this.now = now;
    this.animate = animate;
    this.lift.step(now);
    const fl = this.layout.floors;
    const idx = this.lift.carAt(now);
    const carY = fl.length ? fl[0].y - idx * this.layout.floorHeight : 0;
    this.car.position.y = carY;
    const shownY = fl.find(f => f.id === shown)?.y ?? 0;
    const carVisible = Math.abs(carY - shownY) < this.layout.floorHeight * 0.95;
    this.car.visible = carVisible;

    const counts: Record<string, number> = {};
    const working = new Set<string>();
    this.releaseCalls(now);
    for (const m of this.agents.values()) {
      if (m.pending && !m.journey && now >= m.pendingAt) this.startAgentTrip(m, m.pending, false, now);
      this.step(m, now);
      if (m.where?.phase !== 'ride') counts[m.floor] = (counts[m.floor] ?? 0) + 1;
      const pose = this.agentPose(m, now);
      if (!m.journey && m.data.state === 'working' && m.data.job && placeOf(m.data) === m.data.home) working.add(m.data.home);
      this.placeFigure(m, carVisible, carY, SEATED.has(pose) || !!m.slot && !m.journey, pose);
      // Reduced motion keeps walks (they show real state) but stills everything else.
      if (animate || pose === 'walk' || pose === 'run') m.fig.act(pose, t, { speed: m.where?.speed ?? 0 });
      else m.fig.act(pose, 0, {});
      m.beacon.set(statusOf(m.data));
      m.beacon.root.position.y = -m.y;
      m.beacon.update(t, animate);
    }
    this.counts = counts;
    for (const m of [...this.bots.values(), ...this.helpers.values()]) {
      if (m.kind === 'carrier') {
        this.letters(m, now);
        this.seenAtTrays(m); // before it sets off again this frame
        if (m.pending && !m.journey && !m.fxRun && !m.fx.length && m.data && now >= m.pendingAt) this.startBotTrip(m, m.data, m.pending, false, now);
      }
      this.step(m, now);
      this.roamStep(m, now);
      this.placeFigure(m, carVisible, carY, false);
      if (m.kind === 'helper') {
        m.life = Math.max(0, Math.min(1, m.life + (m.leaving ? -0.04 : 0.04)));
        m.root.scale.setScalar(Math.max(0.001, m.life));
        if (m.leaving && m.life === 0) { m.root.removeFromParent(); this.helpers.delete(m.id); continue; }
      }
      if (animate) m.fig.update(t);
    }
    this.lightMonitors(working);
    this.calls = this.calls.filter(c => {
      const m = this.agents.get(c.agent);
      if (m && m.floor === c.floor && m.where?.phase !== 'ride') c.call.follow(m.x, m.z);
      const live = c.call.update(now, BEAT_MS, animate);
      if (!live) c.call.dispose();
      return live;
    });
    this.lift.prune(now);
  }

  /* ---------- agents ---------- */

  private addAgent(a: Agent): AgentM {
    const look = this.layout.looks[a.unit] ?? { look: {}, color: '#8A94A6' };
    const fig = makeAgent(look.look, look.color, hashOf(a.id));
    const tag = nameTag(a.name, look.color, 'agent', a.id);
    tag.position.y = 1.45;
    fig.root.add(tag);
    const beacon = new Beacon();
    fig.root.add(beacon.root);
    const m: AgentM = {
      id: a.id, kind: 'agent', root: fig.root, tag, fig, beacon, data: a,
      floor: '', x: 0, z: 0, rot: 0, y: 0, journey: null, tripId: null, pending: null, pendingAt: 0, tripStart: 0, where: null,
      slot: null, beatPose: null, flash: null, catchUntil: 0, atDeskSince: 0,
    };
    this.agents.set(a.id, m);
    if (a.id === this.focused) tag.element.classList.add('tag-focus');
    return m;
  }

  /** `startAt`: when a queued trip finally starts (it then lasts as long as the core's trip). */
  private startAgentTrip(m: AgentM, trip: Trip, fresh: boolean, startAt?: number): void {
    // Called, but the mail is not in its tray on screen yet: the walk home waits for the robot.
    if (!fresh && this.held.has(m.id) && trip.to === m.data.home) { m.pending = trip; m.pendingAt = Infinity; return; }
    // Still finishing the last walk: queue this one. A call that turns it back mid-walk applies at once.
    if (!fresh && startAt == null && (m.journey || m.pending) && !trip.turned_back) { m.pending = trip; return; }
    const tripStart = Date.parse(trip.start);
    if (!fresh && startAt == null && this.now - tripStart > LAG_MS) {
      // Learned late (the event stream polls). Never jump ahead: start from now. If it has only just sat
      // down at its desk, let it work there for a moment first.
      const sat = m.atDeskSince > 0 && this.now - m.atDeskSince < CATCH_UP_MS && trip.from === m.data.home && !trip.turned_back;
      if (sat) { m.pending = trip; m.pendingAt = m.catchUntil = m.atDeskSince + CATCH_UP_MS; return; }
      startAt = this.now;
    }
    m.journey?.cancel();
    const to = this.agentTarget(m, trip.to, true);
    const from = fresh ? this.agentTarget(m, trip.from, false) : { floor: m.floor, x: m.x, z: m.z };
    if (!to || !from) { m.tripId = trip.id; return; }
    const start = startAt ?? tripStart, end = start + (Date.parse(trip.arrival) - tripStart);
    const cue = this.cues.get(m.id);
    const beat = !fresh && cue && Math.abs(cue.at - tripStart) < CUE_WINDOW && cue.kind !== 'started';
    m.beatPose = beat ? (cue!.kind === 'finished' ? 'cheer' : cue!.kind === 'failed' ? 'slump' : 'hop') : null;
    m.flash = null;
    m.journey = new Journey(`${m.id}:${trip.id}`, this.nav.route(from, to), { start, end, beat: beat ? BEAT_MS : 0 }, this.lift, this.floorIndex);
    m.tripId = trip.id;
    m.tripStart = tripStart;
    m.atDeskSince = 0;
    m.pending = null;
  }

  /** Where an agent goes in a place: its desk at home, a rest slot in a rest place (reserved when `reserve`). */
  private agentTarget(m: AgentM, place: string, reserve: boolean): Pos | null {
    const room = this.room(place);
    if (!room) return null;
    if (place === m.data.home) {
      if (reserve) this.release(m);
      const desk = this.layout.stations[m.id];
      if (desk && desk.place === place) return { floor: room.floor, x: desk.spot.x, z: desk.spot.z };
    } else if (room.kind === 'rest') {
      const slot = this.reserveSlot(m, room, reserve);
      if (slot) return { floor: room.floor, x: slot.x, z: slot.z };
    }
    return { floor: room.floor, x: room.rect.x + room.rect.w / 2, z: room.rect.z + room.rect.d / 2 };
  }

  /**
   * Puts an agent where the world says it is. With `walk`, a figure that is
   * somewhere else walks there instead of jumping (a trip it never saw, say).
   */
  private settleAgent(m: AgentM, walk = false): void {
    const place = placeOf(m.data);
    const room = this.room(place);
    if (!room) return;
    let s: Spot;
    if (place === m.data.home) {
      this.release(m);
      const desk = this.layout.stations[m.id];
      s = desk && desk.place === place ? desk.spot : { x: room.rect.x + room.rect.w / 2, z: room.rect.z + room.rect.d / 2, rot: 0 };
    } else if (room.kind === 'rest') {
      const slot = m.slot && m.slot.id.startsWith(`${place}:`) ? m.slot : this.reserveSlot(m, room, true);
      s = slot ?? { x: room.rect.x + room.rect.w / 2, z: room.rect.z + room.rect.d / 2, rot: 0 };
    } else {
      s = { x: room.rect.x + room.rect.w / 2, z: room.rect.z + room.rect.d / 2, rot: 0 };
    }
    if (walk && this.walkTo(m, { floor: room.floor, x: s.x, z: s.z })) return;
    m.journey = null;
    m.where = null;
    m.floor = room.floor;
    m.x = s.x; m.z = s.z; m.rot = s.rot;
    if (place === m.data.home && !m.atDeskSince) m.atDeskSince = this.now;
  }

  /** Starts an untimed walk to a spot if the figure is away from it; false if it is already there. */
  private walkTo(m: AgentM | BotM, to: Pos): boolean {
    if (!m.floor || (m.floor === to.floor && Math.hypot(m.x - to.x, m.z - to.z) < 0.6)) return false;
    m.journey?.cancel();
    m.journey = new Journey(`${m.id}:settle:${this.now}`, this.nav.route({ floor: m.floor, x: m.x, z: m.z }, to), { start: this.now, end: null, speed: SETTLE_SPEED }, this.lift, this.floorIndex);
    return true;
  }

  /** A trip older than the one in force (from a stale world) is ignored. */
  private stale(m: AgentM | BotM, trip: Trip): boolean { return Date.parse(trip.start) < m.tripStart; }

  private reserveSlot(m: AgentM, room: RoomL, reserve: boolean): RestSlot | null {
    let slots = this.slots.get(room.place);
    if (!slots) { slots = restSlots(room, this.layout); this.slots.set(room.place, slots); }
    if (m.slot && m.slot.id.startsWith(`${room.place}:`)) return m.slot;
    const taken = new Set([...this.taken.entries()].filter(([, a]) => a !== m.id).map(([s]) => s));
    const slot = pickSlot(slots, taken, hashOf(`${m.id}:${m.tripId ?? ''}:${Math.floor(this.now / 60000)}`));
    if (reserve) {
      this.release(m);
      if (slot) { this.taken.set(slot.id, m.id); m.slot = slot; }
    }
    return slot;
  }

  private release(m: AgentM): void {
    if (m.slot) { this.taken.delete(m.slot.id); m.slot = null; }
  }

  private agentPose(m: AgentM, now: number): Pose {
    const w = m.where;
    if (m.journey && w) {
      if (w.phase === 'beat') return m.beatPose ?? 'stand';
      if (w.phase === 'walk') return w.speed > 2.4 ? 'run' : 'walk';
      if (w.phase === 'wait') return 'wait';
      if (w.phase === 'ride') return 'ride';
    }
    if (m.catchUntil > now) {
      const work = this.room(m.data.home)?.work ?? 'type';
      return work as Pose;
    }
    if (m.flash && m.flash.until > now) return m.flash.pose;
    m.flash = null;
    const a = m.data;
    if (placeOf(a) === a.home) {
      const work = this.room(a.home)?.work ?? 'type';
      if (a.state === 'working' && a.job) return work as Pose;
      return STANDING_WORK.has(work) ? 'stand' : 'desk_idle';
    }
    if (m.slot) {
      if (m.slot.pose === 'chat') this.faceChatPartner(m);
      return m.slot.pose;
    }
    return 'stand';
  }

  private faceChatPartner(m: AgentM): void {
    let best: AgentM | null = null, bd = 3;
    for (const o of this.agents.values()) {
      if (o === m || o.journey || o.floor !== m.floor || o.slot?.pose !== 'chat') continue;
      const d = Math.hypot(o.x - m.x, o.z - m.z);
      if (d < bd) { bd = d; best = o; }
    }
    if (best) m.rot = Math.atan2(best.x - m.x, best.z - m.z);
  }

  /** The tray mail for this agent arrives at (its home's tray; my own tray is never an agent's). */
  private trayOf(m: AgentM): string | null {
    for (const [id, t] of Object.entries(this.layout.trays)) if (t.place === m.data.home && id !== MY_TRAY) return id;
    return null;
  }

  /** The core has delivered mail to this tray that the robot on screen has not brought yet. */
  private mailOnTheWay(tray: string): boolean {
    const d = this.delivering.get(tray);
    if (d && this.now - d.at < HOLD_MAX_MS) return true;
    this.delivering.delete(tray);
    return false;
  }

  /** A robot standing at a tray with no letters aboard or due for it has brought what the core delivered there. */
  private seenAtTrays(m: BotM): void {
    if (m.journey) return;
    for (const [tray, d] of this.delivering) {
      const aboard = m.shown > 0 && m.lastTo === tray;
      if (d.carrier === m.id && !aboard && m.fxRun?.tray !== tray && !m.fx.some(f => f.tray === tray) && this.atTray(m, tray)) this.delivering.delete(tray);
    }
  }

  /** Calls whose mail is now in the tray (or that waited long enough) go out, and their walks start. */
  private releaseCalls(now: number): void {
    for (const [id, h] of this.held) {
      if (this.mailOnTheWay(h.tray) && now - h.since < HOLD_MAX_MS) continue;
      this.held.delete(id);
      const m = this.agents.get(id);
      if (!m) continue;
      const cue = { ...h.cue, at: now };
      this.announce(m, cue);
      if (m.pending && m.pendingAt === Infinity) {
        // The beat (the hop under the call) belongs to this walk.
        this.cues.set(id, { ...cue, at: Date.parse(m.pending.start) });
        m.pendingAt = now;
      }
    }
  }

  private announce(m: AgentM, c: Cue): void {
    const room = this.room(c.place!);
    const view = room ? this.floors.find(f => f.id === room.floor) : null;
    if (!room || !view) return;
    const fy = this.layout.floors.find(f => f.id === room.floor)?.y ?? 0;
    const mark = view.speakers.get(room.place);
    const at = new THREE.Vector3();
    if (mark) { mark.getWorldPosition(at); at.y -= fy; }
    else at.set(room.rect.x + room.rect.w / 2, this.layout.wallHeight - 0.4, room.rect.z + 0.4);
    const color = this.layout.looks[m.data.unit]?.color ?? '#F2A93B';
    const call = new Call(Math.max(this.now, c.at), m.data.name, color, at, view.roomScreens.get(room.place) ?? []);
    call.placeScreenTags(fy);
    view.group.add(call.root);
    this.calls.push({ call, agent: m.id, floor: room.floor });
  }

  /* ---------- carriers and helpers ---------- */

  private addBot(id: string, kind: 'carrier' | 'helper'): BotM {
    const fig = kind === 'carrier' ? makeCarrier() : makeHelper();
    let tag: CSS2DObject | null = null;
    if (kind === 'carrier') {
      tag = nameTag(id.replace(/^carrier-/, 'Robot '), '#6FE3E0', 'carrier', id);
      tag.position.y = 1.85;
      fig.root.add(tag);
    }
    const m: BotM = {
      id, kind, root: fig.root, tag, fig, data: null,
      floor: '', x: 0, z: 0, rot: 0, y: 0, journey: null, tripId: null, pending: null, pendingAt: 0, tripStart: 0, where: null,
      roam: null, pauseUntil: 0, rand: rng(hashOf(id)), life: kind === 'helper' ? 0 : 1, leaving: false,
      lastLoad: 0, lastTo: null, shown: 0, fx: [], fxRun: null,
    };
    (kind === 'carrier' ? this.bots : this.helpers).set(id, m);
    return m;
  }

  /** Where a carrier stops in a place: at the tray it uses there, else in HQ's dock. */
  private botTarget(c: Carrier, place: string): (Pos & { y: number }) | null {
    const room = this.room(place);
    if (!room) return null;
    const tray = c.load?.to_tray ?? c.target?.from_tray ?? null;
    const at = tray ? this.layout.trays[tray] : null;
    if (at && at.place === place) return { floor: room.floor, x: at.stop.x, z: at.stop.z, y: at.y };
    const d = this.layout.dock;
    const s = d.place === place ? d.spots[hashOf(c.id) % Math.max(1, d.spots.length)] : null;
    return s ? { floor: room.floor, x: s.x, z: s.z, y: 0 } : { floor: room.floor, x: room.rect.x + room.rect.w / 2, z: room.rect.z + room.rect.d / 2, y: 0 };
  }

  private startBotTrip(m: BotM, c: Carrier, trip: Trip, fresh: boolean, startAt?: number): void {
    // Still on its last leg (a roam does not count): queue this one, as for agents.
    const roaming = m.journey?.id.includes(':roam:') ?? false;
    if (!fresh && startAt == null && ((m.journey && !roaming) || m.pending) && !trip.turned_back) { m.pending = trip; return; }
    // Letters still to go in or out at the tray it stands at: do that first, then set off.
    if (!fresh && startAt == null && (m.fxRun || m.fx.length)) { m.pending = trip; m.pendingAt = this.now; return; }
    if (!fresh && startAt == null && this.now - Date.parse(trip.start) > LAG_MS) startAt = this.now;
    m.tripStart = Date.parse(trip.start);
    m.journey?.cancel();
    // Going home with nothing to do: roam instead of docking (your choice, 12 Oct).
    const idle = c.state === 'idle' && !c.load && !c.target;
    let to: Pos | null;
    if (idle) {
      m.roam = m.roam ?? this.layout.floors[0]?.id ?? null;
      to = m.roam ? this.randomPoint(m, m.roam) : null;
    } else to = this.botTarget(c, trip.to);
    const from = fresh ? this.botTarget(c, trip.from) : { floor: m.floor, x: m.x, z: m.z };
    m.tripId = trip.id;
    m.pending = null;
    if (!to || !from) return;
    if (!idle) m.roam = null;
    const tripStart = Date.parse(trip.start), arrival = Date.parse(trip.arrival);
    const start = startAt ?? tripStart;
    // Set off late (letters at the last tray, a queued leg): drive faster, up to CATCH_UP_SPEED, to arrive when the core says.
    const end = Math.max(arrival, start + (arrival - tripStart) / CATCH_UP_SPEED);
    m.journey = new Journey(`${m.id}:${trip.id}`, this.nav.route(from, to), { start, end }, this.lift, this.floorIndex);
  }

  private settleBot(m: BotM, place: string, walk = false): void {
    const c = m.data;
    if (!c) return;
    m.journey = null;
    m.where = null;
    if (c.state === 'idle') {
      // Idle: roam; start from the dock if it has never been placed.
      if (!m.floor) { const s = this.botTarget(c, place); if (s) { m.floor = s.floor; m.x = s.x; m.z = s.z; } }
      return;
    }
    m.roam = null;
    const s = this.botTarget(c, place);
    if (!s) return;
    if (walk && this.walkTo(m, s)) return;
    m.floor = s.floor; m.x = s.x; m.z = s.z; m.y = s.y;
    const tray = c.load?.to_tray ?? c.target?.from_tray ?? null;
    const at = tray ? this.layout.trays[tray] : null;
    m.rot = at && at.place === place ? at.stop.rot : 0;
  }

  /** Idle carriers spread over the floors, HQ first, then the floors with the most trays; any floor left gets a helper. */
  private assignRoams(): void {
    const floors = this.roamOrder();
    const used = new Map<string, number>();
    const idle: BotM[] = [];
    for (const m of this.bots.values()) {
      if (m.data?.state !== 'idle' || m.data.load || m.data.target) { m.roam = null; continue; }
      idle.push(m);
      // Keep a floor it already has, unless another carrier got there first.
      if (m.roam && floors.includes(m.roam) && !used.get(m.roam)) used.set(m.roam, 1);
      else m.roam = null;
    }
    for (const m of idle) {
      if (m.roam) continue;
      const f = floors.find(x => !used.get(x)) ?? floors[0] ?? null;
      m.roam = f;
      if (f) used.set(f, (used.get(f) ?? 0) + 1);
    }
    for (const f of floors) {
      const id = `helper:${f}`;
      const h = this.helpers.get(id);
      if (used.get(f)) { if (h) h.leaving = true; continue; }
      if (h) { h.leaving = false; continue; }
      const n = this.addBot(id, 'helper');
      n.roam = f;
      const p = this.randomPoint(n, f);
      if (p) { n.floor = f; n.x = p.x; n.z = p.z; }
    }
  }

  private roamOrder(): string[] {
    const trays = new Map<string, number>();
    for (const t of Object.values(this.layout.trays)) {
      const f = this.room(t.place)?.floor;
      if (f) trays.set(f, (trays.get(f) ?? 0) + 1);
    }
    const hq = this.layout.rooms.find(r => r.kind === 'hq')?.floor;
    return this.layout.floors
      .map(f => f.id)
      .sort((a, b) => (a === hq ? -1 : b === hq ? 1 : 0) || (trays.get(b) ?? 0) - (trays.get(a) ?? 0) || this.floorIndex(a) - this.floorIndex(b));
  }

  /** While idle: drive to a random free spot on its floor, pause, and again. Helpers never leave their floor. */
  private roamStep(m: BotM, now: number): void {
    // Roaming is only for life; with reduced motion, idle robots stay where they are.
    if (!this.animate) return;
    if (m.journey || !m.roam || m.pending || m.fx.length || m.fxRun) return;
    if (m.kind === 'carrier' && m.data?.state !== 'idle') return;
    if (m.kind === 'carrier' && 'trip' in (m.data?.location ?? {})) return;
    if (now < m.pauseUntil) return;
    const to = this.randomPoint(m, m.roam);
    if (!to || !m.floor) return;
    m.journey = new Journey(`${m.id}:roam:${now}`, this.nav.route({ floor: m.floor, x: m.x, z: m.z }, to), { start: now, end: null, speed: m.kind === 'helper' ? ROAM_SPEED * 0.7 : ROAM_SPEED }, this.lift, this.floorIndex);
  }

  private randomPoint(m: BotM, floor: string): Pos | null {
    let pts = this.freeCache.get(floor);
    if (!pts) { pts = this.nav.freePoints(floor).map(p => ({ ...p, floor })); this.freeCache.set(floor, pts); }
    return pts.length ? pts[Math.floor(m.rand() * pts.length)] : null;
  }

  /* ---------- mail in the robots ---------- */

  /** A change in what a carrier carries is a pickup (more letters) or a delivery (fewer), seen when it is at the tray. */
  private noteLoad(m: BotM, c: Carrier, fresh: boolean): void {
    const n = c.load?.mail.length ?? 0;
    if (fresh) { m.shown = n; m.lastLoad = n; m.lastTo = c.load?.to_tray ?? null; (m.fig as Robot).setMail(n); return; }
    if (n > m.lastLoad && c.load) m.fx.push({ kind: 'load', n: n - m.lastLoad, tray: c.load.from_tray });
    else if (n < m.lastLoad && m.lastTo) m.fx.push({ kind: 'unload', n: m.lastLoad - n, tray: m.lastTo });
    m.lastLoad = n;
    if (c.load) m.lastTo = c.load.to_tray;
  }

  /** Letters flying between a tray and the open locker, once the robot has stopped there. */
  private letters(m: BotM, now: number): void {
    const robot = m.fig as Robot;
    const run = m.fxRun;
    if (!run) {
      if (m.journey || !m.fx.length) return;
      if (!this.atTray(m, m.fx[0].tray)) {
        // Letters are due at a tray it has not reached (the core moved on quicker than it could drive):
        // drive there first, then carry on with its next trip.
        const at = this.layout.trays[m.fx[0].tray];
        const floor = at ? this.room(at.place)?.floor : null;
        if (at && floor) this.walkTo(m, { floor, x: at.stop.x, z: at.stop.z });
        else { const fx = m.fx.shift()!; m.shown = Math.max(0, m.shown + (fx.kind === 'load' ? fx.n : -fx.n)); robot.setMail(m.shown); }
        return;
      }
      const fx = m.fx.shift()!;
      const at = this.layout.trays[fx.tray];
      const floor = this.floors.find(f => f.id === m.floor);
      if (!at || !floor) { m.shown = Math.max(0, m.shown + (fx.kind === 'load' ? fx.n : -fx.n)); robot.setMail(m.shown); return; }
      const letters = Array.from({ length: Math.min(fx.n, 6) }, () => group(box(0.22, 0.016, 0.15, '#F7F5EF', 0, 0, 0), box(0.22, 0.004, 0.05, '#F2A541', 0, 0.016, -0.05, { shadow: false })));
      for (const l of letters) this.world.add(l);
      m.fxRun = { ...fx, t0: now, letters };
      robot.setDoor(true);
      return;
    }
    const k = (now - run.t0) / LETTER_MS;
    const at = this.layout.trays[run.tray];
    const fy = this.layout.floors.find(f => f.id === m.floor)?.y ?? 0;
    const tray = at ? new THREE.Vector3(at.prop.x, fy + at.y + 0.95, at.prop.z) : m.root.getWorldPosition(new THREE.Vector3());
    const slot = m.root.localToWorld(robot.slot.clone());
    const n = run.letters.length;
    let moved = 0;
    run.letters.forEach((l, i) => {
      // One after another, each arcing over in about half the time.
      const q = Math.min(1, Math.max(0, (k - i * 0.12) / 0.55));
      const from = run.kind === 'load' ? tray : slot, to = run.kind === 'load' ? slot : tray;
      l.position.copy(from).lerp(to, q);
      l.position.y += Math.sin(q * Math.PI) * 0.35;
      l.visible = q < 0.98 && m.root.visible;
      if (q >= 1) moved++;
    });
    // The door's count follows the letters as they go in or out.
    const done = Math.round((moved / n) * run.n);
    robot.setMail(Math.max(0, m.shown + (run.kind === 'load' ? done : -done)));
    if (k < 1.15) return;
    for (const l of run.letters) l.removeFromParent();
    m.shown = Math.max(0, m.shown + (run.kind === 'load' ? run.n : -run.n));
    robot.setMail(m.shown);
    robot.setDoor(false);
    m.fxRun = null;
    if (m.pending) m.pendingAt = now + 300;
  }

  /** Whether the robot is standing at a tray (on its floor, within a step of where carriers stop). */
  private atTray(m: BotM, tray: string): boolean {
    const at = this.layout.trays[tray];
    const floor = at ? this.room(at.place)?.floor : null;
    return !!at && floor === m.floor && Math.hypot(at.stop.x - m.x, at.stop.z - m.z) < 1.2;
  }


  /* ---------- shared ---------- */

  private step(m: AgentM | BotM, now: number): void {
    if (!m.journey) { m.where = null; return; }
    const w = m.journey.at(now);
    m.where = w;
    if (w.phase !== 'ride') { m.floor = w.floor; m.x = w.x; m.z = w.z; m.rot = w.heading; m.y = 0; }
    if (w.phase !== 'done') return;
    m.journey = null;
    m.where = null;
    if (m.kind === 'agent') {
      // Settles where the trip ends, even if the world has not caught up yet.
      if (m.pending) {
        // Late at the desk, and the core has already finished the job and sent it off: sit and work
        // for a moment first, so the job is seen, then leave.
        const desk = this.layout.stations[m.id];
        const atDesk = m.pending.from === m.data.home && desk && Math.hypot(desk.spot.x - m.x, desk.spot.z - m.z) < 0.3;
        if (atDesk) { m.rot = desk.spot.rot; m.catchUntil = now + CATCH_UP_MS; m.atDeskSince = now; }
        m.pendingAt = atDesk ? now + CATCH_UP_MS : now;
      } else this.settleAgent(m, true);
    } else {
      const c = m.data;
      if (m.pending && c) m.pendingAt = now;
      else if (m.fx.length || m.fxRun) { /* letters first; then it settles or sets off */ }
      else if (c && 'place' in c.location) this.settleBot(m, c.location.place, true);
      else m.pauseUntil = now + 1500 + m.rand() * 2500;
    }
  }

  private placeFigure(m: AgentM | BotM, carVisible: boolean, carY: number, seated: boolean, pose: Pose = 'stand'): void {
    const w = m.where;
    if (w?.phase === 'ride') {
      if (m.root.parent !== this.world) this.world.add(m.root);
      const e = this.layout.elevator;
      const s = w.ride?.slot ?? 0;
      m.root.position.set(e.x + e.w / 2 + (s % 2 ? 0.4 : -0.4), carY + 0.1, e.z + e.d / 2 + (s >= 2 ? 0.4 : -0.4));
      m.root.rotation.y = Math.PI / 2;
      m.root.visible = carVisible;
      if (m.tag) m.tag.visible = carVisible;
      return;
    }
    const floor = this.floors.find(f => f.id === m.floor);
    if (!floor) return;
    if (m.root.parent !== floor.group) floor.group.add(m.root);
    const c = this.clearAround;
    m.root.visible = !(c && c.floor === m.floor && Math.hypot(m.x - c.x, m.z - c.z) < c.r);
    let fx = 0, fz = 0;
    if (m.kind === 'agent' && !m.journey) {
      // Seated at a desk, or on whatever its rest slot is (a seat, a treadmill deck, the nap pod).
      m.y = m.slot ? m.slot.y : seated ? DESK_SEAT : 0;
      // On a chair or a sofa, sit towards the front of the seat (sitting 2, chosen 13 Oct).
      if (seated && SIT_FORWARD.has(pose)) { fx = Math.sin(m.rot) * SEAT_FORWARD; fz = Math.cos(m.rot) * SEAT_FORWARD; }
    }
    m.root.position.set(m.x + fx, m.y, m.z + fz);
    m.root.rotation.y = m.rot;
    if (m.tag) m.tag.visible = floor.group.visible && m.root.visible;
  }

  /** Desk monitors glow in rooms where someone is at work, and go dark otherwise. */
  private lightMonitors(working: Set<string>): void {
    const key = [...working].sort().join('|');
    if (key === this.litRooms) return;
    this.litRooms = key;
    for (const f of this.floors) for (const [place, meshes] of f.monitors) {
      const on = working.has(place) || this.room(place)?.kind === 'hq';
      for (const mesh of meshes) {
        mesh.userData.lit ??= mesh.material;
        mesh.material = on ? mesh.userData.lit : this.dark;
      }
    }
  }

  private room(place: string): RoomL | undefined { return this.layout.rooms.find(r => r.place === place); }

  private floorIndex = (f: string): number => Math.max(0, this.layout.floors.findIndex(x => x.id === f));
}

function placeOf(a: Agent): string { return 'place' in a.location ? a.location.place : a.location.trip.to; }

function statusOf(a: Agent): Status {
  if (a.attention === 'error') return 'error';
  if (a.attention === 'needs_you') return 'needs_you';
  return a.state;
}
