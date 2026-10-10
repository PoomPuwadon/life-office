// Draws any setting a unit (or the core) declares, from its definition alone,
// so a new unit folder's settings appear here with no change to the panel.
// Every value has an effective date; per-month values belong to one month.

import { esc } from '../shared/schema-form';

export interface SettingDef {
  key: string;
  label: string;
  help?: string;
  type: 'number' | 'money' | 'text' | 'select' | 'time' | 'time_range' | 'toggle' | 'list' | 'table';
  unit?: string;
  columns?: { key: string; label: string; type: 'text' | 'number'; unit?: string }[];
  options?: string[];
  min?: number;
  max?: number;
  setup?: boolean;
  perPeriod?: 'month';
  default?: unknown;
  group?: string;
  locked?: string;
  agentEditable?: boolean;
}

export interface SettingView {
  key: string;
  current: { id: number; value: unknown; effective_from: string } | null;
  history: { id: number; value: unknown; effective_from: string }[];
  scheduled: { id: number; value: unknown; effective_from: string }[];
  periods: { id: number; value: unknown; period: string }[];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const bkkToday = (): string => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
export const fmtDay = (d: string): string => { const [y, m, day] = d.split('-').map(Number); return `${day} ${MONTHS[m - 1].slice(0, 3)} ${y}`; };
export const fmtMonth = (ym: string): string => { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
export const addMonth = (ym: string, k: number): string => {
  let [y, m] = ym.split('-').map(Number);
  m += k;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return `${y}-${String(m).padStart(2, '0')}`;
};

export function fmtValue(d: SettingDef, v: unknown): string {
  if (v == null) return '';
  switch (d.type) {
    case 'toggle': return v ? 'On' : 'Off';
    case 'time_range': { const r = v as { from: string; to: string }; return `${r.from} to ${r.to}`; }
    case 'list': return (v as string[]).join(', ');
    case 'table': return (v as Record<string, unknown>[]).map(r => (d.columns ?? []).map(c => `${r[c.key]}${c.unit ? ' ' + c.unit : ''}`).join(' ')).join(' · ');
    case 'money': return `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}${d.unit ? ' ' + d.unit : ''}`;
    case 'number': return `${v}${d.unit ? ' ' + d.unit : ''}`;
    default: return String(v);
  }
}

const tableRow = (d: SettingDef, r: Record<string, unknown> = {}) => `<div class="trow">${(d.columns ?? []).map(c =>
  `<label class="fld">${esc(c.label)}${c.unit ? ` (${esc(c.unit)})` : ''}<input name="col:${esc(c.key)}" data-col-type="${c.type}" value="${esc(r[c.key] ?? '')}"${c.type === 'number' ? ' type="number" step="any" inputmode="decimal"' : ''}></label>`).join('')}
  <button class="ib" type="button" data-act="rmrow" aria-label="Remove this row">×</button></div>`;

export function editorHtml(d: SettingDef, v: unknown, id: string): string {
  switch (d.type) {
    case 'number':
    case 'money':
      return `<label class="fld" for="${id}">New value<span class="unitin"><input type="number" id="${id}" name="v" step="any" inputmode="decimal"${d.min != null ? ` min="${d.min}"` : d.type === 'money' ? ' min="0"' : ''}${d.max != null ? ` max="${d.max}"` : ''} value="${esc(v ?? '')}"><span>${esc(d.unit ?? '')}</span></span></label>`;
    case 'text': return `<label class="fld" for="${id}">New value<input id="${id}" name="v" value="${esc(v ?? '')}"></label>`;
    case 'select': return `<label class="fld" for="${id}">New value<select id="${id}" name="v">${(d.options ?? []).map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    case 'time': return `<label class="fld" for="${id}">New time<input type="time" id="${id}" name="v" value="${esc(v ?? '')}"></label>`;
    case 'time_range': {
      const r = (v ?? {}) as { from?: string; to?: string };
      return `<div class="pair"><label class="fld" for="${id}-a">Starts<input type="time" id="${id}-a" name="from" value="${esc(r.from ?? '')}"></label><label class="fld" for="${id}-b">Ends<input type="time" id="${id}-b" name="to" value="${esc(r.to ?? '')}"></label></div>`;
    }
    case 'toggle': return `<label class="sw" for="${id}"><input type="checkbox" id="${id}" name="v"${v ? ' checked' : ''}><span>${esc(d.label)}</span></label>`;
    case 'list': return `<label class="fld" for="${id}">One per line<textarea id="${id}" name="v" rows="6">${esc(((v as string[]) ?? []).join('\n'))}</textarea></label>`;
    case 'table': {
      const rows = (v as Record<string, unknown>[] | null)?.length ? (v as Record<string, unknown>[]) : [{}];
      return `<div class="fld"><div class="trows" data-def="${esc(d.key)}">${rows.map(r => tableRow(d, r)).join('')}</div><div><button class="btn ghost sm" type="button" data-act="addrow">Add a row</button></div></div>`;
    }
  }
}

export function readEditor(d: SettingDef, f: HTMLElement): { value?: unknown; error?: string } {
  const el = (n: string) => f.querySelector<HTMLInputElement>(`[name="${n}"]`);
  switch (d.type) {
    case 'number':
    case 'money': {
      const t = el('v')!.value.trim();
      if (t === '') return { error: 'Enter a number.' };
      const n = Number(t);
      if (!Number.isFinite(n)) return { error: 'Enter a number.' };
      if (d.min != null && n < d.min) return { error: `The lowest value is ${d.min}.` };
      if (d.max != null && n > d.max) return { error: `The highest value is ${d.max}.` };
      if (d.type === 'money' && n < 0) return { error: 'Enter zero or more.' };
      return { value: n };
    }
    case 'text': case 'select': case 'time': {
      const t = el('v')!.value.trim();
      return t ? { value: t } : { error: d.type === 'time' ? 'Pick a time.' : 'Enter a value.' };
    }
    case 'time_range': {
      const a = el('from')!.value, b = el('to')!.value;
      if (!a || !b) return { error: 'Pick both times.' };
      return a === b ? { error: 'The start and end must be different.' } : { value: { from: a, to: b } };
    }
    case 'toggle': return { value: el('v')!.checked };
    case 'list': {
      const items = [...new Set(el('v')!.value.split('\n').map(x => x.trim()).filter(Boolean))];
      return items.length ? { value: items } : { error: 'Enter at least one, one per line.' };
    }
    case 'table': {
      const rows: Record<string, unknown>[] = [];
      for (const r of f.querySelectorAll<HTMLElement>('.trow')) {
        const row: Record<string, unknown> = {};
        let any = false;
        for (const inp of r.querySelectorAll<HTMLInputElement>('[data-col-type]')) {
          const k = inp.name.slice(4);
          const t = inp.value.trim();
          if (t !== '') any = true;
          row[k] = inp.dataset.colType === 'number' ? (t === '' ? null : Number(t)) : t;
        }
        if (!any) continue;
        for (const c of d.columns ?? []) {
          const val = row[c.key];
          if (c.type === 'number' ? !Number.isFinite(val as number) : !val) return { error: `Fill in ${c.label} on every row.` };
        }
        rows.push(row);
      }
      return rows.length ? { value: rows } : { error: 'Add at least one row.' };
    }
  }
}

export interface CardUi { month: string; editing: boolean; draft?: unknown }

/** One setting as a card. `scope` is "global" or a unit id. */
export function settingCard(scope: string, d: SettingDef, view: SettingView | undefined, ui: CardUi): string {
  const id = `set-${scope}-${d.key}`.replace(/[^\w-]/g, '_');
  const head = `<div class="set-top"><h3>${esc(d.label)}</h3>${d.setup ? '<span class="chip">Setup</span>' : ''}${d.perPeriod ? '<span class="chip">Month by month</span>' : ''}${d.agentEditable ? '<span class="chip" title="You can also ask this unit’s agent by mail to change it.">Agent can change</span>' : ''}</div>
    ${d.help ? `<p class="help">${esc(d.help)}</p>` : ''}`;
  const attrs = `class="set" data-set="${esc(scope)}|${esc(d.key)}" id="${id}"`;
  if (d.perPeriod) {
    const p = view?.periods.find(x => x.period === ui.month);
    const prev = view?.periods.find(x => x.period === addMonth(ui.month, -1));
    const isNow = ui.month === bkkToday().slice(0, 7);
    return `<article ${attrs}>${head}
      <div class="stepper"><button class="ib" type="button" data-act="month" data-k="-1" aria-label="Previous month">‹</button><b>${esc(fmtMonth(ui.month))}</b><button class="ib" type="button" data-act="month" data-k="1" aria-label="Next month">›</button>${isNow ? '<span class="chip ok">This month</span>' : ''}</div>
      ${p && !ui.editing ? `<div class="set-now"><strong>${esc(fmtValue(d, p.value))}</strong><button class="btn ghost sm" type="button" data-act="edit">Change</button></div>` : ''}
      ${!p && !ui.editing ? `<div class="empty"><p><b>Nothing set for ${esc(fmtMonth(ui.month))}.</b> It does not carry over from another month.</p>
        <div class="row">${prev ? `<button class="btn primary sm" type="button" data-act="copyprev">Start from ${esc(fmtMonth(addMonth(ui.month, -1)))}</button>` : ''}<button class="btn ghost sm" type="button" data-act="edit">Enter it</button></div></div>` : ''}
      <form class="set-edit" data-period="${esc(ui.month)}" novalidate${ui.editing ? '' : ' hidden'}>
        ${editorHtml(d, ui.draft ?? p?.value ?? null, id + '-v')}
        <p class="err" hidden></p>
        <div class="row"><button class="btn primary" type="submit">Save for ${esc(fmtMonth(ui.month))}</button><button class="btn ghost" type="button" data-act="cancel">Cancel</button></div>
      </form>
    </article>`;
  }
  const cur = view?.current ?? null;
  const today = bkkToday();
  return `<article ${attrs}>${head}
    <div class="set-now">
      ${cur ? `<strong>${esc(fmtValue(d, cur.value))}</strong><span class="since">${cur.effective_from ? `since ${esc(fmtDay(cur.effective_from))}` : 'default'}</span>` : '<strong class="unset">Not set</strong>'}
      <button class="btn ghost sm" type="button" data-act="edit"${d.locked ? ' disabled' : ''}>${cur ? 'Change' : 'Set'}</button>
    </div>
    ${d.locked ? `<p class="note">${esc(d.locked)}</p>` : ''}
    ${(view?.scheduled ?? []).map(s => `<div class="sched"><span>Changes to <b>${esc(fmtValue(d, s.value))}</b> on ${esc(fmtDay(s.effective_from))}</span><button class="btn ghost sm" type="button" data-act="unsched" data-id="${s.id}">Cancel this change</button></div>`).join('')}
    <form class="set-edit" novalidate${ui.editing ? '' : ' hidden'}>
      ${editorHtml(d, cur?.value ?? null, id + '-v')}
      <label class="fld" for="${id}-from">Applies from<input type="date" id="${id}-from" name="from" value="${today}" data-date></label>
      <p class="hint" hidden>Past periods will be worked out again with this value. XP and badges already earned stay.</p>
      <p class="err" hidden></p>
      <div class="row"><button class="btn primary" type="submit">Save</button><button class="btn ghost" type="button" data-act="cancel">Cancel</button></div>
    </form>
    ${view?.history.length ? `<details class="hist"><summary>Earlier values (${view.history.length})</summary><ol>${view.history.map(h => `<li><span>${esc(fmtValue(d, h.value))}</span><span class="since">from ${esc(fmtDay(h.effective_from))}</span></li>`).join('')}</ol></details>` : ''}
  </article>`;
}

export { tableRow };
