// The minimap: the shown floor from above, turned to match the camera, with
// a frame for what is on screen. Click it to move the view there.

import type { Layout } from '../layout/layout.ts';
import { h } from './dom.ts';

type Pt = { x: number; z: number };

export class Minimap {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private layout: Layout | null = null;
  private floor = '';
  private az = Math.PI / 4;
  private footprint: Pt[] = [];
  private map = { cx: 0, cz: 0, scale: 1, w: 1, h: 1 };
  private queued = false;
  onPan: (x: number, z: number) => void = () => {};

  constructor() {
    this.canvas = h('canvas', { class: 'minimap-canvas', 'aria-label': 'Minimap. Click to move the view.' });
    this.el = h('div', { class: 'minimap' }, this.canvas);
    this.canvas.addEventListener('click', e => {
      const r = this.canvas.getBoundingClientRect();
      const p = this.toFloor(e.clientX - r.left, e.clientY - r.top);
      this.onPan(p.x, p.z);
    });
    new ResizeObserver(() => this.queue()).observe(this.el);
  }

  setLayout(l: Layout): void { this.layout = l; this.queue(); }

  setView(floor: string, az: number, footprint: Pt[]): void {
    this.floor = floor; this.az = az; this.footprint = footprint;
    this.queue();
  }

  private axes() {
    const s = Math.sin(this.az), c = Math.cos(this.az);
    // Screen right, and screen up (away from the camera), on the floor plane.
    return { rx: c, rz: -s, ux: -s, uz: -c };
  }

  private toCanvas(p: Pt): [number, number] {
    const { rx, rz, ux, uz } = this.axes();
    const m = this.map;
    const dx = p.x - m.cx, dz = p.z - m.cz;
    return [m.w / 2 + (dx * rx + dz * rz) * m.scale, m.h / 2 - (dx * ux + dz * uz) * m.scale];
  }

  private toFloor(px: number, py: number): Pt {
    const { rx, rz, ux, uz } = this.axes();
    const m = this.map;
    const u = (px - m.w / 2) / m.scale, v = (m.h / 2 - py) / m.scale;
    return { x: m.cx + u * rx + v * ux, z: m.cz + u * rz + v * uz };
  }

  private queue(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.draw(); });
  }

  private draw(): void {
    const l = this.layout;
    const f = l?.floors.find(x => x.id === this.floor);
    const w = this.el.clientWidth, hgt = this.el.clientHeight;
    if (!l || !f || w < 10 || hgt < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(hgt * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(hgt * dpr);
    }
    const g = this.canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);

    // Fit the floor (and the lift) into the canvas at the camera's angle.
    const x0 = l.elevator.x, x1 = f.w, z0 = f.z0, z1 = f.z0 + f.d;
    this.map = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, scale: 1, w, h: hgt };
    const { rx, rz, ux, uz } = this.axes();
    let su = 0, sv = 0;
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
      const dx = x - this.map.cx, dz = z - this.map.cz;
      su = Math.max(su, Math.abs(dx * rx + dz * rz));
      sv = Math.max(sv, Math.abs(dx * ux + dz * uz));
    }
    this.map.scale = Math.min((w / 2 - 8) / su, (hgt / 2 - 8) / sv);

    const poly = (pts: Pt[], fill: string | null, stroke: string | null, lw = 1) => {
      g.beginPath();
      pts.forEach((p, i) => { const [a, b] = this.toCanvas(p); if (i) g.lineTo(a, b); else g.moveTo(a, b); });
      g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
    };
    const rect = (x: number, z: number, rw: number, rd: number) => [{ x, z }, { x: x + rw, z }, { x: x + rw, z: z + rd }, { x, z: z + rd }];

    poly(rect(0, f.z0, f.w, f.d), '#232934', null);
    poly(rect(l.elevator.x, l.elevator.z, l.elevator.w, l.elevator.d), '#F2A54155', '#F2A541', 1);
    const rooms = l.rooms.filter(r => r.floor === f.id).sort((a, b) => Number(!!a.inside) - Number(!!b.inside));
    for (const r of rooms) poly(rect(r.rect.x, r.rect.z, r.rect.w, r.rect.d), `${r.color}66`, `${r.color}CC`, 1);
    if (this.footprint.length === 4) {
      // Only the part of the view frame that lies over the floor; when the whole floor shows, there is none.
      g.save();
      poly(rect(l.elevator.x, f.z0, f.w - l.elevator.x, f.d), null, null);
      g.clip();
      poly(this.footprint, '#FFFFFF14', '#FFFFFFCC', 3);
      g.restore();
    }
  }
}
