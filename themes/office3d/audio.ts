// Sound effects made in code with the Web Audio API (spec §16): no audio
// files to license. Short sounds for mail arriving, the announcement call, a
// job finishing, an error, and a streak, badge or level. Silent until the
// page has had a click or key press (browsers require it), then on unless
// muted. The scene and panels never play sounds; main.ts does.

export type SoundEvent = 'mail' | 'call' | 'done' | 'error' | 'streak' | 'broken' | 'badge' | 'level';

type Note = { f: number; t: number; d: number; type?: OscillatorType; g?: number; to?: number };

/**
 * The retro game bleeps chosen 13 Oct: the notes for each event (frequency Hz,
 * start s, length s, wave, gain, slide-to Hz).
 */
const NOTES: Record<SoundEvent, Note[]> = {
  mail: [{ f: 988, t: 0, d: 0.08, type: 'square' }, { f: 1319, t: 0.09, d: 0.14, type: 'square' }],
  call: [{ f: 660, t: 0, d: 0.12, type: 'square' }, { f: 660, t: 0.18, d: 0.12, type: 'square' }, { f: 880, t: 0.36, d: 0.25, type: 'square' }],
  done: [{ f: 523, t: 0, d: 0.12, type: 'square', to: 1047 }],
  error: [{ f: 196, t: 0, d: 0.3, type: 'sawtooth', g: 0.5, to: 110 }],
  streak: [{ f: 523, t: 0, d: 0.07, type: 'square' }, { f: 659, t: 0.08, d: 0.07, type: 'square' }, { f: 784, t: 0.16, d: 0.07, type: 'square' }, { f: 1047, t: 0.24, d: 0.2, type: 'square' }],
  broken: [{ f: 440, t: 0, d: 0.3, type: 'square', g: 0.6, to: 220 }],
  badge: [{ f: 784, t: 0, d: 0.06, type: 'square' }, { f: 1047, t: 0.07, d: 0.06, type: 'square' }, { f: 1319, t: 0.14, d: 0.06, type: 'square' }, { f: 1568, t: 0.21, d: 0.06, type: 'square' }, { f: 2093, t: 0.28, d: 0.3, type: 'square' }],
  level: [{ f: 392, t: 0, d: 0.1, type: 'square' }, { f: 523, t: 0.12, d: 0.1, type: 'square' }, { f: 659, t: 0.24, d: 0.1, type: 'square' }, { f: 784, t: 0.36, d: 0.12, type: 'square' }, { f: 1047, t: 0.5, d: 0.4, type: 'square' }],
};

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private unlocked = false;
  /** 0 to 1. */
  volume = 0.6;
  muted = false;

  constructor() {
    // Browsers allow sound only after the page has had a click or a key press.
    const unlock = () => {
      this.unlocked = true;
      void this.audio()?.resume();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.volume;
  }

  play(ev: SoundEvent): void {
    if (this.muted || !this.unlocked || this.volume <= 0) return;
    const ctx = this.audio();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + 0.02;
    for (const n of NOTES[ev]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = n.type ?? 'sine';
      o.frequency.setValueAtTime(n.f, t0 + n.t);
      if (n.to) o.frequency.exponentialRampToValueAtTime(n.to, t0 + n.t + n.d);
      // A quick rise and a soft fall; square and saw waves sound louder, so they get less gain.
      const peak = (n.g ?? 1) * (n.type === 'square' || n.type === 'sawtooth' ? 0.08 : 0.22);
      g.gain.setValueAtTime(0.0001, t0 + n.t);
      g.gain.exponentialRampToValueAtTime(peak, t0 + n.t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.t + n.d);
      o.connect(g).connect(this.master);
      o.start(t0 + n.t);
      o.stop(t0 + n.t + n.d + 0.05);
    }
  }

  private audio(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }
}
