// One walk or drive along a route, timed to the core's trip: it starts at the
// trip's start and is planned to end at its arrival. A short beat may come
// first (standing up with a tick, hearing the call); the walking speed is then
// set so the route still fits. Waiting for the lift is real, so a rider who
// waits arrives late. Pure: no three.js.

import { type LiftSim } from './lift.ts';
import { along, type Pt, type Route, type WalkLeg } from './walk.ts';

export type Phase = 'beat' | 'walk' | 'wait' | 'ride' | 'done';
export type Where = Pt & {
  floor: string; heading: number; phase: Phase;
  /** Metres per second while walking, else 0. */
  speed: number;
  /** While riding: which floor's lift and which place in the car. */
  ride?: { slot: number; to: string };
};

export type JourneyOpts = {
  /** ms, server time. */
  start: number;
  /** When the core says it arrives; null for a stroll at `speed`. */
  end: number | null;
  /** ms of beat before setting off. */
  beat?: number;
  /** m/s when there is no end. */
  speed?: number;
};

const MIN_SPEED = 0.6;
const MAX_SPEED = 9;

export class Journey {
  readonly id: string;
  readonly route: Route;
  readonly start: number;
  readonly beat: number;
  readonly speed: number;
  private lift: LiftSim | null;
  private floorIndex: (f: string) => number;
  private walks: WalkLeg[];
  private rideLeg: { from: string; to: string } | null;
  /** When the first walk reaches the lift. */
  readonly atLift: number | null;

  constructor(id: string, route: Route, o: JourneyOpts, lift: LiftSim | null, floorIndex: (f: string) => number) {
    this.id = id;
    this.route = route;
    this.start = o.start;
    this.beat = o.beat ?? 0;
    this.lift = lift;
    this.floorIndex = floorIndex;
    this.walks = route.filter((l): l is WalkLeg => l.kind === 'walk');
    const r = route.find(l => l.kind === 'ride');
    this.rideLeg = r && r.kind === 'ride' ? { from: r.from, to: r.to } : null;
    const walkLen = this.walks.reduce((s, w) => s + w.len, 0);
    const ride = this.rideLeg && lift ? lift.plannedRideMs(floorIndex(this.rideLeg.from), floorIndex(this.rideLeg.to)) : 0;
    if (o.end == null) this.speed = o.speed ?? 1;
    else {
      const avail = (o.end - o.start - this.beat - ride) / 1000;
      this.speed = avail > 0 ? Math.min(MAX_SPEED, Math.max(MIN_SPEED, walkLen / avail)) : MAX_SPEED;
    }
    if (this.rideLeg && lift) {
      this.atLift = this.start + this.beat + (this.walks[0].len / this.speed) * 1000;
      lift.request(id, floorIndex(this.rideLeg.from), floorIndex(this.rideLeg.to), this.atLift);
    } else this.atLift = null;
  }

  /** Stop using the lift (the walker turned off this route). */
  cancel(): void { this.lift?.cancel(this.id); }

  /** Where the walker is at `now`. Call lift.step(now) first. */
  at(now: number): Where {
    const first = this.walks[0];
    const t = now - this.start;
    if (t < this.beat) return this.on(first, 0, 'beat', 0);
    const d1 = ((t - this.beat) / 1000) * this.speed;
    if (!this.rideLeg) {
      return d1 >= first.len ? this.on(first, first.len, 'done', 0) : this.on(first, d1, 'walk', this.speed);
    }
    if (d1 < first.len) return this.on(first, d1, 'walk', this.speed);
    const second = this.walks[1];
    const rs = this.lift ? this.lift.rider(this.id) : { state: 'unknown' as const };
    let alight: number;
    if (rs.state === 'done') alight = rs.alightAt;
    else if (rs.state === 'riding') {
      const end = first.pts[first.pts.length - 1];
      return { ...end, floor: first.floor, heading: Math.PI / 2 * -1, phase: 'ride', speed: 0, ride: { slot: rs.slot, to: second.floor } };
    } else if (rs.state === 'unknown') {
      // No lift to wait for (e.g. it was rebuilt): ride on the plan.
      alight = (this.atLift ?? now) + (this.lift ? this.lift.plannedRideMs(this.floorIndex(this.rideLeg.from), this.floorIndex(this.rideLeg.to)) : 0);
      if (now < alight) {
        const end = first.pts[first.pts.length - 1];
        return { ...end, floor: first.floor, heading: -Math.PI / 2, phase: 'ride', speed: 0, ride: { slot: 0, to: second.floor } };
      }
    } else {
      // At the lift door, facing it, waiting for the car.
      return this.on(first, first.len, 'wait', 0, -Math.PI / 2);
    }
    const d2 = ((now - alight) / 1000) * this.speed;
    return d2 >= second.len ? this.on(second, second.len, 'done', 0) : this.on(second, d2, 'walk', this.speed);
  }

  /** The end of the route. */
  end(): Where {
    const last = this.walks[this.walks.length - 1];
    return this.on(last, last.len, 'done', 0);
  }

  private on(leg: WalkLeg, d: number, phase: Phase, speed: number, face?: number): Where {
    const p = along(leg.pts, d);
    return { x: p.x, z: p.z, floor: leg.floor, heading: face ?? p.heading, phase, speed };
  }
}
