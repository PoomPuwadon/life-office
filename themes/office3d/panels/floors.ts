// The floor switcher: one button per floor, top to bottom, like the lift's
// panel. The current floor is lit.

import type { FloorL } from '../layout/layout.ts';
import { h } from './dom.ts';

export class FloorRail {
  readonly el: HTMLElement;
  private buttons = new Map<string, HTMLButtonElement>();
  onPick: (floor: string) => void = () => {};

  constructor() {
    this.el = h('nav', { class: 'floor-rail', 'aria-label': 'Floors' });
  }

  setFloors(floors: FloorL[]): void {
    this.buttons.clear();
    this.el.replaceChildren(...floors.map(f => {
      const b = h('button', { class: 'floor-btn', type: 'button', title: f.label, 'aria-pressed': 'false', onclick: () => this.onPick(f.id) },
        h('span', { class: 'floor-name' }, f.label.replace(/ floor$/i, '')),
        h('span', { class: 'floor-count', hidden: true }),
      );
      this.buttons.set(f.id, b);
      return b;
    }));
  }

  setCurrent(id: string): void {
    for (const [fid, b] of this.buttons) b.setAttribute('aria-pressed', String(fid === id));
  }

  /** Something happened on this floor while I look at another: a coloured dot on its button for a few seconds. */
  ping(id: string, color: string): void {
    const b = this.buttons.get(id);
    if (!b) return;
    b.querySelector('.floor-ping')?.remove();
    const dot = h('span', { class: 'floor-ping', 'aria-hidden': 'true' });
    dot.style.background = color;
    b.append(dot);
    setTimeout(() => dot.remove(), 6000);
  }

  /** How many agents are on each floor right now. */
  setCounts(counts: Record<string, number>): void {
    for (const [fid, b] of this.buttons) {
      const c = b.querySelector<HTMLElement>('.floor-count')!;
      const n = counts[fid] ?? 0;
      c.hidden = n === 0;
      c.textContent = String(n);
    }
  }
}
