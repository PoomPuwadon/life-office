// The admin panel: the one place I enter settings, choose models and manage
// tokens. It uses only the API (shared data client in ../shared/api).

import { Api, ApiError, EventStream, saveMode, savedMode, SignInNeeded, type Mode } from '../shared/api';
import { deviceName, registerServiceWorker, subscribePush } from '../shared/push';
import { esc } from '../shared/schema-form';
import { addMonth, bkkToday, fmtDay, fmtMonth, fmtValue, readEditor, settingCard, tableRow, type CardUi, type SettingDef, type SettingView } from './settings';

type Entry = { provider: string; model: string | null };

let api = new Api(savedMode());
let stream: EventStream | null = null;
const PAGES = ['setup', 'agents', 'models', 'units', 'office', 'spending', 'notify', 'access', 'problems', 'data'] as const;
type Page = (typeof PAGES)[number];

const st = {
  page: 'setup' as Page,
  unit: '',
  cards: new Map<string, CardUi>(),
  defs: new Map<string, SettingDef>(),
  views: new Map<string, SettingView>(),
  drafts: new Map<string, Entry[]>(),
  agentErr: new Map<string, string>(),
  confirm: null as string | null,
  pending: null as string | null,
};
let cache: { state?: any; status?: any; models?: any[] } = {};

const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s);
const iso2day = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');
const usd = (n: number | null | undefined, dp = 2) => (n == null ? '—' : `$${Number(n).toFixed(dp)}`);
const domId = (s: string) => s.replace(/[^\w-]/g, '_');
const joinAnd = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const unitColor = (u: any) => `--c:${esc(u?.color ?? '#888')}`;

/* ---------------- toast, dialog ---------------- */

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(msg: string, bad = false): void {
  const t = $('#toast')!;
  t.textContent = msg;
  t.classList.toggle('bad', bad);
  t.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 3500);
}
let lastFocus: Element | null = null;
function openDialog(html: string): void {
  lastFocus = document.activeElement;
  const d = $('#dlg')!;
  d.innerHTML = html;
  d.hidden = false;
  $('#scrim')!.hidden = false;
  $<HTMLElement>('input,select,button', d)?.focus();
}
function closeDialog(): void {
  $('#dlg')!.hidden = true;
  $('#scrim')!.hidden = true;
  $('#dlg')!.innerHTML = '';
  if (lastFocus instanceof HTMLElement && document.contains(lastFocus)) lastFocus.focus();
}
async function copy(text: string, el?: HTMLElement | null): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast('Copied.'); }
  catch {
    if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); }
    toast('Copying was blocked. The text is selected, so copy it yourself.');
  }
}

const ph = (title: string, lead: string) => `<header class="ph"><h1>${esc(title)}</h1><p>${lead}</p></header>`;

/* ---------------- settings helpers ---------------- */

function cardFor(scope: string, d: SettingDef, view: SettingView | undefined): string {
  const k = `${scope}|${d.key}`;
  st.defs.set(k, d);
  if (view) st.views.set(k, view);
  let ui = st.cards.get(k);
  if (!ui) { ui = { month: bkkToday().slice(0, 7), editing: false }; st.cards.set(k, ui); }
  return settingCard(scope, d, view, ui);
}

async function globals(): Promise<{ defs: SettingDef[]; values: Record<string, SettingView> }> {
  return api.get('/settings');
}
const groupCards = (g: { defs: SettingDef[]; values: Record<string, SettingView> }, group: string) =>
  g.defs.filter(d => d.group === group).map(d => cardFor('global', d, g.values[d.key])).join('');

/* ---------------- pages ---------------- */

async function pgSetup(): Promise<string> {
  const [setup, status] = await Promise.all([api.get('/setup'), api.get('/admin/status')]);
  cache.status = status;
  const groups = [...new Set<string>(setup.items.map((i: any) => i.group))];
  const sp = status.spend;
  const pct = sp.cap_usd ? Math.min(100, Math.round((sp.today_usd / sp.cap_usd) * 100)) : 0;
  const fmt = (i: any) => (i.value == null || i.value === '' ? '' : typeof i.value === 'object' ? JSON.stringify(i.value) : String(i.value));
  return ph('Setup', 'Everything only you can enter, in one list. Nothing personal is typed into the code: until you set something, the part that needs it waits and says why.') + `
  <div class="tiles">
    <a class="tile" href="#spending"><span class="tl">Your PC</span><span class="tv"><span class="chip ${status.runner.online ? 'ok' : ''}"><span class="d"></span>${status.runner.online ? 'Online' : 'Offline'}</span></span><span class="ts">${status.runner.online ? `Last heartbeat ${iso2day(status.runner.last_heartbeat)}` : 'Start the runner on your PC to use it.'}</span></a>
    <a class="tile" href="#spending"><span class="tl">Spent today</span><span class="tv">${usd(sp.today_usd)} <small>of ${sp.cap_usd == null ? 'no cap' : usd(sp.cap_usd)}</small></span><div class="meter"><i style="width:${pct}%"></i></div></a>
    <a class="tile" href="#problems"><span class="tl">Problems</span><span class="tv">${status.problems_open ? `${status.problems_open} open` : 'None'}</span><span class="ts">${status.problems_open ? 'See the problem list.' : 'Nothing is stuck.'}</span></a>
    <div class="tile"><span class="tl">Trips</span><span class="tv">${status.trips.sample ? `${((status.trips.late_ms_p95 ?? 0) / 1000).toFixed(1)} s` : '—'}</span><span class="ts">${status.trips.sample ? `How late arrivals run (95th percentile, last ${status.trips.sample}).` : 'No trips yet.'}</span></div>
  </div>
  <div class="blk">
    <div class="blk-h"><h2 class="h2">Things only you can enter</h2><span class="muted">${setup.done} of ${setup.total} done</span></div>
    <div class="meter"><i style="width:${Math.round((setup.done / Math.max(1, setup.total)) * 100)}%"></i></div>
    <div class="cklist">${groups.map(g => `<h3 class="ckg">${esc(g)}</h3>` + setup.items.filter((i: any) => i.group === g).map((i: any) => `
      <div class="ck"><span class="ckm${i.done ? ' done' : ''}" aria-label="${i.done ? 'Done' : 'To do'}"></span>
        <span><b>${esc(i.label)}</b>${fmt(i) ? `<span class="v">${esc(fmt(i))}</span>` : ''}</span>
        <button class="btn ${i.done ? 'ghost' : 'primary'} sm" type="button" data-go="${esc(i.go)}">${i.done ? 'Change' : 'Set'}</button></div>`).join('')).join('')}</div>
  </div>`;
}

/** Your Claude plan's usage, as the runner last saw it. */
function runnerLimits(r: any): string {
  const pct = (v: unknown) => (typeof v === 'number' ? `${Math.round(v * 100)}%` : null);
  const parts = [pct(r.limits?.five_hour) && `5-hour ${pct(r.limits.five_hour)}`, pct(r.limits?.seven_day) && `7-day ${pct(r.limits.seven_day)}`].filter(Boolean);
  const limited = r.limited_until && Date.parse(r.limited_until) > Date.now() ? ` Limit reached until ${iso2day(r.limited_until)}.` : '';
  return (parts.length ? ` Claude usage: ${parts.join(', ')}.` : '') + limited;
}

const PROVIDER_NAMES: Record<string, string> = { 'claude-local': 'Your PC', 'anthropic-api': 'Anthropic API', 'openai-api': 'OpenAI API', 'google-api': 'Google API', 'openrouter-api': 'OpenRouter' };

function capProblems(agent: any, list: Entry[], models: any[]): string[] {
  const out: string[] = [];
  for (const e of list) {
    if (!e.model) continue;
    const m = models.find(x => x.provider === e.provider && x.model === e.model);
    if (!m) continue;
    for (const n of agent.needs ?? []) if (!m[n]) out.push(`${m.name} can’t ${n === 'images' ? 'read images' : 'use tools'}, and ${agent.name} needs ${n}.`);
  }
  return out;
}

async function pgAgents(): Promise<string> {
  const [state, models, status, g] = await Promise.all([api.get('/state'), api.get('/models'), api.get('/admin/status'), globals()]);
  cache.state = state; cache.models = models.models;
  const ms: any[] = models.models;
  const localOn = !!g.values['local.enabled']?.current?.value;
  const llm = state.agents.filter((a: any) => a.kind === 'llm');
  const details = new Map<string, any>(await Promise.all(state.agents.map(async (a: any) => [a.id, await api.get(`/agents/${encodeURIComponent(a.id)}`)] as const)));
  // "Rests when idle": off keeps the agent at its desk between jobs.
  const restRow = (a: any) => `<label class="sw rest-sw" for="rest-${domId(a.id)}"><input type="checkbox" id="rest-${domId(a.id)}" data-rest data-agent="${esc(a.id)}"${details.get(a.id).agent.rests_when_idle ? ' checked' : ''}><span>Rests when idle</span></label>
      <span class="help">${details.get(a.id).agent.rests_when_idle ? 'Goes to the lounge or the gym between jobs, and is called back.' : 'Waits at its desk between jobs and starts at once.'}</span>`;
  // With the fake provider (demo, local development) no real key is needed.
  const keySet = (p: string) => status.fake || p === 'claude-local' || !!status.providers.find((x: any) => x.id === p)?.key_set;
  const missing = llm.filter((a: any) => !details.get(a.id).providers.some((p: any) => p.available));
  const apiModels = ms.filter(m => m.provider !== 'claude-local' && !m.retired_at);
  const units = new Map(state.units.map((u: any) => [u.id, u]));

  const card = (a: any) => {
    const u: any = units.get(a.unit);
    const s = a.attention === 'error' ? ['bad', 'Error'] : a.attention === 'needs_you' ? ['warn', 'Needs you'] : a.state === 'working' ? ['ok', 'Working'] : ['rest', 'Resting'];
    const placeLabel = (id: string) => state.places.find((p: any) => p.id === id)?.label ?? id;
    const where = a.location.trip ? `Walking to ${placeLabel(a.location.trip.to)}` : `${a.state === 'working' ? 'At' : 'Resting at'} ${placeLabel(a.location.place)}`;
    const head = `<header class="ag-h"><span class="chip ${s[0]}"><span class="d"></span>${s[1]}</span><h3>${esc(a.name)}</h3><span class="ut" style="${unitColor(u)}">${esc(u?.name ?? a.unit)}</span></header>`;
    const id = `ag-${domId(a.id)}`;
    if (a.kind !== 'llm') return `<article class="agent" id="${id}">${head}<p class="meta">${esc(where)} · Script, no model calls</p><p class="meta">${restRow(a)}</p></article>`;
    const d = details.get(a.id);
    const saved: Entry[] = d.providers.map((p: any) => ({ provider: p.provider, model: p.model }));
    const draft = st.drafts.get(a.id) ?? saved.map(e => ({ ...e }));
    st.drafts.set(a.id, draft);
    const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
    const errs = capProblems(a, draft, ms);
    const usable = draft.some(e => e.model && (e.provider !== 'claude-local' || localOn) && keySet(e.provider) && ms.some(m => m.provider === e.provider && m.model === e.model && !m.retired_at));
    const avail = Object.keys(PROVIDER_NAMES).filter(p => !draft.some(e => e.provider === p));
    const rows = draft.map((e, i) => {
      const choices = ms.filter(m => m.provider === e.provider && (!m.retired_at || m.model === e.model));
      const off = e.provider === 'claude-local' && !localOn;
      let note = '';
      if (off) note = '<span class="pnote">Skipped while “Use your PC first” is off. The model you pick is kept for then.</span>';
      else if (!keySet(e.provider)) note = '<span class="pnote bad">Skipped: its API key is not set. See Spending.</span>';
      else if (!e.model && choices.length) note = '<span class="pnote">Skipped until you choose a model.</span>';
      return `<li class="prow${off ? ' off' : ''}"><span class="ord">${i + 1}</span>
        <span class="pn"><b>${esc(PROVIDER_NAMES[e.provider] ?? e.provider)}</b><span class="mono muted">${esc(e.provider)}</span></span>
        ${choices.length ? `<select data-model data-agent="${esc(a.id)}" data-i="${i}" aria-label="Model for ${esc(PROVIDER_NAMES[e.provider])}"><option value="">Choose a model…</option>${choices.map(m => `<option value="${esc(m.model)}"${m.model === e.model ? ' selected' : ''}>${esc(m.name)}${m.retired_at ? ' (retired)' : ''}</option>`).join('')}</select>`
          : '<span class="nomodel muted">No models listed for this provider. Add one on the Models page.</span>'}
        <span class="pb"><button class="ib" type="button" data-act="pup" data-agent="${esc(a.id)}" data-i="${i}" aria-label="Try earlier"${i === 0 ? ' disabled' : ''}>↑</button><button class="ib" type="button" data-act="pdown" data-agent="${esc(a.id)}" data-i="${i}" aria-label="Try later"${i === draft.length - 1 ? ' disabled' : ''}>↓</button><button class="ib" type="button" data-act="prm" data-agent="${esc(a.id)}" data-i="${i}" aria-label="Remove">×</button></span>
        ${note}</li>`;
    }).join('');
    const err = st.agentErr.get(a.id);
    return `<article class="agent" id="${id}">${head}
      <p class="meta">${esc(where)}${a.needs?.length ? ` · Needs ${a.needs.map((n: string) => `<span class="chip">${n === 'images' ? 'Images' : 'Tools'}</span>`).join(' ')}` : ''} · Role in <span class="mono">${esc(d.agent.file)}</span></p>
      <p class="meta">${restRow(a)}</p>
      <h4 class="h2">Tries these in order</h4>
      <ol class="prov">${rows || '<li class="muted">No providers. Add one below.</li>'}</ol>
      ${avail.length ? `<label class="fld" style="max-width:300px">Add a provider<select data-addprov data-agent="${esc(a.id)}"><option value="">Choose…</option>${avail.map(p => `<option value="${p}">${esc(PROVIDER_NAMES[p])}</option>`).join('')}</select></label>` : ''}
      ${errs.map(e => `<p class="err">${esc(e)} Choose another model before saving.</p>`).join('')}
      ${err ? `<p class="err">${esc(err)}</p>` : ''}
      ${!usable ? '<p class="warnline">Nothing in this list can run right now, so its jobs wait and a notice says why.</p>' : ''}
      <footer class="ag-f"><span class="muted">${dirty ? 'Unsaved changes' : 'Saved. Applies from the next job.'}</span>
        <div class="row">${dirty ? `<button class="btn ghost sm" type="button" data-act="prevert" data-agent="${esc(a.id)}">Undo</button>` : ''}<button class="btn primary sm" type="button" data-act="psave" data-agent="${esc(a.id)}"${!dirty || errs.length ? ' disabled' : ''}>Save</button></div></footer>
    </article>`;
  };

  return ph('Agents and models', 'Choose the providers each agent tries, in order, and the model for each. Nothing is chosen for you. A model that lacks something an agent needs, such as reading images, can’t be saved.')
    + (missing.length
      ? `<div class="callout warn"><p><b>${missing.length === 1 ? '1 agent has' : `${missing.length} agents have`} nothing it can run on.</b> ${esc(joinAnd(missing.map((a: any) => a.name)))} ${missing.length === 1 ? 'has' : 'have'} no model it can use now. Their jobs wait, and the app shows a notice, until you choose one.</p>
        ${apiModels.length ? `<div class="bulk"><label class="fld">Give each of them<select id="bulk">${apiModels.map(m => `<option value="${esc(m.provider)}|${esc(m.model)}">${esc(m.name)} · ${esc(PROVIDER_NAMES[m.provider])}</option>`).join('')}</select></label><button class="btn primary" type="button" data-act="bulk">Apply and save</button></div>` : ''}</div>`
      : '<div class="callout ok"><p><b>Every agent has a model it can run on.</b></p></div>')
    + `<div class="cards">${state.agents.map(card).join('')}</div>
      <p class="note">Missing a model? <a href="#models">Add it on the Models page</a>.</p>`;
}

async function pgModels(): Promise<string> {
  const [models, state] = await Promise.all([api.get('/models'), api.get('/state')]);
  cache.models = models.models; cache.state = state;
  const names = new Map(state.agents.map((a: any) => [a.id, a.name]));
  const yn = (b: boolean) => (b ? '<span class="chip ok">Yes</span>' : '<span class="chip bad">No</span>');
  const price = (m: any, v: number | null) => (m.provider === 'claude-local' ? '<span class="muted">Subscription</span>' : v == null ? '—' : `$${Number(v).toFixed(2)}`);
  const rows = Object.keys(PROVIDER_NAMES).map(p => {
    const list = models.models.filter((m: any) => m.provider === p);
    return `<tr class="gr"><th colspan="7">${esc(PROVIDER_NAMES[p])} <span class="mono muted">${esc(p)}</span></th></tr>` + (list.length ? list.map((m: any) => {
      const used = m.used_by.map((id: string) => names.get(id) ?? id);
      const k = m.id;
      const confirm = st.confirm === `model:${k}` ? `<tr><td colspan="7"><div class="confirm">${used.length
        ? `<span>${esc(joinAnd(used))} ${used.length === 1 ? 'uses' : 'use'} this model. Choose another model for ${used.length === 1 ? 'it' : 'them'} first.</span><span class="row"><a class="btn ghost sm" href="#agents">Agents and models</a><button class="btn ghost sm" type="button" data-act="unconfirm">OK</button></span>`
        : `<span>Retire ${esc(m.name)}? It disappears from the choices. Past spend keeps its record, and you can restore it.</span><span class="row"><button class="btn danger sm" type="button" data-act="mretireyes" data-id="${esc(k)}">Retire</button><button class="btn ghost sm" type="button" data-act="unconfirm">Keep it</button></span>`}</div></td></tr>` : '';
      return `<tr${m.retired_at ? ' class="retired"' : ''}><td>${esc(m.name)}${m.retired_at ? ' <span class="chip">Retired</span>' : ''}<span class="sub mono">${esc(m.model)}</span>${m.note ? `<span class="sub">${esc(m.note)}</span>` : ''}${m.long_prompt_tokens ? `<span class="sub">Above ${Number(m.long_prompt_tokens).toLocaleString()} prompt tokens: ${usd(m.long_input_usd_per_m)} / ${usd(m.long_output_usd_per_m)}</span>` : ''}</td>
        <td>${yn(m.images)}</td><td>${yn(m.tools)}</td><td class="num">${price(m, m.input_usd_per_m)}</td><td class="num">${price(m, m.output_usd_per_m)}</td>
        <td>${used.length ? esc(used.join(', ')) : '<span class="muted">Nobody</span>'}</td>
        <td><div class="acts">${m.retired_at ? `<button class="btn ghost sm" type="button" data-act="mrestore" data-id="${esc(k)}">Restore</button>`
          : `<button class="btn ghost sm" type="button" data-act="medit" data-id="${esc(k)}">Edit</button><button class="btn ghost sm" type="button" data-act="mtry" data-id="${esc(k)}">Try it</button><button class="btn ghost sm" type="button" data-act="mretire" data-id="${esc(k)}">Retire</button>`}</div></td></tr>${confirm}`;
    }).join('') : '<tr><td colspan="7" class="muted">No models yet. Add one to use this provider.</td></tr>');
  }).join('');
  return ph('Models', 'The models agents can choose from. Add one when a provider releases it, and keep prices current so the daily cap is estimated correctly. Providers come with the code; the models are yours.') + `
    <div class="blk"><div class="blk-h"><h2 class="h2">${models.models.filter((m: any) => !m.retired_at).length} models</h2><button class="btn primary sm" type="button" data-act="madd">Add a model</button></div>
    <div class="tw"><table><thead><tr><th>Model</th><th>Images</th><th>Tools</th><th class="num">Input</th><th class="num">Output</th><th>Used by</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">Prices are US dollars per million tokens. A price change applies to new calls only; past spend keeps the price it was charged at.</p>
    <p class="note">“Try it” sends one tiny request to check the model ID works. It costs well under a cent and counts toward today’s spend.</p></div>`;
}

function modelDialog(m: any | null): void {
  const v = m ?? { provider: 'anthropic-api', model: '', name: '', images: true, tools: true, input_usd_per_m: '', output_usd_per_m: '', note: '' };
  openDialog(`<h2 id="dlg-t">${m ? `Edit ${esc(m.name)}` : 'Add a model'}</h2>
    <form id="model-form" data-id="${m ? esc(m.id) : ''}" novalidate>
      <label class="fld" for="mf-p">Provider<select id="mf-p" name="mp"${m ? ' disabled' : ''}>${Object.entries(PROVIDER_NAMES).map(([id, n]) => `<option value="${id}"${id === v.provider ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <label class="fld" for="mf-id">Model ID<input id="mf-id" name="mid" class="mono" value="${esc(v.model)}" autocomplete="off" spellcheck="false"${m ? ' disabled' : ''}></label>
      <p class="help">Exactly as the provider names it, for example claude-sonnet-5-5. For your PC, a name Claude Code accepts, such as sonnet.</p>
      <label class="fld" for="mf-name">Name shown here<input id="mf-name" name="mname" value="${esc(v.name)}" autocomplete="off"></label>
      <label class="sw" for="mf-img"><input type="checkbox" id="mf-img" name="images"${v.images ? ' checked' : ''}><span>Can read images</span></label>
      <label class="sw" for="mf-tools"><input type="checkbox" id="mf-tools" name="tools"${v.tools ? ' checked' : ''}><span>Can use tools</span></label>
      <div id="mf-prices" class="blk"${v.provider === 'claude-local' ? ' hidden' : ''}>
        <div class="pair"><label class="fld" for="mf-in">Input, $ per million tokens<input type="number" id="mf-in" name="inp" min="0" step="0.01" inputmode="decimal" value="${esc(v.input_usd_per_m ?? '')}"></label>
        <label class="fld" for="mf-out">Output, $ per million tokens<input type="number" id="mf-out" name="out" min="0" step="0.01" inputmode="decimal" value="${esc(v.output_usd_per_m ?? '')}"></label></div>
        <details><summary class="help">Higher price for long prompts (optional)</summary><div class="pair" style="margin-top:8px">
          <label class="fld" for="mf-lt">Above this many prompt tokens<input type="number" id="mf-lt" name="lt" min="1" step="1" value="${esc(v.long_prompt_tokens ?? '')}"></label>
          <label class="fld" for="mf-li">Input, $ per million<input type="number" id="mf-li" name="li" min="0" step="0.01" value="${esc(v.long_input_usd_per_m ?? '')}"></label>
          <label class="fld" for="mf-lo">Output, $ per million<input type="number" id="mf-lo" name="lo" min="0" step="0.01" value="${esc(v.long_output_usd_per_m ?? '')}"></label></div></details>
      </div>
      <label class="fld" for="mf-note">Note (optional)<input id="mf-note" name="note" value="${esc(v.note ?? '')}" autocomplete="off"></label>
      <p class="err" hidden></p>
      <div class="row"><button class="btn primary" type="submit">${m ? 'Save changes' : 'Add model'}</button><button class="btn ghost" type="button" data-act="dlgclose">Cancel</button></div>
    </form>`);
}

async function pgUnits(): Promise<string> {
  const [{ units }, state, streaks] = await Promise.all([api.get('/units'), api.get('/state'), api.get('/streaks')]);
  cache.state = state;
  if (!st.unit || !units.some((u: any) => u.id === st.unit)) st.unit = units.find((u: any) => !u.is_hq && u.has_tray)?.id ?? units[0].id;
  const u = units.find((x: any) => x.id === st.unit);
  const btn = (x: any) => `<button class="uc" type="button" data-unit="${esc(x.id)}" aria-pressed="${x.id === st.unit}" style="${unitColor(x)}">${esc(x.name)}</button>`;
  const top = units.filter((x: any) => !x.parent);
  const chooser = `<div class="uchoose">${top.map((x: any) => {
    const kids = units.filter((k: any) => k.parent === x.id);
    return kids.length && !x.has_tray ? `<div class="ugroup"><span class="ugl">${esc(x.name)}</span>${kids.map(btn).join('')}</div>` : btn(x) + kids.map(btn).join('');
  }).join('')}</div>`;
  const s = await api.get(`/units/${u.id}/settings`);
  let settingsHtml = s.defs.map((d: SettingDef) => cardFor(u.id, d, s.values[d.key])).join('');
  if (u.is_hq) settingsHtml = groupCards(await globals(), 'brief') + settingsHtml;
  if (!settingsHtml) settingsHtml = u.has_tray
    ? `<div class="empty"><p><b>Nothing to set yet.</b> This unit has no settings of its own.</p></div>`
    : `<div class="empty"><p><b>${esc(u.name)} only groups other units.</b> It has no agent, tray or settings.</p></div>`;
  const kinds = Object.entries(u.mail_kinds ?? {}) as [string, { urgency: string; push?: string }][];
  const unitStreaks = streaks.units.find((x: any) => x.unit === u.id);
  const parent = u.parent ? units.find((x: any) => x.id === u.parent) : null;
  return ph('Units', 'Each unit’s own settings. The list comes from the unit folders, so a new folder appears here with no change to the panel.') + chooser + `
    <div class="uhead" style="${unitColor(u)}"><h2>${esc(u.name)}</h2>
      <div class="row">${parent ? `<span class="chip">Part of ${esc(parent.name)}</span>` : ''}${!u.has_tray ? '<span class="chip">Group only</span>' : ''}</div>
      <p>${esc(u.description)}</p>
      <p class="meta">${u.agents.length ? `Agents: ${u.agents.map((a: any) => `<a href="#agents" data-go="agents:${esc(a.id)}">${esc(a.name)}</a>`).join(', ')}` : 'No agents'} · Folder <span class="mono">${esc(u.folder)}</span></p></div>
    <div class="blk"><h2 class="h2">Settings</h2>${settingsHtml}</div>
    ${kinds.length ? `<div class="blk"><h2 class="h2">Mail it sends</h2><div class="tw"><table><thead><tr><th>Kind</th><th>Urgency</th><th>Push</th></tr></thead><tbody>${kinds.map(([k, v]) =>
      `<tr><td>${esc(k.replace(/_/g, ' '))}</td><td><span class="chip${v.urgency === 'urgent' ? ' bad' : v.urgency === 'normal' ? ' warn' : ''}">${esc(v.urgency)}</span></td><td class="muted">${v.urgency === 'urgent' ? 'At once' : v.push === 'routine' ? 'Routine push' : v.urgency === 'low' ? 'Never' : 'In the next routine push'}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="blk"><h2 class="h2">Streaks</h2>${unitStreaks?.streaks.length ? `<div class="tw"><table><thead><tr><th>Streak</th><th>Period</th><th class="num">Current</th><th class="num">Best</th></tr></thead><tbody>${unitStreaks.streaks.map((x: any) => `<tr><td>${esc(x.name)}${x.at_risk ? ' <span class="chip warn">At risk</span>' : ''}</td><td>${esc(x.period)}</td><td class="num">${x.current}</td><td class="num">${x.best}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">This unit declares no streaks.</p>'}</div>
    <p class="note">The description, mail urgency and streaks live in the unit’s folder. Change them there.</p>`;
}

async function pgOffice(): Promise<string> {
  const [g, state] = await Promise.all([globals(), api.get('/state')]);
  const rests = state.places.filter((p: any) => p.kind === 'rest');
  return ph('Office', 'How mail and agents move: how many carriers there are, how long each trip and walk takes, when waiting becomes a problem, and the language agents write in.') + `
    <div class="blk"><h2 class="h2">Settings</h2>${groupCards(g, 'office')}</div>
    <div class="blk"><h2 class="h2">Rest places</h2><div class="rows">${rests.map((p: any) => `<div class="rw"><span><b>${esc(p.label)}</b></span><span class="mono muted">${esc(p.id)}</span></div>`).join('')}</div>
      <p class="note">Idle agents go to whichever has fewer agents. Add a rest place with one line in <span class="mono">config/places.yaml</span>.</p></div>`;
}

function chart(days: { day: string; cost: number }[], cap: number | null): string {
  const W = 560, H = 176, L = 34, R = 10, T = 14, B = 24;
  const max = Math.max(cap ? cap * 1.25 : 0, ...days.map(d => d.cost * 1.1), 0.5);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const bw = (W - L - R) / days.length;
  const step = max > 10 ? 5 : max > 2 ? 1 : max > 0.5 ? 0.25 : 0.1;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Spend per day for the last ${days.length} days">`;
  for (let t = 0; t <= max + 1e-9; t += step) s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="ax" x="${L - 6}" y="${(y(t) + 3).toFixed(1)}" text-anchor="end">$${t < 1 ? t.toFixed(2) : t}</text>`;
  days.forEach((d, i) => {
    const x = L + i * bw + bw * 0.18, w = bw * 0.64, top = y(d.cost), h = H - B - top;
    const cls = cap && d.cost >= cap ? 'b hit' : i === days.length - 1 ? 'b today' : 'b';
    if (h > 0.5) s += `<rect class="${cls}" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${fmtDay(d.day)}: ${usd(d.cost, 4)}</title></rect>`;
    if (i % 3 === 1 || i === days.length - 1) s += `<text class="ax" x="${(x + w / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle">${fmtDay(d.day).split(' ').slice(0, 2).join(' ')}</text>`;
  });
  if (cap) s += `<line class="capl" x1="${L}" x2="${W - R}" y1="${y(cap).toFixed(1)}" y2="${y(cap).toFixed(1)}"/><text class="ax capt" x="${W - R}" y="${(y(cap) - 5).toFixed(1)}" text-anchor="end">Cap ${usd(cap)}</text>`;
  return s + '</svg>';
}

async function pgSpending(): Promise<string> {
  const today = bkkToday();
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 13 * 86400_000).toISOString().slice(0, 10);
  const [status, byDay, byModel, g] = await Promise.all([
    api.get('/admin/status'), api.get(`/usage?by=day&from=${from}`), api.get(`/usage?by=model&from=${today.slice(0, 7)}-01`), globals(),
  ]);
  const days = Array.from({ length: 14 }, (_, i) => {
    const day = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86400_000).toISOString().slice(0, 10);
    return { day, cost: byDay.rows.find((r: any) => r.key === day)?.cost_usd ?? 0 };
  });
  const sp = status.spend;
  const pct = sp.cap_usd ? Math.min(100, Math.round((sp.today_usd / sp.cap_usd) * 100)) : 0;
  const secrets = [
    ...status.providers.filter((p: any) => p.key).map((p: any) => ({ name: p.name, secret: p.key, set: p.key_set })),
    ...(status.services ?? []).map((s: any) => ({ name: `${s.service.charAt(0).toUpperCase()}${s.service.slice(1)}, for ${s.unit_name}`, secret: s.secret, set: s.set })),
    { name: 'Push keys', secret: 'VAPID_PRIVATE_KEY', set: status.secrets.VAPID_PRIVATE_KEY && status.secrets.VAPID_PUBLIC_KEY },
  ];
  const models = cache.models ?? (await api.get('/models')).models;
  const modelName = (k: string) => models.find((m: any) => `${m.provider}:${m.model}` === k)?.name ?? k;
  return ph('Spending', 'Paid model calls, the daily cap that stops them, your PC, and which API keys are set.') + `
    <div class="tiles">
      <div class="tile"><span class="tl">Today</span><span class="tv">${usd(sp.today_usd, 4)} <small>of ${sp.cap_usd == null ? 'no cap' : usd(sp.cap_usd)}</small></span><div class="meter"><i style="width:${pct}%"></i></div><span class="ts">Resets at midnight, Bangkok time.</span></div>
      <div class="tile"><span class="tl">This month</span><span class="tv">${usd(sp.month_usd, 4)}</span><span class="ts">Estimated from the token counts each provider returns.</span></div>
    </div>
    <div class="blk"><h2 class="h2">Last 14 days</h2><figure class="chart">${chart(days, sp.cap_usd)}</figure></div>
    <div class="blk"><h2 class="h2">This month by model</h2>${byModel.rows.length ? `<div class="tw"><table><thead><tr><th>Model</th><th class="num">Calls</th><th class="num">Tokens in</th><th class="num">Tokens out</th><th class="num">Cost</th></tr></thead><tbody>
      ${byModel.rows.map((r: any) => `<tr><td>${esc(modelName(r.key))}</td><td class="num">${r.calls}</td><td class="num">${Number(r.input_tokens ?? 0).toLocaleString()}</td><td class="num">${Number(r.output_tokens ?? 0).toLocaleString()}</td><td class="num">${usd(r.cost_usd, 4)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="note">No paid calls this month.</p>'}</div>
    <div class="blk"><h2 class="h2">Cap and your PC</h2>
      <div class="rows"><div class="rw"><span><b>Local runner</b><span class="sub">${status.runner.online ? `Online. Last heartbeat ${iso2day(status.runner.last_heartbeat)}.${runnerLimits(status.runner)}` : 'No heartbeat. It sends one every 30 seconds while the runner is on.'}</span></span><span class="chip ${status.runner.online ? 'ok' : ''}"><span class="d"></span>${status.runner.online ? 'Online' : 'Offline'}</span></div></div>
      ${groupCards(g, 'spending')}</div>
    <div class="blk"><h2 class="h2">API keys</h2><div class="rows">${secrets.map((k, i) => `<div class="rw"><span><b>${esc(k.name)}</b><span class="sub mono">${esc(k.secret)}</span></span>
      <span class="row">${k.set ? '<span class="chip ok">Set</span>' : `<span class="chip warn">Not set</span><button class="btn ghost sm" type="button" data-copy="npx wrangler secret put ${esc(k.secret)} -c wrangler.jsonc" data-target="cmd-${i}">Copy command</button>`}</span>
      ${k.set ? '' : `<span class="code"><code id="cmd-${i}">npx wrangler secret put ${esc(k.secret)} -c wrangler.jsonc</code></span>`}</div>`).join('')}</div>
      <p class="note">Keys are Worker secrets. This panel only shows whether each one is set. It never shows, stores or sends a key.</p>
      ${status.fake ? '<p class="warnline">Every model call here goes to the fake provider (demo or local development), so no key is used and nothing is charged.</p>' : ''}</div>`;
}

async function pgNotify(): Promise<string> {
  const [g, devices, log, { units }] = await Promise.all([globals(), api.get('/push/devices'), api.get('/push/log'), api.get('/units')]);
  const routine = units.flatMap((u: any) => Object.entries(u.mail_kinds ?? {}).filter(([, v]: any) => v.push === 'routine').map(([k]) => `${k.replace(/_/g, ' ')} (${u.name})`));
  return ph('Notifications', 'When your phone gets a push, quiet hours, and the devices that receive them.') + `
    <div class="blk"><h2 class="h2">What pushes</h2><div class="rows"><ul class="rules">
      <li><span class="chip bad">Urgent</span><span>As soon as it is delivered to your tray.</span></li>
      <li><span class="chip warn">Normal</span><span>Never on its own. At most two routine pushes a day list what is waiting${routine.length ? `: when the ${esc(joinAnd(routine))} arrives` : ''}.</span></li>
      <li><span class="chip">Low</span><span>Never.</span></li>
      <li><span class="chip bad">Notice</span><span>System notices, such as the spend cap being reached, push at once.</span></li>
    </ul></div><p class="note">Each unit sets the urgency of the mail it sends, in its folder. See Units.</p></div>
    <div class="blk"><h2 class="h2">Quiet hours</h2>${groupCards(g, 'notify')}</div>
    <div class="blk" id="devices"><div class="blk-h"><h2 class="h2">Devices</h2><span class="row"><button class="btn ghost sm" type="button" data-act="subscribe"${api.mode === 'demo' ? ' disabled' : ''}>Add this device</button><button class="btn ghost sm" type="button" data-act="testpush"${devices.devices.length && api.mode === 'live' ? '' : ' disabled'}>Send a test push</button></span></div>
      ${devices.devices.length ? `<div class="rows">${devices.devices.map((d: any) => `<div class="rw"><span><b>${esc(d.name)}</b><span class="sub">Added ${iso2day(d.created_at)} · Last delivered ${iso2day(d.last_ok_at)}${d.failures ? ` · ${d.failures} failures` : ''} · ${esc(d.service)}</span></span><button class="btn ghost sm" type="button" data-act="rmdevice" data-id="${esc(d.id)}">Remove</button></div>`).join('')}</div>`
        : '<div class="empty"><p><b>No device gets pushes.</b> Install the app on your phone from Chrome, open this page there, and add it.</p></div>'}</div>
    <div class="blk"><h2 class="h2">Recent pushes</h2>${log.pushes.length ? `<div class="rows">${log.pushes.map((p: any) => `<div class="rw"><span><b>${esc(p.message)}</b><span class="sub">${iso2day(p.at)} · ${p.delivered} device${p.delivered === 1 ? '' : 's'}</span></span><span class="chip${p.kind === 'notice' || p.kind === 'urgent' ? ' bad' : ''}">${esc(p.kind)}</span></div>`).join('')}</div>` : '<p class="note">No pushes yet.</p>'}</div>`;
}

async function pgAccess(): Promise<string> {
  const [status, tokens] = await Promise.all([api.get('/admin/status'), api.get('/admin/tokens')]);
  const kindName: Record<string, string> = { runner: 'Runner on your PC', bridge: 'Phone bridge', mcp: 'MCP client' };
  return ph('Access', 'Who can reach the app, and the tokens your machines use.') + `
    <div class="blk"><h2 class="h2">Your login</h2><div class="rows"><div class="rw"><span><b>Cloudflare Access</b><span class="sub">${status.identity ? `Signed in as ${esc(status.identity)}.` : 'Signed in.'} This panel and the app are behind it. When the session ends, the app asks you to sign in again.</span></span><span class="chip ok">Signed in</span></div></div></div>
    <div class="blk"><div class="blk-h"><h2 class="h2">Machine tokens</h2><button class="btn primary sm" type="button" data-act="newtoken"${api.mode === 'demo' ? ' disabled' : ''}>Create a token</button></div>
      <p class="help">Your PC’s runner, the phone bridge and MCP clients don’t use the login. Each sends one of these tokens. A token is shown once when you create it; the app keeps only a hash of it.</p>
      ${tokens.tokens.length ? `<div class="rows">${tokens.tokens.map((t: any) => `<div class="rw"><span><b>${esc(t.name)}</b><span class="sub">${esc(kindName[t.kind] ?? t.kind)} · Created ${iso2day(t.created_at)} · Last used ${iso2day(t.last_used_at)}</span></span>
        <button class="btn ghost sm" type="button" data-act="revoke" data-id="${esc(t.id)}">Revoke</button>
        ${st.confirm === `tok:${t.id}` ? `<div class="confirm"><span>Revoke ${esc(t.name)}? Anything using it stops working until you give it a new token.</span><span class="row"><button class="btn danger sm" type="button" data-act="revokeyes" data-id="${esc(t.id)}">Revoke</button><button class="btn ghost sm" type="button" data-act="unconfirm">Keep it</button></span></div>` : ''}</div>`).join('')}</div>`
        : '<div class="empty"><p><b>No machine tokens.</b> Create one when you set up the runner or the phone bridge.</p></div>'}
      <p class="note">Machines reach the app at a second address that is not behind the login: <span class="mono">${esc(status.machine_url ?? 'set MACHINE_URL in wrangler.jsonc after the first deploy')}</span></p></div>
    <div class="blk"><div class="blk-h"><h2 class="h2">Slip upload from your phone</h2><span class="chip">Phase 2</span></div>
      <div class="rows"><ol class="steps">
        <li><span>In the Cloudflare dashboard, create an R2 API token that can only read and write the <span class="mono">life-office-slips</span> bucket.</span></li>
        <li><span>Enter it in the folder-sync app on your phone, pointed at your K PLUS slip folder.</span></li>
        <li><span>New slips land in the bucket and Finance reads them. That token can’t reach anything else.</span></li>
      </ol></div></div>`;
}

async function pgProblems(): Promise<string> {
  const [{ problems }, { notices }] = await Promise.all([api.get('/problems'), api.get('/notices')]);
  const sev = (k: string) => (k === 'job_failed' || k.endsWith('_failed') ? 'bad' : 'warn');
  return ph('Problems', 'Failed jobs, mail that waited too long, and anything else that is stuck. Every client shows this list.') +
    (problems.length ? `<div class="blk">${problems.map((p: any) => `<article class="prob" style="--sev:var(--${sev(p.kind)})"><div class="prob-h"><b>${esc(p.message)}</b><span class="muted">${iso2day(p.created_at)}</span></div>
      <p class="meta">${esc(p.kind.replace(/_/g, ' '))}${p.unit_id ? ` · ${esc(p.unit_id)}` : ''}</p>
      <div class="row">${p.kind === 'job_failed' ? `<button class="btn primary sm" type="button" data-act="retry" data-id="${esc(p.id)}">Retry the job</button>` : ''}<button class="btn ghost sm" type="button" data-act="resolve" data-id="${esc(p.id)}">Mark resolved</button></div></article>`).join('')}</div>`
      : '<div class="empty"><p><b>No open problems.</b> Nothing is stuck.</p></div>') +
    `<div class="blk"><h2 class="h2">System notices</h2>${notices.length ? `<div class="rows">${notices.map((n: any) => `<div class="rw"><span><b>${esc(n.message)}</b><span class="sub">${iso2day(n.created_at)}</span></span>${n.kind === 'spend_cap' ? '<a class="btn ghost sm" href="#spending">Raise the cap</a>' : n.kind.startsWith('no_model:') ? '<a class="btn ghost sm" href="#agents">Choose a model</a>' : ''}</div>`).join('')}</div>`
      : '<div class="empty"><p><b>No system notices.</b> A notice shows here and on every screen at once, for example when the daily spend cap is reached.</p></div>'}</div>`;
}

function changeText(c: any): [string, string, string] {
  const d = c.data;
  if (c.type === 'setting.changed') {
    const where = c.unit ?? (String(d.scope).startsWith('agent:') ? 'Agents' : 'Office');
    const v = (x: unknown) => (x == null ? 'nothing' : typeof x === 'object' ? JSON.stringify(x) : String(x));
    const change = d.cancelled !== undefined ? `cancelled the change to ${v(d.cancelled)}` : `${v(d.old)} → ${v(d.new)}`;
    return [where, d.label ?? d.key, `${change}${d.period ? ` (for ${fmtMonth(d.period)})` : d.effective_from ? ` from ${fmtDay(d.effective_from)}` : ''}`];
  }
  if (c.type.startsWith('model.')) return ['Models', d.name ?? d.id, c.type.slice(6)];
  if (c.type.startsWith('token.')) return ['Access', d.name ?? '', `token ${c.type.slice(6)}`];
  return ['', c.type, ''];
}

async function pgData(): Promise<string> {
  const [{ changes }, status, { buckets }] = await Promise.all([api.get('/changes'), api.get('/admin/status'), api.get('/buckets')]);
  return ph('Data', 'Every settings change, backups, upload buckets, the units found in folders, and the demo sandbox.') + `
    <div class="blk"><h2 class="h2">Settings changes</h2>${changes.length ? `<div class="tw"><table><thead><tr><th>When</th><th>Where</th><th>What</th><th>Change</th></tr></thead><tbody>
      ${changes.map((c: any) => { const [w, what, ch] = changeText(c); return `<tr><td style="white-space:nowrap">${iso2day(c.at)}</td><td>${esc(w)}</td><td>${esc(what)}</td><td>${esc(ch)}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="note">No changes yet.</p>'}</div>
    <div class="blk"><h2 class="h2">Backup</h2><div class="rows"><div class="rw"><span><b>Export everything</b><span class="sub">Every table of the ${api.mode === 'demo' ? 'demo sandbox' : 'live database'} as one file. Copy the R2 buckets with the commands in the README.</span></span><a class="btn ghost sm" href="${api.base}/export" download>Export</a></div></div></div>
    ${buckets.length ? `<div class="blk"><h2 class="h2">Upload buckets</h2><div class="rows">
      ${buckets.map((b: any) => `<div class="rw"><span><b>${esc(b.input)}</b><span class="sub"><span class="mono">${esc(b.bucket_name)}</span>, read by ${esc(b.units.map((id: string) => status.registry.units.find((u: any) => u.id === id)?.name ?? id).join(', ') || 'no unit')}.${b.bound ? '' : ' Not bound in wrangler.jsonc.'} New objects are read as they arrive; this reads anything that was missed.</span></span><button class="btn ghost sm" type="button" data-act="scan" data-id="${esc(b.input)}"${b.bound ? '' : ' disabled'}>Check now</button></div>`).join('')}</div></div>` : ''}
    <div class="blk"><h2 class="h2">Units found in folders</h2><div class="tw"><table><thead><tr><th>Unit</th><th>Folder</th><th class="num">Agents</th></tr></thead><tbody>
      ${status.registry.units.map((u: any) => `<tr><td>${esc(u.name)}</td><td class="mono">${esc(u.folder)}</td><td class="num">${u.agents}</td></tr>`).join('')}</tbody></table></div>
      <p class="note">Synced ${iso2day(status.registry.synced_at)}. To add a unit, copy <span class="mono">departments/_template/</span>, run <span class="mono">npm run gen</span> and deploy.</p></div>
    <div class="blk"><h2 class="h2">Demo sandbox</h2><div class="rows"><div class="rw"><span><b>Reset demo data</b><span class="sub">Wipes the demo sandbox and restarts its scripted scenario. Live data is never touched.</span></span><button class="btn ghost sm" type="button" data-act="demoreset">Reset</button>
      ${st.confirm === 'demo' ? '<div class="confirm"><span>Reset the demo sandbox now?</span><span class="row"><button class="btn danger sm" type="button" data-act="demoyes">Reset demo</button><button class="btn ghost sm" type="button" data-act="unconfirm">Keep it</button></span></div>' : ''}</div></div></div>`;
}

const RENDER: Record<Page, () => Promise<string>> = {
  setup: pgSetup, agents: pgAgents, models: pgModels, units: pgUnits, office: pgOffice,
  spending: pgSpending, notify: pgNotify, access: pgAccess, problems: pgProblems, data: pgData,
};

/* ---------------- rendering ---------------- */

async function counts(): Promise<void> {
  try {
    const [setup, state] = await Promise.all([api.get('/setup'), api.get('/state')]);
    const todo = setup.items.filter((i: any) => !i.done);
    $('#c-setup')!.textContent = todo.length ? String(todo.length) : '';
    const agents = todo.filter((i: any) => i.group === 'Agents and models').length;
    $('#c-agents')!.textContent = agents ? String(agents) : '';
    $('#c-problems')!.textContent = state.problems_open ? String(state.problems_open) : '';
    const bp = $('#bar-prob')!;
    bp.hidden = !state.problems_open;
    $('.bp-n', bp)!.textContent = String(state.problems_open);
  } catch { /* counts are best effort */ }
}

let renderSeq = 0;
async function render(scrollTop = false): Promise<void> {
  const seq = ++renderSeq;
  document.querySelectorAll('.nl').forEach(a => a.setAttribute('aria-current', (a as HTMLElement).dataset.nav === st.page ? 'page' : 'false'));
  const main = $('#main')!;
  try {
    const html = await RENDER[st.page]();
    if (seq !== renderSeq) return;
    main.innerHTML = `<section class="pg">${html}</section>`;
    if (scrollTop) window.scrollTo(0, 0);
    if (st.pending) { const p = st.pending; st.pending = null; focusTarget(p); }
  } catch (e) {
    if (seq !== renderSeq) return;
    if (e instanceof SignInNeeded) {
      main.innerHTML = `<div class="signin"><h1 class="h2">Signed out</h1><p>${esc(e.message)}</p><div><button class="btn primary" type="button" data-act="reload">Sign in again</button></div></div>`;
      stream?.stop();
      return;
    }
    main.innerHTML = `<div class="empty"><p class="err">${esc(e instanceof Error ? e.message : String(e))}</p><div><button class="btn ghost sm" type="button" data-act="rerender">Try again</button></div></div>`;
  }
  void counts();
}

function focusTarget(t: string): void {
  const [page, a, b] = t.split(':');
  let el: HTMLElement | null = null;
  if (page === 'agents' && a) el = document.getElementById(`ag-${domId(a)}`);
  else if (page === 'notify' && a === 'devices') el = document.getElementById('devices');
  else if (a) el = document.querySelector<HTMLElement>(`[data-set="${CSS.escape(b ? `${a}|${b}` : `global|${a}`)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

/** Targets from the setup list: "spending:spend.daily_cap_usd", "agents:hq.chief", "units:sample:target", "notify:devices". */
function go(target: string): void {
  const [group, a, b] = target.split(':');
  const pageFor: Record<string, Page> = { spending: 'spending', office: 'office', notify: 'notify', brief: 'units', agents: 'agents', units: 'units' };
  const page = pageFor[group] ?? 'setup';
  if (group === 'brief') st.unit = 'hq';
  if (group === 'units' && a) st.unit = a;
  // A setting opens ready to edit.
  const settingKey = group === 'units' && b ? `${a}|${b}` : group !== 'agents' && a && a !== 'devices' ? `global|${a}` : null;
  if (settingKey) {
    const ui = st.cards.get(settingKey) ?? { month: bkkToday().slice(0, 7), editing: false };
    ui.editing = true;
    st.cards.set(settingKey, ui);
  }
  st.pending = target;
  setPage(page);
}

function setPage(p: Page): void {
  st.page = p;
  st.confirm = null;
  if (location.hash.slice(1) !== p) history.replaceState(null, '', `#${p}`);
  void render(true);
}

/* ---------------- what I do ---------------- */

async function saveSetting(card: HTMLElement, form: HTMLFormElement): Promise<void> {
  const k = card.dataset.set!;
  const [scope, key] = k.split('|');
  const d = st.defs.get(k)!;
  const err = $<HTMLElement>('.err', form)!;
  const r = readEditor(d, form);
  if (r.error) { err.textContent = r.error; err.hidden = false; return; }
  const body: Record<string, unknown> = { key, value: r.value };
  if (form.dataset.period) body.period = form.dataset.period;
  else body.effective_from = (form.elements.namedItem('from') as HTMLInputElement).value || bkkToday();
  try {
    await api.put(scope === 'global' ? '/settings' : `/units/${scope}/settings`, body);
    const ui = st.cards.get(k)!;
    ui.editing = false; ui.draft = undefined;
    const from = body.effective_from as string | undefined;
    toast(form.dataset.period ? `Saved for ${fmtMonth(form.dataset.period)}.` : from && from > bkkToday() ? `Saved. ${d.label} changes on ${fmtDay(from)}.` : `Saved. ${d.label} is ${fmtValue(d, r.value)}.`);
    await render();
  } catch (e) { err.textContent = e instanceof Error ? e.message : String(e); err.hidden = false; }
}

async function saveAgent(id: string): Promise<void> {
  try {
    await api.put(`/agents/${encodeURIComponent(id)}/providers`, { providers: st.drafts.get(id) });
    st.drafts.delete(id); st.agentErr.delete(id);
    toast('Saved. It applies from the agent’s next job.');
  } catch (e) { st.agentErr.set(id, e instanceof Error ? e.message : String(e)); }
  await render();
}

async function saveRest(id: string, on: boolean): Promise<void> {
  try {
    const v = await api.put(`/agents/${encodeURIComponent(id)}/rest`, { rests_when_idle: on });
    toast(on ? `Saved. ${v.agent.name} rests between jobs.` : `Saved. ${v.agent.name} waits at its desk between jobs.`);
  } catch (e) { st.agentErr.set(id, e instanceof Error ? e.message : String(e)); }
  await render();
}

async function bulk(): Promise<void> {
  const [provider, model] = ($<HTMLSelectElement>('#bulk')!).value.split('|');
  const state = await api.get('/state');
  const done: string[] = [], failed: string[] = [];
  for (const a of state.agents.filter((x: any) => x.kind === 'llm')) {
    const d = await api.get(`/agents/${encodeURIComponent(a.id)}`);
    if (d.providers.some((p: any) => p.available)) continue;
    const list: Entry[] = d.providers.map((p: any) => ({ provider: p.provider, model: p.model }));
    const hit = list.find(e => e.provider === provider);
    if (hit) hit.model = model; else list.push({ provider, model });
    try { await api.put(`/agents/${encodeURIComponent(a.id)}/providers`, { providers: list }); done.push(a.name); st.drafts.delete(a.id); }
    catch { failed.push(a.name); }
  }
  toast(done.length ? `Saved for ${joinAnd(done)}.${failed.length ? ` Skipped ${joinAnd(failed)}: that model can’t do everything they need.` : ''}` : `Nothing changed${failed.length ? `: that model can’t do everything ${joinAnd(failed)} need.` : '.'}`, !done.length);
  await render();
}

async function saveModel(form: HTMLFormElement): Promise<void> {
  const err = $<HTMLElement>('.err', form)!;
  const v = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | null)?.value.trim() ?? '';
  const num = (n: string) => (v(n) === '' ? null : Number(v(n)));
  const id = form.dataset.id;
  const provider = id ? id.split(':')[0] : v('mp');
  const body: Record<string, unknown> = {
    name: v('mname') || undefined, images: (form.elements.namedItem('images') as HTMLInputElement).checked, tools: (form.elements.namedItem('tools') as HTMLInputElement).checked,
    note: v('note') || null,
  };
  if (provider !== 'claude-local') Object.assign(body, { input_usd_per_m: num('inp'), output_usd_per_m: num('out'), long_prompt_tokens: num('lt'), long_input_usd_per_m: num('li'), long_output_usd_per_m: num('lo') });
  try {
    if (id) await api.patch(`/models/${encodeURIComponent(id)}`, body);
    else {
      if (!v('mid')) { err.textContent = 'Enter the model ID exactly as the provider names it.'; err.hidden = false; return; }
      await api.post('/models', { ...body, provider, model: v('mid') });
    }
    closeDialog();
    toast(id ? 'Saved. New calls use the new details.' : 'Added. Agents can now choose it.');
    await render();
  } catch (e) { err.textContent = e instanceof Error ? e.message : String(e); err.hidden = false; }
}

async function createToken(form: HTMLFormElement): Promise<void> {
  const err = $<HTMLElement>('.err', form)!;
  try {
    const r = await api.post('/admin/tokens', { name: (form.elements.namedItem('tname') as HTMLInputElement).value, kind: (form.elements.namedItem('tkind') as HTMLSelectElement).value });
    $('#dlg')!.innerHTML = `<h2 id="dlg-t">Copy this token now</h2>
      <p class="help">This is the only time it is shown. The app keeps only a hash, so a lost token can be replaced but never shown again.</p>
      <code class="secret" id="tok-val">${esc(r.token)}</code>
      <div class="row"><button class="btn ghost" type="button" data-copy="${esc(r.token)}" data-target="tok-val">Copy</button><button class="btn primary" type="button" data-act="dlgclose">Done</button></div>`;
    await render();
  } catch (e) { err.textContent = e instanceof Error ? e.message : String(e); err.hidden = false; }
}

async function onAct(b: HTMLElement): Promise<void> {
  const act = b.dataset.act!;
  const card = b.closest<HTMLElement>('[data-set]');
  const k = card?.dataset.set;
  const ui = k ? st.cards.get(k) : undefined;
  const agent = b.dataset.agent;
  const i = Number(b.dataset.i);
  const draft = agent ? st.drafts.get(agent) : undefined;
  switch (act) {
    case 'edit': if (ui) { ui.editing = true; await render(); document.getElementById(card!.id)?.querySelector<HTMLElement>('.set-edit input, .set-edit select, .set-edit textarea')?.focus(); } return;
    case 'cancel': if (ui) { ui.editing = false; ui.draft = undefined; await render(); } return;
    case 'month': if (ui) { ui.month = addMonth(ui.month, Number(b.dataset.k)); ui.editing = false; ui.draft = undefined; await render(); } return;
    case 'copyprev': if (ui && k) { ui.draft = st.views.get(k)?.periods.find(p => p.period === addMonth(ui.month, -1))?.value; ui.editing = true; await render(); toast('Filled in from last month. Check it, then save.'); } return;
    case 'unsched': await api.del(`/settings/entries/${b.dataset.id}`); toast('Cancelled. The setting stays as it is.'); await render(); return;
    case 'addrow': { const d = st.defs.get(k!)!; b.closest('.fld')!.querySelector('.trows')!.insertAdjacentHTML('beforeend', tableRow(d)); return; }
    case 'rmrow': { const rows = b.closest('.trows')!; if (rows.children.length > 1) b.closest('.trow')!.remove(); else rows.querySelectorAll('input').forEach(x => { (x as HTMLInputElement).value = ''; }); return; }
    case 'pup': case 'pdown': if (draft) { const j = act === 'pup' ? i - 1 : i + 1; [draft[i], draft[j]] = [draft[j], draft[i]]; await render(); } return;
    case 'prm': if (draft) { draft.splice(i, 1); await render(); } return;
    case 'prevert': if (agent) { st.drafts.delete(agent); st.agentErr.delete(agent); await render(); } return;
    case 'psave': if (agent) await saveAgent(agent); return;
    case 'bulk': await bulk(); return;
    case 'madd': modelDialog(null); return;
    case 'medit': modelDialog((cache.models ?? []).find(m => m.id === b.dataset.id)); return;
    case 'mtry': { toast('Trying…'); const r = await api.post(`/models/${encodeURIComponent(b.dataset.id!)}/try`); toast(r.ok ? `It answered in ${(r.latency_ms / 1000).toFixed(1)} s and cost ${usd(r.cost_usd, 5)}.` : r.error, !r.ok); return; }
    case 'mretire': st.confirm = `model:${b.dataset.id}`; await render(); return;
    case 'mretireyes': await api.post(`/models/${encodeURIComponent(b.dataset.id!)}/retire`); st.confirm = null; toast('Retired.'); await render(); return;
    case 'mrestore': await api.post(`/models/${encodeURIComponent(b.dataset.id!)}/restore`); toast('Restored. Agents can choose it again.'); await render(); return;
    case 'unconfirm': st.confirm = null; await render(); return;
    case 'subscribe': await subscribePush(api, deviceName()); toast('This device will get pushes.'); await render(); return;
    case 'testpush': { const r = await api.post('/push/test'); toast(`Test push sent to ${r.delivered} device${r.delivered === 1 ? '' : 's'}.`); await render(); return; }
    case 'rmdevice': await api.del(`/push/devices/${b.dataset.id}`); toast('Removed. That device gets no more pushes.'); await render(); return;
    case 'newtoken':
      openDialog(`<h2 id="dlg-t">Create a machine token</h2><form id="token-form" novalidate>
        <label class="fld" for="tok-name">Name<input id="tok-name" name="tname" placeholder="e.g. Home PC" autocomplete="off"></label>
        <label class="fld" for="tok-kind">Used by<select id="tok-kind" name="tkind"><option value="runner">Runner on your PC</option><option value="bridge">Phone bridge</option><option value="mcp">MCP client (not used yet)</option></select></label>
        <p class="err" hidden></p><div class="row"><button class="btn primary" type="submit">Create token</button><button class="btn ghost" type="button" data-act="dlgclose">Cancel</button></div></form>`);
      return;
    case 'revoke': st.confirm = `tok:${b.dataset.id}`; await render(); return;
    case 'revokeyes': await api.del(`/admin/tokens/${b.dataset.id}`); st.confirm = null; toast('Revoked.'); await render(); return;
    case 'retry': await api.post(`/problems/${b.dataset.id}/retry`); toast('Retried. The job is back in its agent’s queue.'); await render(); return;
    case 'resolve': await api.post(`/problems/${b.dataset.id}/resolve`); toast('Marked resolved.'); await render(); return;
    case 'scan': { const r = await api.post(`/buckets/${encodeURIComponent(b.dataset.id!)}/scan`); toast(r.queued ? `${r.queued} new object${r.queued === 1 ? '' : 's'} sent to be read (of ${r.listed} in the bucket).` : `Nothing new: all ${r.listed} object${r.listed === 1 ? ' was' : 's were'} read already.`); return; }
    case 'demoreset': st.confirm = 'demo'; await render(); return;
    case 'demoyes': await new Api('demo').post('/scenario/reset'); st.confirm = null; toast('Demo sandbox reset. The scenario starts again.'); await render(); return;
    case 'dlgclose': closeDialog(); return;
    case 'reload': location.reload(); return;
    case 'rerender': await render(); return;
  }
}

document.addEventListener('click', async ev => {
  const t = ev.target as HTMLElement;
  const link = t.closest<HTMLAnchorElement>('a[href^="#"]');
  if (link) {
    const p = link.getAttribute('href')!.slice(1) as Page;
    if (link.dataset.go) { ev.preventDefault(); go(link.dataset.go); return; }
    if ((PAGES as readonly string[]).includes(p)) { ev.preventDefault(); setPage(p); return; }
  }
  const b = t.closest<HTMLElement>('button');
  if (!b || (b as HTMLButtonElement).disabled) return;
  try {
    if (b.dataset.go) go(b.dataset.go);
    else if (b.dataset.mode) await start(b.dataset.mode as Mode);
    else if (b.dataset.unit) { st.unit = b.dataset.unit; await render(); }
    else if (b.dataset.copy) await copy(b.dataset.copy, b.dataset.target ? document.getElementById(b.dataset.target) : null);
    else if (b.dataset.act) await onAct(b);
  } catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
});

document.addEventListener('change', ev => {
  const t = ev.target as HTMLElement;
  if (t instanceof HTMLSelectElement && t.dataset.model !== undefined && t.dataset.agent) {
    const d = st.drafts.get(t.dataset.agent);
    if (d) { d[Number(t.dataset.i)].model = t.value || null; void render(); }
  } else if (t instanceof HTMLSelectElement && t.dataset.addprov !== undefined && t.dataset.agent && t.value) {
    st.drafts.get(t.dataset.agent)?.push({ provider: t.value, model: null });
    void render();
  } else if (t instanceof HTMLInputElement && t.dataset.rest !== undefined && t.dataset.agent) {
    void saveRest(t.dataset.agent, t.checked);
  } else if (t.id === 'mf-p') {
    $('#mf-prices')!.hidden = (t as HTMLSelectElement).value === 'claude-local';
  }
});

document.addEventListener('input', ev => {
  const t = ev.target as HTMLInputElement;
  if (t.hasAttribute('data-date')) { const h = t.closest('form')?.querySelector<HTMLElement>('.hint'); if (h) h.hidden = !(t.value && t.value < bkkToday()); }
});

document.addEventListener('submit', async ev => {
  const f = ev.target as HTMLFormElement;
  ev.preventDefault();
  const card = f.closest<HTMLElement>('[data-set]');
  try {
    if (card && f.classList.contains('set-edit')) await saveSetting(card, f);
    else if (f.id === 'model-form') await saveModel(f);
    else if (f.id === 'token-form') await createToken(f);
  } catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#dlg')!.hidden) closeDialog(); });
$('#scrim')!.addEventListener('click', closeDialog);
window.addEventListener('hashchange', () => {
  const p = location.hash.slice(1) as Page;
  if ((PAGES as readonly string[]).includes(p) && p !== st.page) setPage(p);
});

async function start(mode: Mode): Promise<void> {
  stream?.stop();
  api = new Api(mode);
  saveMode(mode);
  cache = {};
  st.cards.clear(); st.drafts.clear(); st.agentErr.clear();
  document.querySelectorAll<HTMLElement>('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#band')!.hidden = mode !== 'demo';
  document.title = mode === 'demo' ? 'DEMO · Life Office Admin' : 'Life Office Admin';
  const p = location.hash.slice(1) as Page;
  st.page = (PAGES as readonly string[]).includes(p) ? p : 'setup';
  await render();
  try {
    const s = await api.get('/state');
    stream = new EventStream(api, s.cursor, list => {
      if (list.some(e => /^(problem|notice|setting|model|token|push)\./.test(e.type))) void counts();
    });
    stream.start();
  } catch { /* the page already shows the error */ }
}

void registerServiceWorker();
void start(savedMode());
