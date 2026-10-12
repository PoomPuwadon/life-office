// The activity ticker (step e, chosen 13 Oct): a thin strip along the bottom
// with the latest steps agents take, as they happen. Clicking it opens the
// full log in the side panel. DOM only.

import { h } from './dom.ts';

export type TickerStep = { color: string; agent: string; tool: string | null; label: string };

const KEEP = 4;

export class Ticker {
  readonly el: HTMLElement;
  private list: HTMLElement;
  onOpen: () => void = () => {};

  constructor() {
    this.list = h('ol', { class: 'ticker-list', 'aria-live': 'polite' }, h('li', { class: 'ticker-empty' }, 'Waiting for the next step…'));
    this.el = h('button', { class: 'ticker', type: 'button', title: 'Open the activity log', onclick: () => this.onOpen() },
      h('span', { class: 'ticker-title' }, 'Activity'), this.list);
  }

  push(s: TickerStep): void {
    this.list.querySelector('.ticker-empty')?.remove();
    const li = h('li', { class: 'ticker-step' },
      h('i', { style: `background:${s.color}` }), h('b', {}, s.agent), s.tool ? h('code', {}, s.tool) : null, h('span', {}, s.label));
    this.list.prepend(li);
    while (this.list.children.length > KEEP) this.list.lastElementChild!.remove();
  }
}
