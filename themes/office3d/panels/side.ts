// The side panel (step d, chosen 13 Oct): an agent opens as a floating card
// beside it (style C) with an expand button that turns it into the full
// panel on the right (style A); rooms, memory and HQ's screens open in the
// right panel. On a phone both are a sheet from the bottom. DOM only: main.ts
// hands it plain data and listens for what I do.

import { formFields, readFields } from '../../../clients/shared/schema-form';
import type { ActivityQuery, ActivityStep, Agent, AgentDetail, Draft, JobView, MailItem, MemoryEntry, MemoryQuery, StreakSummary, Unit, UnitForm, Widget } from '../model.ts';
import { h } from './dom.ts';

export type SideCtx = {
  units: Unit[];
  /** A place id's name, e.g. "Lounge". */
  placeName: (place: string) => string;
  /** Server time now, ms. */
  now: () => number;
};

const STATUS: Record<string, { label: string; color: string }> = {
  working: { label: 'Working', color: '#3FB28F' },
  resting: { label: 'Resting', color: '#5B9BF0' },
  needs_you: { label: 'Needs you', color: '#F2A93B' },
  error: { label: 'Error', color: '#FF6B6B' },
};

export function ago(iso: string | null, now: number): string {
  if (!iso) return '';
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return `${Math.round(s)} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export class Side {
  readonly el: HTMLElement;
  /** `card` floats by an agent; `panel` sits on the right. */
  mode: 'card' | 'panel' = 'panel';
  onClose: () => void = () => {};
  /** The card was expanded into the panel, or collapsed back. */
  onMode: (mode: 'card' | 'panel') => void = () => {};
  onMemoryQuery: (q: MemoryQuery) => void = () => {};
  onMemoryOpen: (id: string | null) => void = () => {};
  /** Mail: open one (null: back to the list), answer or dismiss it, start writing, send. */
  onMailOpen: (id: string | null) => void = () => {};
  onAnswer: (id: string, a: { action?: string; input?: unknown; dismiss?: boolean }) => void = () => {};
  onCompose: (d: Partial<Draft>) => void = () => {};
  onSend: (d: Draft) => void = () => {};
  /** The activity log: new filters, or older steps. */
  onActivityQuery: (q: ActivityQuery) => void = () => {};
  onActivityMore: () => void = () => {};
  /** A unit's form was filled in; resolves when saved, rejects with the reason. */
  onForm: (unit: string, form: string, values: Record<string, unknown>) => Promise<void> = async () => {};
  /** True while a form in the panel has my typing in it, so refreshes leave it alone. */
  editing = false;
  private body: HTMLElement;

  constructor() {
    this.body = h('div', { class: 'side-body' });
    this.el = h('aside', { class: 'side', hidden: true, 'aria-live': 'polite' }, this.body);
    this.el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.onClose(); } });
  }

  get open(): boolean { return !this.el.hidden; }

  hide(): void {
    this.el.hidden = true;
    this.body.replaceChildren();
  }

  /** Keep the card beside a point on the stage (CSS px), or hide it while the agent is off screen. */
  place(p: { x: number; y: number } | null, stage: DOMRect): void {
    if (this.mode !== 'card' || this.el.hidden || window.innerWidth < 720) return;
    this.el.classList.toggle('off-screen', !p);
    if (!p) return;
    const w = this.el.offsetWidth, ht = this.el.offsetHeight;
    const x = Math.min(stage.width - w - 12, Math.max(12, p.x + 34));
    const y = Math.min(stage.height - ht - 12, Math.max(70, p.y - ht / 2));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private show(mode: 'card' | 'panel', ...children: Node[]): void {
    this.mode = mode;
    this.el.className = `side side-${mode}`;
    this.el.style.transform = '';
    this.el.hidden = false;
    this.editing = false;
    this.body.replaceChildren(...children);
  }

  private head(color: string, title: string, sub: string, extra: Node[] = []): HTMLElement {
    return h('header', { class: 'side-head' },
      h('i', { class: 'side-dot', style: `background:${color}` }),
      h('div', { class: 'side-title-box' }, h('b', { class: 'side-title' }, title), h('small', {}, sub)),
      ...extra,
      h('button', { class: 'side-btn', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => this.onClose() }, '×'),
    );
  }

  /* ---------- an agent ---------- */

  showAgent(d: AgentDetail, ctx: SideCtx, mode: 'card' | 'panel'): void {
    const a = d.agent;
    const unit = ctx.units.find(u => u.id === a.unit);
    const st = STATUS[a.attention !== 'none' ? a.attention : a.state] ?? STATUS.resting;
    const compact = mode === 'card';
    const where = 'trip' in a.location
      ? `On the way to ${ctx.placeName(a.location.trip.to).toLowerCase()}`
      : a.location.place === a.home ? 'At the desk' : `In the ${ctx.placeName(a.location.place).toLowerCase()}`;
    const toggle = h('button', {
      class: 'side-btn', type: 'button',
      title: compact ? 'Open the full panel' : 'Back to the card', 'aria-label': compact ? 'Expand' : 'Collapse',
      onclick: () => this.onMode(compact ? 'panel' : 'card'),
    }, compact ? '⤢' : '⤡');
    const job = d.job;
    const steps = job?.steps ?? [];
    const now = ctx.now();
    const sections: Node[] = [
      this.head(unit?.color ?? '#8A94A6', a.name, unit?.name ?? a.unit, [h('span', { class: 'side-chip', style: `--c:${st.color}` }, st.label), toggle]),
      h('p', { class: 'side-where' }, where),
      h('section', {}, h('h4', {}, 'Now'),
        job
          ? h('div', {},
            h('p', { class: 'side-task' }, job.label ?? job.type),
            job.progress != null ? h('div', { class: 'side-prog' }, h('i', { style: `width:${Math.round(job.progress * 100)}%` })) : null,
            h('ol', { class: 'side-steps' }, ...(steps.length ? steps.slice(compact ? -3 : -10) : [{ tool: null, label: 'Starting…', at: '' }]).map(s =>
              h('li', {}, s.tool ? h('code', {}, s.tool) : null, s.label))),
            !compact && job.tools?.length ? h('p', { class: 'side-muted' }, `Tools: ${job.tools.join(', ')}`) : null)
          : h('p', { class: 'side-muted' }, a.state === 'resting' ? 'Nothing to do. On a break.' : 'Nothing to do.')),
    ];
    if (d.queue.length) sections.push(h('section', {}, h('h4', {}, 'Next'), h('ul', { class: 'side-list' }, ...d.queue.slice(0, compact ? 2 : 6).map(j => h('li', {}, j.label ?? j.type)))));
    sections.push(h('section', {}, h('h4', {}, 'Recent'), h('ul', { class: 'side-list' },
      ...(d.history.length ? d.history.slice(0, compact ? 3 : 10).map(j => histRow(j, now)) : [h('li', { class: 'side-muted' }, 'Nothing yet.')]))));
    if (!compact) {
      sections.push(h('section', {}, h('h4', {}, 'Model'), h('p', { class: 'side-muted' },
        d.providers.length ? d.providers.map(p => `${p.name} · ${p.model}`).join(' → ') : 'A script, no model')));
    }
    this.show(mode, ...sections);
  }

  /* ---------- a room ---------- */

  showRoom(r: { label: string; color: string; kind: string }, people: { name: string; state: string; attention: string; here: boolean }[],
    tray: { incoming: MailItem[]; outgoing: MailItem[] } | null, board: Widget[] | null, forms: UnitForm[], ctx: SideCtx): void {
    const now = ctx.now();
    const sections: Node[] = [this.head(r.color, r.label, r.kind === 'rest' ? 'Rest place' : 'Room')];
    sections.push(h('section', {}, h('h4', {}, r.kind === 'rest' ? 'On a break here' : 'Who works here'), h('ul', { class: 'side-list' },
      ...(people.length ? people.map(p => {
        const st = STATUS[p.attention !== 'none' ? p.attention : p.state] ?? STATUS.resting;
        return h('li', {}, h('i', { class: 'side-dot sm', style: `background:${st.color}` }), p.name, h('small', {}, p.here ? st.label : `${st.label}, away`));
      }) : [h('li', { class: 'side-muted' }, 'Nobody')]))));
    if (tray) {
      sections.push(h('section', {}, h('h4', {}, 'Tray'),
        h('p', {}, h('b', { class: 'num' }, String(tray.incoming.length)), ' in · ', h('b', { class: 'num' }, String(tray.outgoing.length)), ' waiting to go'),
        h('ul', { class: 'side-list' }, ...tray.incoming.slice(0, 5).map(m => h('li', {}, m.subject, h('small', {}, ago(m.delivered_at, now)))))));
    }
    for (const f of forms) sections.push(this.unitForm(f));
    if (board) sections.push(h('section', {}, h('h4', {}, 'Board'), widgets(board, r.color)));
    this.show('panel', ...sections);
  }

  /** A unit's form, e.g. Finance's "Log spending". It saves at once; the reason shows under it if it can't. */
  private unitForm(f: UnitForm): HTMLElement {
    const form = h('form', { class: 'side-form unit-form' }) as HTMLFormElement;
    // The form builder escapes everything it writes.
    form.innerHTML = formFields(f.schema as never, `form-${f.unit}-${f.id}`);
    const btn = h('button', { class: 'side-action primary', type: 'submit' }, 'Save') as HTMLButtonElement;
    const msg = h('p', { class: 'side-muted', role: 'status' });
    form.append(btn, msg);
    form.addEventListener('input', () => { this.editing = true; });
    form.addEventListener('submit', e => {
      e.preventDefault();
      btn.disabled = true;
      msg.textContent = 'Saving…';
      this.onForm(f.unit, f.id, readFields(form)).then(() => {
        form.reset();
        this.editing = false;
        msg.textContent = 'Saved.';
      }).catch(err => { msg.textContent = err instanceof Error ? err.message : String(err); })
        .finally(() => { btn.disabled = false; });
    });
    return h('section', {}, h('h4', {}, f.title), form);
  }

  /* ---------- memory ---------- */

  showMemory(rows: MemoryEntry[], q: MemoryQuery, open: MemoryEntry | null, ctx: SideCtx): void {
    const unitOf = (id: string | null) => ctx.units.find(u => u.id === id);
    const now = ctx.now();
    if (open) {
      const u = unitOf(open.unit_id);
      this.show('panel',
        this.head(u?.color ?? '#E06AB4', open.title, `${u?.name ?? 'Office'} · ${open.kind}${open.period ? ` · ${open.period}` : ''}`,
          [h('button', { class: 'side-btn', type: 'button', title: 'Back to the list', 'aria-label': 'Back', onclick: () => this.onMemoryOpen(null) }, '←')]),
        h('article', { class: 'side-entry' }, ...open.body.split('\n').flatMap((line, i) => (i ? [h('br'), line] : [line]))),
        open.tags.length ? h('p', { class: 'side-tags' }, ...open.tags.map(t => h('span', {}, t))) : h('span'),
        h('p', { class: 'side-muted' }, ago(open.created_at, now)),
      );
      return;
    }
    const units = ctx.units.filter(u => u.has_tray);
    const kinds = [...new Set([...rows.map(r => r.kind), q.kind].filter(Boolean))].sort();
    const periods = [...new Set([...rows.map(r => r.period ?? ''), q.period].filter(Boolean))].sort().reverse().slice(0, 24);
    const next = (patch: Partial<MemoryQuery>) => this.onMemoryQuery({ ...q, ...patch });
    const search = h('input', { type: 'search', placeholder: 'Search memory', value: q.q, 'aria-label': 'Search memory' });
    let timer: ReturnType<typeof setTimeout> | null = null;
    search.addEventListener('input', () => { if (timer) clearTimeout(timer); timer = setTimeout(() => next({ q: search.value.trim() }), 400); });
    const select = (label: string, value: string, options: [string, string][], key: keyof MemoryQuery) => {
      const s = h('select', { 'aria-label': label, onchange: (e: Event) => next({ [key]: (e.target as HTMLSelectElement).value }) },
        ...options.map(([v, t]) => { const o = h('option', { value: v }, t); o.selected = v === value; return o; }));
      return s;
    };
    this.show('panel',
      this.head('#E06AB4', 'Knowledge and history', `${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`),
      h('div', { class: 'side-filters' },
        search,
        select('Unit', q.unit, [['', 'All units'], ...units.map(u => [u.id, u.name] as [string, string])], 'unit'),
        select('Kind', q.kind, [['', 'Any kind'], ...kinds.map(k => [k, k] as [string, string])], 'kind'),
        select('Period', q.period, [['', 'Any time'], ...periods.map(p => [p, p] as [string, string])], 'period'),
      ),
      h('ul', { class: 'side-mem' }, ...(rows.length ? rows.map(r => {
        const u = unitOf(r.unit_id);
        return h('li', { tabindex: 0, role: 'button', onclick: () => this.onMemoryOpen(r.id), onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') this.onMemoryOpen(r.id); } },
          h('i', { class: 'side-dot sm', style: `background:${u?.color ?? '#8A94A6'}` }),
          h('div', {}, h('b', {}, r.title), h('small', {}, `${u?.name ?? 'Office'} · ${r.kind} · ${ago(r.created_at, now)}`)));
      }) : [h('li', { class: 'side-muted' }, 'Nothing matches.')])),
    );
    if (q.q) search.focus();
  }

  /* ---------- HQ's screens ---------- */

  showBoards(depts: { name: string; color: string; widgets: Widget[] }[]): void {
    this.show('panel',
      this.head('#6FE3E0', depts.length === 1 ? depts[0].name : 'Boards', depts.length === 1 ? 'Board' : depts.map(d => d.name).join(' · ')),
      ...depts.map(d => h('section', {}, h('h4', { style: `color:${d.color}` }, d.name), widgets(d.widgets, d.color))),
    );
  }

  /** My tray: what needs an answer first, then the rest; open one to read and answer it. */
  showMail(mail: MailItem[], ctx: SideCtx, outgoing = 0): void {
    const now = ctx.now();
    const asks = (m: MailItem) => m.actions.some(a => !(m.answer && a.key in m.answer));
    const need = mail.filter(asks);
    const write = h('button', { class: 'side-action primary', type: 'button', onclick: () => this.onCompose({}) }, '✎ Write');
    this.show('panel',
      this.head('#F2A93B', 'Mail for you', `${mail.length} waiting · ${need.length} need an answer${outgoing ? ` · ${outgoing} going out` : ''}`, [write]),
      h('ul', { class: 'side-mem' }, ...(mail.length ? [...need, ...mail.filter(m => !asks(m))].slice(0, 60).map(m =>
        h('li', { class: asks(m) ? 'asks' : '', tabindex: 0, role: 'button', onclick: () => this.onMailOpen(m.id), onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') this.onMailOpen(m.id); } },
          h('i', { class: 'side-dot sm', style: `background:${asks(m) ? '#F2A93B' : senderColor(m.from_tray, ctx)}` }),
          h('div', {}, h('b', {}, m.subject), h('small', {}, `${senderName(m.from_tray, ctx)} · ${ago(m.delivered_at, now)}${m.urgency === 'urgent' ? ' · urgent' : ''}`)))) : [h('li', { class: 'side-muted' }, 'Nothing waiting.')])),
    );
  }

  /** One mail: its text, its actions (buttons, or small forms when they need input), dismiss and reply. */
  showMailItem(m: MailItem, ctx: SideCtx): void {
    const now = ctx.now();
    const back = h('button', { class: 'side-btn', type: 'button', title: 'Back to the list', 'aria-label': 'Back', onclick: () => this.onMailOpen(null) }, '←');
    const actions = m.actions.map(a => {
      const answered = m.answer && a.key in m.answer;
      if (answered) return h('p', { class: 'side-muted' }, `Answered: ${a.label}`);
      const schema = (a.input_schema ?? {}) as { properties?: Record<string, unknown> };
      const hasInput = Object.keys(schema.properties ?? {}).length > 0;
      const form = h('form', { class: 'side-form' });
      // The form builder escapes everything it writes.
      if (hasInput) form.innerHTML = formFields(schema as never, `${m.id}-${a.key}`, { choices: (a.args?.choices ?? undefined) as never, defaults: (a.args?.defaults ?? undefined) as never });
      form.append(h('button', { class: 'side-action primary', type: 'submit' }, a.label));
      form.addEventListener('submit', e => { e.preventDefault(); this.onAnswer(m.id, { action: a.key, input: hasInput ? readFields(form) : undefined }); });
      return form;
    });
    this.show('panel',
      this.head(senderColor(m.from_tray, ctx), m.subject, `${senderName(m.from_tray, ctx)} · ${ago(m.delivered_at, now)}${m.urgency === 'urgent' ? ' · urgent' : ''}`, [back]),
      h('article', { class: 'side-entry' }, ...m.body.split('\n').flatMap((line, i) => (i ? [h('br'), line] : [line]))),
      ...(actions.length ? [h('section', {}, h('h4', {}, 'Answer'), ...actions)] : []),
      h('div', { class: 'side-row' },
        h('button', { class: 'side-action', type: 'button', onclick: () => this.onAnswer(m.id, { dismiss: true }) }, m.actions.length ? 'Dismiss' : 'Mark as read'),
        h('button', { class: 'side-action', type: 'button', onclick: () => this.onCompose({ to: replyTo(m.from_tray), subject: m.subject.startsWith('Re: ') ? m.subject : `Re: ${m.subject}`, reply_to: m.id }) }, '↩ Reply'),
      ),
    );
  }

  /** Write a mail. A carrier collects it from my tray at HQ. */
  showCompose(d: Partial<Draft>, ctx: SideCtx): void {
    const units = ctx.units.filter(u => u.has_tray && !u.is_hq);
    const opt = (v: string, t: string, on: boolean) => { const o = h('option', { value: v }, t); o.selected = on; return o; };
    const to = h('select', { name: 'to', 'aria-label': 'To' }, opt('office', 'Chief of staff (the office)', !d.to || d.to === 'office'), ...units.map(u => opt(`unit:${u.id}`, u.name, d.to === `unit:${u.id}`)));
    const subject = h('input', { name: 'subject', type: 'text', placeholder: 'Subject', value: d.subject ?? '', required: true, 'aria-label': 'Subject' });
    const body = h('textarea', { name: 'body', rows: 6, placeholder: 'Write here', 'aria-label': 'Text' });
    body.value = d.body ?? '';
    const kind = h('select', { name: 'kind', 'aria-label': 'Kind' }, opt('message', 'Message', d.kind !== 'request'), opt('request', 'Request (asks for work)', d.kind === 'request'));
    const urgency = h('select', { name: 'urgency', 'aria-label': 'Urgency' }, opt('normal', 'Normal', !d.urgency || d.urgency === 'normal'), opt('urgent', 'Urgent', d.urgency === 'urgent'), opt('low', 'Low', d.urgency === 'low'));
    const form = h('form', { class: 'side-form compose' },
      h('label', {}, h('small', {}, 'To'), to), h('label', {}, h('small', {}, 'Subject'), subject), h('label', {}, h('small', {}, 'Text'), body),
      h('div', { class: 'side-row' }, h('label', {}, h('small', {}, 'Kind'), kind), h('label', {}, h('small', {}, 'Urgency'), urgency)),
      h('div', { class: 'side-row' }, h('button', { class: 'side-action primary', type: 'submit' }, 'Hand it to a robot'), h('button', { class: 'side-action', type: 'button', onclick: () => this.onMailOpen(null) }, 'Cancel')),
    );
    form.addEventListener('submit', e => {
      e.preventDefault();
      this.onSend({ to: to.value, subject: subject.value.trim(), body: body.value, kind: kind.value as Draft['kind'], urgency: urgency.value as Draft['urgency'], ...(d.reply_to ? { reply_to: d.reply_to } : {}) });
    });
    this.show('panel', this.head('#F2A93B', d.reply_to ? 'Reply' : 'Write a mail', 'A robot collects it from my tray at HQ'), form);
    subject.focus();
  }

  /** The activity log: every step agents took, newest first, filterable; older steps load on demand. */
  showActivity(steps: ActivityStep[], q: ActivityQuery, more: boolean, ctx: SideCtx, agents: Agent[]): void {
    const now = ctx.now();
    const units = ctx.units.filter(u => u.agents.length);
    const opt = (v: string, t: string, on: boolean) => { const o = h('option', { value: v }, t); o.selected = on; return o; };
    const unitSel = h('select', { 'aria-label': 'Unit', onchange: (e: Event) => this.onActivityQuery({ unit: (e.target as HTMLSelectElement).value, agent: '' }) },
      opt('', 'All units', !q.unit), ...units.map(u => opt(u.id, u.name, q.unit === u.id)));
    const agentSel = h('select', { 'aria-label': 'Agent', onchange: (e: Event) => this.onActivityQuery({ ...q, agent: (e.target as HTMLSelectElement).value }) },
      opt('', 'All agents', !q.agent), ...agents.filter(a => !q.unit || a.unit === q.unit).map(a => opt(a.id, a.name, q.agent === a.id)));
    const name = (id: string) => agents.find(a => a.id === id)?.name ?? id;
    const color = (unit: string) => ctx.units.find(u => u.id === unit)?.color ?? '#8A94A6';
    this.show('panel',
      this.head('#6FE3E0', 'Activity', 'Every step, newest first'),
      h('div', { class: 'side-filters two' }, unitSel, agentSel),
      h('ul', { class: 'side-log' }, ...(steps.length ? steps.map(s => h('li', {},
        h('i', { class: 'side-dot sm', style: `background:${color(s.unit_id)}` }),
        h('div', {}, h('b', {}, name(s.agent_id)), ' ', s.tool ? h('code', {}, s.tool) : null, ' ', s.label,
          h('small', {}, `${s.job_label ?? s.type} · ${ago(s.at, now)}`)))) : [h('li', { class: 'side-muted' }, 'No steps yet.')])),
      more ? h('button', { class: 'side-action', type: 'button', onclick: () => this.onActivityMore() }, 'Older steps') : h('span'),
    );
  }

  /** My streaks, levels and badges: overall, then each unit's. */
  showStreaks(s: StreakSummary, ctx: SideCtx): void {
    const unit = (id: string) => ctx.units.find(u => u.id === id);
    this.show('panel',
      this.head('#B48CFF', `Level ${s.overall.level}`, `${s.overall.xp} XP in all`),
      ...s.units.filter(u => u.streaks.length || u.badges.length || u.xp).map(u => h('section', {},
        h('h4', { style: `color:${unit(u.unit)?.color ?? 'inherit'}` }, `${unit(u.unit)?.name ?? u.unit} · level ${u.level} · ${u.xp} XP`),
        h('ul', { class: 'side-list' }, ...u.streaks.map(st => h('li', { class: st.at_risk ? 'risk' : '' },
          h('span', { class: 'num' }, `${st.current}`), st.name, h('small', {}, `best ${st.best}${st.at_risk ? ' · at risk' : ''}`)))),
        // Earned badges lit, the ones still to earn dimmed.
        u.badges.length ? h('p', { class: 'side-tags' }, ...(u.badges as { name?: string; id?: string; earned_at?: number | null }[])
          .sort((x, y) => Number(!!y.earned_at) - Number(!!x.earned_at))
          .map(b => h('span', { class: b.earned_at ? 'earned' : 'locked', title: b.earned_at ? 'Earned' : 'Not earned yet' }, `${b.earned_at ? '🏅' : '○'} ${b.name ?? b.id ?? ''}`))) : null,
      )),
    );
  }
}

/** The colour of whoever a mail came from. */
function senderColor(tray: string, ctx: SideCtx): string {
  return ctx.units.find(u => `unit:${u.id}` === tray)?.color ?? '#6FE3E0';
}

/** Where a reply goes: back to the unit, or to the office for the chief of staff. */
function replyTo(tray: string): string { return tray.startsWith('unit:') ? tray : 'office'; }

/** Who a mail came from: a unit's name, the chief of staff, or the tray id. */
function senderName(tray: string, ctx: SideCtx): string {
  if (tray === 'hq:chief') return 'Chief of staff';
  return ctx.units.find(u => `unit:${u.id}` === tray)?.name ?? tray;
}

function histRow(j: JobView, now: number): HTMLElement {
  const bad = j.status === 'failed';
  return h('li', {}, h('span', { class: bad ? 'bad' : 'good' }, bad ? '✕' : '✓'), j.label ?? j.type, h('small', {}, ago(j.finished_at, now)));
}

/** A board's widgets as small tiles. */
function widgets(ws: Widget[], color: string): HTMLElement {
  return h('div', { class: 'side-widgets' }, ...(ws.length ? ws.map(w => widget(w, color)) : [h('p', { class: 'side-muted' }, 'No board yet.')]));
}

function widget(w: Widget, color: string): HTMLElement {
  const title = h('small', {}, w.title);
  switch (w.kind) {
    case 'number':
      return h('div', { class: 'side-w' }, title, h('b', { class: 'num', style: `color:${color}` }, w.value), w.sub ? h('small', {}, w.sub) : null);
    case 'progress':
      return h('div', { class: 'side-w' }, title, h('div', { class: 'side-prog' }, h('i', { style: `width:${Math.min(100, (w.value / (w.max || 1)) * 100)}%;background:${color}` })), h('small', {}, w.label ?? `${w.value} / ${w.max}`));
    case 'bars': {
      const max = Math.max(1, ...w.bars.map(b => b.max ?? b.value));
      return h('div', { class: 'side-w' }, title, w.bars.length
        ? h('div', { class: 'side-bars' }, ...w.bars.slice(0, 12).map(b => h('i', { title: `${b.label}: ${b.value}`, style: `height:${Math.max(3, (b.value / max) * 100)}%;background:${color}` })))
        : h('em', { class: 'side-muted' }, 'No data yet'));
    }
    case 'line': {
      const ys = w.points.map(p => p.y), max = Math.max(1, ...ys), n = Math.max(1, ys.length - 1);
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 100 30');
      svg.setAttribute('class', 'side-line');
      svg.setAttribute('preserveAspectRatio', 'none');
      const pl = document.createElementNS(ns, 'polyline');
      pl.setAttribute('fill', 'none');
      pl.setAttribute('stroke', color);
      pl.setAttribute('stroke-width', '2');
      pl.setAttribute('vector-effect', 'non-scaling-stroke');
      pl.setAttribute('points', ys.map((y, i) => `${(i / n) * 100},${28 - (y / max) * 26}`).join(' '));
      svg.append(pl);
      return h('div', { class: 'side-w' }, title, svg);
    }
    case 'list':
      return h('div', { class: 'side-w wide' }, title, h('ul', { class: 'side-list' }, ...(w.items.length ? w.items.slice(0, 6).map(i => h('li', {}, i.text, i.sub ? h('small', {}, i.sub) : null)) : [h('li', { class: 'side-muted' }, 'Nothing yet')])));
    case 'note':
      return h('div', { class: 'side-w wide note' }, title, h('p', {}, w.text));
  }
}
