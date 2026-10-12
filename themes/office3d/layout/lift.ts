// The one lift, run as a small simulation (your choice, 12 Oct): riders are
// served in the order they reach the lift, and anyone waiting on the way who
// is going the same direction gets picked up. A rider who has to wait arrives
// late; that is accepted (plan §18, a change to spec §16). Pure: no three.js.
//
// Floors are indexes (0 = top). Times are ms on the server clock. step(now)
// moves the simulation forward; it can jump any distance at once.

export type LiftOpts = { perFloorMs: number; dwellMs: number; capacity: number };
export const LIFT: LiftOpts = { perFloorMs: 1600, dwellMs: 1000, capacity: 4 };

type Req = { id: string; from: number; to: number; at: number; boardAt: number | null; alightAt: number | null; slot: number };
type Motion =
  | { kind: 'idle' }
  | { kind: 'move'; from: number; to: number; t0: number; t1: number }
  | { kind: 'dwell'; floor: number; t0: number; until: number };

export type RiderState =
  | { state: 'unknown' }
  | { state: 'pending' | 'waiting'; at: number }
  | { state: 'riding'; boardAt: number; slot: number }
  | { state: 'done'; boardAt: number; alightAt: number };

export class LiftSim {
  readonly opts: LiftOpts;
  private t: number;
  private pos: number;
  private dir = 0;
  private motion: Motion = { kind: 'idle' };
  private reqs = new Map<string, Req>();

  constructor(opts: LiftOpts = LIFT, startFloor = 0, t0 = 0) {
    this.opts = opts;
    this.pos = startFloor;
    this.t = t0;
  }

  /** How long a ride takes with the car waiting: doors, then the floors. */
  plannedRideMs(from: number, to: number): number {
    return this.opts.dwellMs + Math.abs(to - from) * this.opts.perFloorMs;
  }

  /** A rider will reach the lift on `from` at time `at`, going to `to`. */
  request(id: string, from: number, to: number, at: number): void {
    if (from === to) return;
    this.reqs.set(id, { id, from, to, at, boardAt: null, alightAt: null, slot: 0 });
  }

  /** A rider gave up waiting (its route changed). Riders already in the car stay in it. */
  cancel(id: string): void {
    const r = this.reqs.get(id);
    if (r && r.boardAt == null) this.reqs.delete(id);
  }

  rider(id: string): RiderState {
    const r = this.reqs.get(id);
    if (!r) return { state: 'unknown' };
    if (r.alightAt != null) return { state: 'done', boardAt: r.boardAt!, alightAt: r.alightAt };
    if (r.boardAt != null) return { state: 'riding', boardAt: r.boardAt, slot: r.slot };
    return { state: r.at <= this.t ? 'waiting' : 'pending', at: r.at };
  }

  /** Where the car is (a floor index, fractional while moving), as of the last step. */
  carAt(now: number): number {
    const m = this.motion;
    if (m.kind !== 'move') return this.pos;
    const f = Math.min(1, Math.max(0, (now - m.t0) / (m.t1 - m.t0)));
    return m.from + (m.to - m.from) * f;
  }

  doorsOpen(): boolean { return this.motion.kind === 'dwell'; }

  /** Riders in the car now. */
  aboard(): string[] { return [...this.reqs.values()].filter(r => r.boardAt != null && r.alightAt == null).map(r => r.id); }

  /** Forget riders who got off more than a minute ago. */
  prune(now: number): void {
    for (const [id, r] of this.reqs) if (r.alightAt != null && now - r.alightAt > 60_000) this.reqs.delete(id);
  }

  step(now: number): void {
    for (let guard = 0; guard < 10_000; guard++) {
      const m = this.motion;
      if (m.kind === 'move') {
        if (m.t1 > now) break;
        this.t = m.t1;
        this.pos = m.to;
        this.arrive();
      } else if (m.kind === 'dwell') {
        // Riders who reach the open doors while the car waits get on.
        this.boardAt(m.floor, now);
        if (m.until > now) break;
        this.t = m.until;
        this.afterDwell();
      } else {
        const next = this.oldestWaiting();
        if (next) { this.goFor(next); continue; }
        const soon = this.nextArrival();
        if (soon == null || soon > now) { this.t = Math.max(this.t, now); break; }
        this.t = soon;
      }
    }
  }

  private waiting(): Req[] { return [...this.reqs.values()].filter(r => r.boardAt == null && r.at <= this.t); }
  private aboardReqs(): Req[] { return [...this.reqs.values()].filter(r => r.boardAt != null && r.alightAt == null); }

  private oldestWaiting(): Req | null {
    let best: Req | null = null;
    for (const r of this.waiting()) if (!best || r.at < best.at || (r.at === best.at && r.id < best.id)) best = r;
    return best;
  }

  private nextArrival(): number | null {
    let best: number | null = null;
    for (const r of this.reqs.values()) if (r.boardAt == null && r.at > this.t && (best == null || r.at < best)) best = r.at;
    return best;
  }

  private goFor(r: Req): void {
    if (r.from === this.pos) { this.dir = Math.sign(r.to - r.from); this.dwell(); return; }
    this.dir = Math.sign(r.from - this.pos);
    this.move();
  }

  private move(): void {
    this.motion = { kind: 'move', from: this.pos, to: this.pos + this.dir, t0: this.t, t1: this.t + this.opts.perFloorMs };
  }

  private dwell(): void {
    const f = this.pos;
    for (const r of this.aboardReqs()) if (r.to === f) r.alightAt = this.t;
    this.motion = { kind: 'dwell', floor: f, t0: this.t, until: this.t + this.opts.dwellMs };
    this.boardAt(f, this.t);
  }

  /** Board everyone waiting here (by `upTo`) who goes the car's way, while there is room. */
  private boardAt(floor: number, upTo: number): void {
    const queue = [...this.reqs.values()]
      .filter(r => r.boardAt == null && r.from === floor && r.at <= upTo)
      .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    for (const r of queue) {
      const aboard = this.aboardReqs();
      if (aboard.length >= this.opts.capacity) break;
      const way = Math.sign(r.to - r.from);
      if (aboard.length && way !== this.dir) continue;
      if (!aboard.length) this.dir = way;
      const used = new Set(aboard.map(a => a.slot));
      let slot = 0;
      while (used.has(slot)) slot++;
      r.slot = slot;
      r.boardAt = Math.max(r.at, this.motion.kind === 'dwell' ? this.motion.t0 : this.t);
    }
  }

  private arrive(): void {
    const f = this.pos;
    const drop = this.aboardReqs().some(r => r.to === f);
    const pick = this.waiting().some(r => r.from === f && (Math.sign(r.to - r.from) === this.dir || !this.aboardReqs().length));
    const target = this.aboardReqs().length ? null : this.oldestWaiting();
    if (drop || pick || (target && target.from === f)) { this.dwell(); return; }
    if (!this.aboardReqs().length && !target) { this.motion = { kind: 'idle' }; return; }
    if (target) this.dir = Math.sign(target.from - f);
    this.move();
  }

  private afterDwell(): void {
    const aboard = this.aboardReqs();
    if (aboard.length) {
      if (!aboard.some(r => Math.sign(r.to - this.pos) === this.dir)) this.dir = -this.dir;
      this.move();
      return;
    }
    const next = this.oldestWaiting();
    if (next) {
      if (next.from === this.pos) { this.dir = Math.sign(next.to - next.from); this.dwell(); }
      else { this.dir = Math.sign(next.from - this.pos); this.move(); }
      return;
    }
    this.motion = { kind: 'idle' };
  }
}
