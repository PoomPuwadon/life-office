// Drawing quality (step f). Pure: which level a device starts at, and the
// automatic setting's rule for stepping down when frames are slow and back up
// after a long smooth stretch. The scene applies a level; this only decides.

export type QualityLevel = 'low' | 'medium' | 'high';
export type QualityPref = 'auto' | QualityLevel;

const LEVELS: QualityLevel[] = ['low', 'medium', 'high'];

/** What each level changes: sharpness (device pixels per CSS pixel, at most), shadows, idle motion every n frames. */
export const QUALITY: Record<QualityLevel, { pixelRatio: number; shadowMap: number; idleEvery: number }> = {
  high: { pixelRatio: 2, shadowMap: 2048, idleEvery: 1 },
  medium: { pixelRatio: 1.5, shadowMap: 1024, idleEvery: 1 },
  low: { pixelRatio: 1, shadowMap: 0, idleEvery: 2 },
};

/** A phone (touch, small screen) starts at medium; anything else at high. */
export function startLevel(device: { coarse: boolean; shortSide: number }): QualityLevel {
  return device.coarse && device.shortSide < 820 ? 'medium' : 'high';
}

/** Averaged over this long before judging. */
export const WINDOW_MS = 3000;
/** Slower than this on average (about 40 frames a second) steps down. */
export const SLOW_MS = 25;
/** Faster than this on average (about 55 a second)... */
export const SMOOTH_MS = 18.2;
/** ...for this long steps back up. */
export const RAISE_AFTER_MS = 30_000;
/** A step up that is undone within this long means stop stepping up. */
const RAISE_FAILED_MS = 15_000;
/** Longer gaps are a hidden tab or a pause, not slowness. */
const GAP_MS = 500;

export class AutoQuality {
  level: QualityLevel;
  private top: QualityLevel;
  private winStart = -1;
  private winFrames = 0;
  private winTime = 0;
  private smoothSince = -1;
  private raisedAt = -Infinity;
  private noRaise = false;

  /** `top`: the level it started at; it never goes above it. */
  constructor(start: QualityLevel) { this.level = start; this.top = start; }

  /** Start judging afresh (after a level change or a rebuild, whose first frames are slow while shaders compile). */
  reset(now: number): void { this.winStart = now; this.winFrames = 0; this.winTime = 0; }

  /** One frame took `dt` ms, ending at `now`. Returns the new level when it changes. */
  frame(now: number, dt: number): QualityLevel | null {
    if (this.winStart < 0) { this.reset(now); return null; }
    if (dt > GAP_MS) { this.reset(now); this.smoothSince = -1; return null; }
    this.winFrames++;
    this.winTime += dt;
    if (now - this.winStart < WINDOW_MS) return null;
    const avg = this.winTime / Math.max(1, this.winFrames);
    this.reset(now);
    const i = LEVELS.indexOf(this.level);
    if (avg > SLOW_MS) {
      this.smoothSince = -1;
      if (i === 0) return null;
      if (now - this.raisedAt < RAISE_FAILED_MS) this.noRaise = true;
      return this.set(LEVELS[i - 1], now);
    }
    if (avg < SMOOTH_MS) {
      if (this.smoothSince < 0) this.smoothSince = now - WINDOW_MS;
      if (!this.noRaise && this.level !== this.top && now - this.smoothSince >= RAISE_AFTER_MS) {
        this.smoothSince = -1;
        this.raisedAt = now;
        return this.set(LEVELS[i + 1], now);
      }
    } else this.smoothSince = -1;
    return null;
  }

  private set(l: QualityLevel, now: number): QualityLevel {
    this.level = l;
    this.reset(now);
    return l;
  }
}
