// The heads-up bar: a thin dark strip of stat cards across the top, the mode
// (DEMO is impossible to miss), and system notices right under it.

import { MY_TRAY, type StreakSummary, type World } from '../model.ts';
import { h, icon } from './dom.ts';

export type HudData = { world: World | null; streaks: StreakSummary | null; mode: 'live' | 'demo'; now: number; problem: string | null };

type Card = { root: HTMLElement; value: HTMLElement };

function card(name: string, label: string, tone: string): Card {
  const value = h('b', { class: 'stat-value' }, '–');
  const root = h('div', { class: `stat stat-${tone}`, 'data-stat': name },
    h('span', { class: 'stat-icon' }, icon(name === 'agents' ? 'people' : name === 'problems' ? 'alert' : name === 'spend' ? 'coin' : name === 'level' ? 'star' : 'mail', 14)),
    h('span', { class: 'stat-label' }, label),
    value,
  );
  return { root, value };
}

export class Hud {
  readonly el: HTMLElement;
  private cards: Record<string, Card>;
  private modeChip: HTMLElement;
  private clock: HTMLElement;
  private notices: HTMLElement;
  private problem: HTMLElement;
  onSwitchMode: () => void = () => {};
  /** Go to the plain client (same mode). */
  onPlain: () => void = () => {};
  /** The "Mail for you" card opens my mail; the Level card opens streaks. */
  onMail: () => void = () => {};
  onLevel: () => void = () => {};

  constructor(mode: 'live' | 'demo') {
    this.cards = {
      mail: card('mail', 'Mail for you', 'amber'),
      agents: card('agents', 'Working', 'teal'),
      problems: card('problems', 'Problems', 'red'),
      spend: card('spend', 'Spend today', 'green'),
      level: card('level', 'Level', 'violet'),
    };
    for (const [name, open] of [['mail', () => this.onMail()], ['level', () => this.onLevel()]] as const) {
      const r = this.cards[name].root;
      r.classList.add('stat-button');
      r.setAttribute('role', 'button');
      r.setAttribute('tabindex', '0');
      r.addEventListener('click', open);
      r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    }
    this.modeChip = h('span', { class: `mode-chip mode-${mode}` }, mode === 'demo' ? 'DEMO' : 'LIVE');
    this.clock = h('span', { class: 'hud-clock' });
    const other = mode === 'demo' ? 'live' : 'demo';
    this.notices = h('div', { class: 'notices', role: 'status' });
    this.problem = h('div', { class: 'hud-problem', role: 'alert', hidden: true });
    this.el = h('header', { class: 'hud' },
      h('div', { class: 'hud-bar' },
        h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }), h('span', { class: 'brand-name' }, 'Life Office'), this.modeChip),
        h('div', { class: 'stats' }, ...Object.values(this.cards).map(c => c.root)),
        h('div', { class: 'hud-right' },
          this.clock,
          h('button', { class: 'btn btn-ghost', type: 'button', title: 'Open the plain view (lists and forms)', onclick: () => this.onPlain() }, icon('list', 14), h('span', { class: 'btn-text' }, 'Plain view')),
          h('button', { class: 'btn btn-ghost', type: 'button', title: `Switch to ${other} mode`, onclick: () => this.onSwitchMode() }, icon('swap', 14), h('span', { class: 'btn-text' }, other === 'demo' ? 'Demo' : 'Live')),
        ),
      ),
      this.notices,
      this.problem,
    );
  }

  update(d: HudData): void {
    const w = d.world;
    const c = this.cards;
    if (w) {
      const mine = w.trays.find(t => t.id === MY_TRAY);
      c.mail.value.textContent = String(mine?.incoming ?? 0);
      c.mail.root.classList.toggle('hot', (mine?.incoming ?? 0) > 0);
      const working = w.agents.filter(a => a.state === 'working').length;
      c.agents.value.textContent = `${working}/${w.agents.length}`;
      c.problems.value.textContent = String(w.problems_open);
      c.problems.root.classList.toggle('hot', w.problems_open > 0);
      const cap = w.spend.cap_usd;
      // The cap (and the level's XP below) is the part a phone leaves out.
      c.spend.value.replaceChildren(`$${w.spend.today_usd.toFixed(2)}`, ...(cap == null ? [] : [h('span', { class: 'stat-extra' }, ` / $${cap.toFixed(2)}`)]));
      c.spend.root.classList.toggle('hot', w.spend.capped && cap != null);

      this.notices.replaceChildren(...w.notices.map(n => h('div', { class: 'notice' }, icon('alert', 13), h('span', {}, n.message))));
    }
    if (d.streaks) c.level.value.replaceChildren(`${d.streaks.overall.level}`, h('span', { class: 'stat-extra' }, ` · ${d.streaks.overall.xp} XP`));
    this.clock.textContent = new Date(d.now).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
    this.problem.hidden = !d.problem;
    this.problem.textContent = d.problem ?? '';
  }
}
