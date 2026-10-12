// A short note near the top for something that happened on a floor I am not
// looking at (a streak, a badge, a level). It fades after a few seconds.

import { h } from './dom.ts';

export class Toasts {
  readonly el = h('div', { class: 'toasts', 'aria-live': 'polite' });

  show(text: string, color: string, onClick?: () => void): void {
    const t = h('button', { class: 'toast', type: 'button', style: `--c:${color}`, onclick: () => { onClick?.(); t.remove(); } }, text);
    this.el.append(t);
    setTimeout(() => t.classList.add('out'), 4200);
    setTimeout(() => t.remove(), 4800);
  }
}
