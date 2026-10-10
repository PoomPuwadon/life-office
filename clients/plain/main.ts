// The plain client: one unstyled page that does everything through the API.
// Settings, models and tokens live in the admin panel (/admin/).

import { Api, ApiError, EventStream, saveMode, savedMode, secondsLeft, SignInNeeded, type LifeEvent, type Mode } from '../shared/api';
import { deviceName, registerServiceWorker, subscribePush } from '../shared/push';
import { esc, formFields, readFields } from '../shared/schema-form';

let api = new Api(savedMode());
let stream: EventStream | null = null;
let state: any = null;
let events: LifeEvent[] = [];
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let openAgent: string | null = null;

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' }) : '');
const say = (msg: string) => { $('#status').textContent = msg; };

function showError(e: unknown): void {
  if (e instanceof SignInNeeded) { say(e.message); stream?.stop(); return; }
  say(e instanceof Error ? e.message : String(e));
}

const unitName = (id: string | null | undefined) => state?.units.find((u: any) => u.id === id)?.name ?? id ?? '';
const placeName = (id: string | null | undefined) => state?.places.find((p: any) => p.id === id)?.label ?? id ?? '';
const trayName = (t: string) => (t === 'hq:me' ? 'you' : t === 'hq:chief' ? 'the chief of staff' : unitName(t.slice(5)));

function where(loc: any): string {
  if (loc?.trip) {
    const t = loc.trip;
    return `on the way from ${esc(placeName(t.from))} to ${esc(placeName(t.to))}, arriving in <span data-arrival="${esc(t.arrival)}">${secondsLeft(t.arrival)}</span> s${t.turned_back ? ' (turned back)' : ''}`;
  }
  return `at ${esc(placeName(loc?.place))}`;
}

/* ---------------- sections ---------------- */

const SECTIONS = ['notices', 'tray', 'send', 'agents', 'carriers', 'units', 'brief', 'streaks', 'records', 'memory', 'activity', 'problems', 'log'];

function skeleton(): void {
  $('#app').innerHTML = SECTIONS.map(s => `<section id="s-${s}"></section>`).join('');
}

function renderNotices(): void {
  const n = state.notices as any[];
  $('#s-notices').innerHTML = `<h2>Notices</h2>
    ${n.length ? `<ul>${n.map(x => `<li><strong>${esc(x.message)}</strong> <span class="muted">${time(x.created_at)}</span></li>`).join('')}</ul>` : '<p class="muted">No system notices.</p>'}
    <p>Open problems: <a href="#s-problems">${state.problems_open}</a>.
    Spent today: $${Number(state.spend.today_usd).toFixed(4)} of ${state.spend.cap_usd == null ? 'no cap (paid calls are off)' : '$' + Number(state.spend.cap_usd).toFixed(2)}.</p>`;
}

async function renderTray(): Promise<void> {
  const t = await api.get('/trays/hq:me');
  const mail = (m: any) => `<div class="mail" data-mail="${esc(m.id)}">
    <div><strong>${esc(m.subject)}</strong> · from ${esc(trayName(m.from_tray))} · ${esc(m.kind)} · ${esc(m.urgency)} · <span class="muted">${time(m.delivered_at ?? m.created_at)}</span></div>
    <pre>${esc(m.body)}</pre>
    ${m.files.length ? `<p>Attachments: ${m.files.map((f: any) => `<a href="${api.fileUrl(f.id)}" target="_blank" rel="noopener">${esc(f.name ?? f.id)}</a>`).join(', ')}</p>` : ''}
    ${(m.actions ?? []).map((a: any) => (m.answer && a.key in m.answer) ? `<p>Answered: ${esc(a.label)}</p>` : `
      <form data-action="${esc(a.key)}"><fieldset><legend>${esc(a.label)}</legend>
        ${formFields(a.input_schema ?? {}, `${m.id}-${a.key}`, { choices: a.args?.choices, defaults: a.args?.defaults })}
        <button type="submit">Send answer</button></fieldset></form>`).join('')}
    <button type="button" data-dismiss="${esc(m.id)}">${m.actions?.length ? 'Dismiss' : 'Mark as read'}</button>
    <button type="button" data-reply="${esc(m.id)}">Reply</button>
  </div>`;
  // The tray is redrawn on every event: keep what I have typed into an answer, and where I was typing.
  const edited = new Map<string, string>();
  $('#s-tray').querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('form[data-action] [data-type][data-edited]').forEach(el => {
    edited.set(el.id, el.type === 'checkbox' ? String((el as HTMLInputElement).checked) : el.value);
  });
  const focused = document.activeElement?.closest('#s-tray') ? document.activeElement.id : null;
  $('#s-tray').innerHTML = `<h2>My tray</h2>
    <h3>Incoming (${t.incoming.length})</h3>${t.incoming.map(mail).join('') || '<p class="muted">Nothing waiting for you.</p>'}
    <h3>Outgoing, waiting for a carrier (${t.outgoing.length})</h3>
    ${t.outgoing.length ? `<ul>${t.outgoing.map((m: any) => `<li>${esc(m.subject)} → ${esc(trayName(m.to_tray))}</li>`).join('')}</ul>` : '<p class="muted">Nothing waiting.</p>'}`;
  for (const [id, v] of edited) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = v === 'true'; else el.value = v;
    el.dataset.edited = '1';
  }
  if (focused) document.getElementById(focused)?.focus();
}

for (const type of ['input', 'change']) {
  document.addEventListener(type, ev => {
    const el = ev.target as HTMLElement;
    if (el.closest?.('#s-tray form[data-action]')) el.dataset.edited = '1';
  });
}

function renderSend(): void {
  const units = state.units.filter((u: any) => u.has_tray && !u.is_hq);
  $('#s-send').innerHTML = `<h2>Send mail</h2>
    <form id="send-form">
      <label class="fld">To <select name="to"><option value="office">The office (the chief of staff decides)</option>
        ${units.map((u: any) => `<option value="unit:${esc(u.id)}">${esc(u.name)}</option>`).join('')}</select></label>
      <label class="fld">Subject <input name="subject" required maxlength="200"></label>
      <label class="fld">Message <textarea name="body" rows="4"></textarea></label>
      <label class="fld">Attachments <input type="file" name="files" multiple></label>
      <label class="fld">Urgency <select name="urgency"><option>normal</option><option>urgent</option><option>low</option></select></label>
      <input type="hidden" name="reply_to" value="">
      <button type="submit">Hand it to a carrier</button> <span id="send-note" class="muted"></span>
    </form>`;
}

function renderAgents(): void {
  $('#s-agents').innerHTML = `<h2>Agents</h2><div class="wide"><table>
    <tr><th>Agent</th><th>Unit</th><th>State</th><th>Where</th><th>Needs you</th><th>Job</th></tr>
    ${state.agents.map((a: any) => `<tr>
      <td><button type="button" data-agent="${esc(a.id)}">${esc(a.name)}</button></td><td>${esc(unitName(a.unit))}</td>
      <td>${esc(a.state)}</td><td>${where(a.location)}</td>
      <td>${a.attention === 'none' ? '' : esc(a.attention === 'needs_you' ? 'needs you' : 'error')}</td>
      <td>${a.job ? esc(a.job.label ?? a.job.type) : a.waiting ? `${a.waiting} waiting` : ''}</td></tr>`).join('')}
    </table></div><div id="agent-detail"></div>`;
  if (openAgent) void showAgent(openAgent);
}

async function showAgent(id: string): Promise<void> {
  openAgent = id;
  const d = await api.get(`/agents/${encodeURIComponent(id)}`);
  const job = d.job;
  $('#agent-detail').innerHTML = `<h3>${esc(d.agent.name)} <button type="button" data-close-agent>Close</button></h3>
    <p>${esc(d.agent.state)}, ${where(d.agent.location)}. Home: ${esc(placeName(d.agent.home))}.
    ${d.providers.length ? `Providers: ${d.providers.map((p: any) => `${esc(p.name)} ${p.model ? `(${esc(p.model)})` : '(no model)'}${p.available ? '' : ` – ${esc(p.reason ?? 'unavailable')}`}`).join(', then ')}.` : 'Script agent, no model calls.'}</p>
    ${job ? `<p>Now: <strong>${esc(job.label ?? job.type)}</strong>${job.progress != null ? `, ${Math.round(job.progress * 100)}%` : ''}. Tools used: ${esc(job.tools.join(', ') || 'none')}.</p>
      <ol>${job.steps.map((s: any) => `<li>${esc(s.label)}${s.tool ? ` <span class="muted">[${esc(s.tool)}]</span>` : ''} <span class="muted">${time(s.at)}</span></li>`).join('')}</ol>` : '<p>No job right now.</p>'}
    <h4>Waiting jobs</h4>${d.queue.length ? `<ul>${d.queue.map((j: any) => `<li>${esc(j.label ?? j.type)}: ${esc(j.status)}${j.wait_reason ? ` (${esc(j.wait_reason.replace('_', ' '))})` : ''}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}
    <h4>Recent jobs</h4>${d.history.length ? `<ul>${d.history.slice(0, 10).map((j: any) => `<li>${esc(j.label ?? j.type)}: ${esc(j.status)} ${time(j.finished_at)}${j.error ? ` – <span class="err">${esc(j.error)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted">None yet.</p>'}`;
}

function renderCarriers(): void {
  $('#s-carriers').innerHTML = `<h2>Carriers and trays</h2><table>
    <tr><th>Carrier</th><th>State</th><th>Where</th><th>Carrying</th></tr>
    ${state.carriers.map((c: any) => `<tr><td>${esc(c.id)}</td><td>${esc(c.state)}</td><td>${where(c.location)}</td>
      <td>${c.load ? `${c.load.mail.length} mail from ${esc(trayName(c.load.from_tray))} to ${esc(trayName(c.load.to_tray))}` : c.target ? `collecting from ${esc(trayName(c.target.from_tray))}` : ''}</td></tr>`).join('')}
    </table>
    <table><tr><th>Tray</th><th>Incoming</th><th>Outgoing</th></tr>
    ${state.trays.map((t: any) => `<tr><td>${esc(trayName(t.id))}</td><td>${t.incoming}</td><td>${t.outgoing}</td></tr>`).join('')}</table>`;
}

function widget(w: any): string {
  switch (w.kind) {
    case 'number': return `<p><strong>${esc(w.title)}:</strong> ${esc(w.value)} ${w.sub ? `<span class="muted">${esc(w.sub)}</span>` : ''}</p>`;
    case 'progress': return `<p><strong>${esc(w.title)}:</strong> <progress value="${Number(w.value)}" max="${Number(w.max)}"></progress> ${esc(w.label ?? `${w.value} / ${w.max}`)}</p>`;
    case 'bars': return `<p><strong>${esc(w.title)}</strong></p><ul>${w.bars.map((b: any) => `<li>${esc(b.label)}: ${esc(b.value)}${b.max != null ? ` / ${esc(b.max)}` : ''}</li>`).join('')}</ul>`;
    case 'line': return `<p><strong>${esc(w.title)}</strong>: ${w.points.map((p: any) => `${esc(p.x)} ${esc(p.y)}`).join(' · ')}</p>`;
    case 'list': return `<p><strong>${esc(w.title)}</strong></p><ul>${w.items.map((i: any) => `<li>${esc(i.text)} ${i.sub ? `<span class="muted">${esc(i.sub)}</span>` : ''}</li>`).join('')}</ul>`;
    default: return `<p><strong>${esc(w.title)}:</strong> ${esc(w.text ?? '')}</p>`;
  }
}

async function renderUnits(): Promise<void> {
  const [{ forms }, ...boards] = await Promise.all([api.get('/forms'), ...state.units.map((u: any) => api.get(`/units/${u.id}/board`).catch(() => ({ widgets: [] })))]);
  $('#s-units').innerHTML = `<h2>Units</h2>` + state.units.map((u: any, i: number) => {
    const b = boards[i] as any;
    const unitForms = forms.filter((f: any) => f.unit === u.id);
    return `<h3>${esc(u.name)}${u.parent ? ` <span class="muted">(part of ${esc(unitName(u.parent))})</span>` : ''}</h3>
      <p class="muted">${esc(u.description)}</p>
      ${b.panel ? `<p><a href="${esc(b.panel.url)}">Open ${esc(u.name)}’s page</a></p>` : (b.widgets ?? []).map(widget).join('')}
      ${unitForms.map((f: any) => `<form data-form="${esc(u.id)}/${esc(f.id)}"><fieldset><legend>${esc(f.title)}</legend>
        ${formFields(f.schema, `f-${u.id}-${f.id}`)}<button type="submit">Save</button></fieldset></form>`).join('')}`;
  }).join('');
}

async function renderBrief(): Promise<void> {
  const b = await api.get('/brief/today');
  $('#s-brief').innerHTML = `<h2>Today’s brief (${esc(b.day)}, at ${esc(b.time)})</h2>
    <p>Status: ${esc(b.status.replace('_', ' '))}.</p>
    <ul>${b.lines.map((l: any) => `<li><strong>${esc(l.name)}:</strong> ${l.text ? esc(l.text) : '<span class="muted">no reply yet</span>'}</li>`).join('')}</ul>
    ${b.at_risk?.length ? `<p>Streaks at risk today: ${b.at_risk.map((r: any) => esc(r.name)).join(', ')}.</p>` : ''}`;
}

async function renderStreaks(): Promise<void> {
  const s = await api.get('/streaks');
  $('#s-streaks').innerHTML = `<h2>Streaks, levels and badges</h2>
    <p>Overall: level ${s.overall.level}, ${s.overall.xp} XP.</p>
    ${s.units.length ? s.units.map((u: any) => `<h3>${esc(u.name)}: level ${u.level}, ${u.xp} XP</h3>
      <ul>${u.streaks.map((x: any) => `<li>${esc(x.name)} (${esc(x.period)}): ${x.current} now, best ${x.best}${x.at_risk ? ' – <strong>at risk today</strong>' : ''}</li>`).join('')}</ul>
      ${u.badges.length ? `<p>Badges: ${u.badges.map((b: any) => `${esc(b.name)}${b.earned_at ? ' ✓' : ''}`).join(', ')}</p>` : ''}`).join('') : '<p class="muted">No unit has streaks yet.</p>'}`;
}

async function renderRecords(unit = '', type = ''): Promise<void> {
  const q = new URLSearchParams({ limit: '50' });
  if (unit) q.set('unit', unit);
  if (type) q.set('type', type);
  const { records } = await api.get(`/records?${q}`);
  $('#s-records').innerHTML = `<h2>Records</h2>
    <form id="records-filter"><label>Unit <select name="unit"><option value="">All</option>${state.units.map((u: any) => `<option value="${esc(u.id)}"${u.id === unit ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label>Type <input name="type" value="${esc(type)}" size="12"></label> <button type="submit">Show</button></form>
    ${records.length ? `<div class="wide"><table><tr><th>When</th><th>Unit</th><th>Type</th><th>Data</th><th></th></tr>
      ${records.map((r: any) => `<tr data-record="${esc(r.id)}"><td>${time(r.occurred_at)}</td><td>${esc(unitName(r.unit_id))}</td><td>${esc(r.type)}</td>
        <td><textarea rows="2" cols="40">${esc(JSON.stringify(r.data))}</textarea></td>
        <td><button type="button" data-save-record>Save</button> <button type="button" data-delete-record>Delete</button></td></tr>`).join('')}</table></div>`
      : '<p class="muted">No records.</p>'}`;
}

async function renderMemory(q = ''): Promise<void> {
  const { memory } = await api.get(`/memory?limit=30${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  $('#s-memory').innerHTML = `<h2>Memory (knowledge and history)</h2>
    <form id="memory-search"><input name="q" value="${esc(q)}" placeholder="Search, Thai or English"> <button type="submit">Search</button></form>
    ${memory.length ? `<ul>${memory.map((m: any) => `<li><details><summary><strong>${esc(m.title)}</strong> · ${esc(m.kind)} · ${esc(unitName(m.unit_id) || 'shared')} · <span class="muted">${time(m.created_at)}</span></summary><pre>${esc(m.body)}</pre></details></li>`).join('')}</ul>` : '<p class="muted">Nothing found.</p>'}`;
}

async function renderActivity(): Promise<void> {
  const { steps } = await api.get('/activity?limit=40');
  $('#s-activity').innerHTML = `<h2>Activity</h2>${steps.length ? `<ul>${steps.map((s: any) =>
    `<li><span class="muted">${time(s.at)}</span> ${esc(s.agent_id)}: ${esc(s.label)}${s.tool ? ` [${esc(s.tool)}]` : ''} <span class="muted">(${esc(s.job_label ?? s.type)})</span></li>`).join('')}</ul>` : '<p class="muted">No steps yet.</p>'}`;
}

async function renderProblems(): Promise<void> {
  const { problems } = await api.get('/problems');
  $('#s-problems').innerHTML = `<h2>Problems</h2>${problems.length ? `<ul>${problems.map((p: any) => `<li><strong>${esc(p.message)}</strong> <span class="muted">${time(p.created_at)}</span>
    ${p.kind === 'job_failed' ? `<button type="button" data-retry="${esc(p.id)}">Retry</button>` : ''} <button type="button" data-resolve="${esc(p.id)}">Mark resolved</button></li>`).join('')}</ul>` : '<p class="muted">Nothing is stuck.</p>'}`;
}

function renderLog(): void {
  $('#s-log').innerHTML = `<h2>Events</h2><ol reversed>${events.slice(-100).reverse().map(e =>
    `<li><span class="muted">${time(e.at)}</span> <code>${esc(e.type)}</code> ${esc(summary(e))}</li>`).join('')}</ol>`;
}

function summary(e: LifeEvent): string {
  const d = e.data;
  if (d.subject) return String(d.subject);
  if (d.label) return `${d.agent ?? ''} ${d.label}`.trim();
  if (d.message) return String(d.message);
  if (d.agent) return `${d.agent}${d.place ? ` at ${placeName(d.place)}` : ''}${d.state ? ` (${d.state})` : ''}`;
  if (d.carrier) return `${d.carrier}${d.state ? ` ${d.state}` : ''}`;
  return '';
}

/* ---------------- loading and refreshing ---------------- */

async function refresh(full = false): Promise<void> {
  try {
    state = await api.get('/state');
    renderNotices();
    renderAgents();
    renderCarriers();
    const jobs: Promise<void>[] = [renderTray(), renderProblems(), renderActivity(), renderBrief()];
    if (full) {
      renderSend();
      jobs.push(renderUnits(), renderStreaks(), renderRecords(), renderMemory());
    }
    await Promise.all(jobs);
    renderLog();
  } catch (e) { showError(e); }
}

function onEvents(list: LifeEvent[]): void {
  events.push(...list);
  if (events.length > 500) events = events.slice(-500);
  renderLog();
  const types = new Set(list.map(e => e.type));
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void refresh();
    if ([...types].some(t => t.startsWith('streak.') || t.startsWith('badge.') || t === 'level.up')) void renderStreaks();
    if ([...types].some(t => t.startsWith('record.'))) { void renderRecords(); void renderUnits(); }
    if (types.has('memory.written')) void renderMemory();
  }, 300);
}

async function start(mode: Mode): Promise<void> {
  stream?.stop();
  api = new Api(mode);
  saveMode(mode);
  ($('#mode') as HTMLSelectElement).value = mode;
  $('#demo-label').hidden = mode !== 'demo';
  document.title = mode === 'demo' ? 'DEMO · Life Office' : 'Life Office';
  ($('#push-btn') as HTMLButtonElement).hidden = mode === 'demo';
  say('');
  events = [];
  skeleton();
  try {
    const cfg = await api.get('/config');
    $('#who').textContent = cfg.identity ? `Signed in as ${cfg.identity}` : '';
    if (mode === 'demo') await api.post('/scenario/start').catch(() => {});
    await refresh(true);
    stream = new EventStream(api, state.cursor, onEvents, showError);
    stream.start();
  } catch (e) { showError(e); }
}

/* ---------------- what I do ---------------- */

document.addEventListener('submit', async ev => {
  const form = ev.target as HTMLFormElement;
  ev.preventDefault();
  try {
    if (form.id === 'send-form') {
      const fd = new FormData(form);
      const files: string[] = [];
      for (const f of (form.elements.namedItem('files') as HTMLInputElement).files ?? []) files.push((await api.upload(f)).id);
      await api.post('/mail', { to: fd.get('to'), subject: fd.get('subject'), body: fd.get('body'), urgency: fd.get('urgency'), files, reply_to: fd.get('reply_to') || undefined });
      form.reset();
      $('#send-note').textContent = 'Waiting in your outgoing pile for a carrier.';
    } else if (form.dataset.action) {
      const mailId = form.closest<HTMLElement>('[data-mail]')!.dataset.mail!;
      await api.post(`/mail/${mailId}/actions`, { action: form.dataset.action, input: readFields(form) });
    } else if (form.dataset.form) {
      await api.post(`/forms/${form.dataset.form}`, readFields(form));
      form.reset();
      say('Saved.');
    } else if (form.id === 'records-filter') {
      const fd = new FormData(form);
      await renderRecords(String(fd.get('unit') ?? ''), String(fd.get('type') ?? ''));
      return;
    } else if (form.id === 'memory-search') {
      await renderMemory(String(new FormData(form).get('q') ?? ''));
      return;
    }
    await refresh();
  } catch (e) { showError(e); }
});

document.addEventListener('click', async ev => {
  const b = (ev.target as HTMLElement).closest<HTMLElement>('button');
  if (!b) return;
  try {
    if (b.dataset.dismiss) { await api.post(`/mail/${b.dataset.dismiss}/actions`, { dismiss: true }); await refresh(); }
    else if (b.dataset.reply) {
      const f = $('#send-form') as HTMLFormElement;
      (f.elements.namedItem('reply_to') as HTMLInputElement).value = b.dataset.reply;
      const m = b.closest('.mail')!.querySelector('strong')!.textContent ?? '';
      (f.elements.namedItem('subject') as HTMLInputElement).value = m.startsWith('Re:') ? m : `Re: ${m}`;
      f.scrollIntoView();
    }
    else if (b.dataset.agent) await showAgent(b.dataset.agent);
    else if (b.hasAttribute('data-close-agent')) { openAgent = null; $('#agent-detail').innerHTML = ''; }
    else if (b.dataset.retry) { await api.post(`/problems/${b.dataset.retry}/retry`); await refresh(); }
    else if (b.dataset.resolve) { await api.post(`/problems/${b.dataset.resolve}/resolve`); await refresh(); }
    else if (b.hasAttribute('data-save-record')) {
      const row = b.closest<HTMLElement>('[data-record]')!;
      let data: unknown;
      try { data = JSON.parse(row.querySelector('textarea')!.value); } catch { throw new ApiError('That is not valid JSON.', 400); }
      await api.patch(`/records/${row.dataset.record}`, { data });
      say('Record saved.');
    } else if (b.hasAttribute('data-delete-record')) {
      const row = b.closest<HTMLElement>('[data-record]')!;
      await api.del(`/records/${row.dataset.record}`);
      row.remove();
    } else if (b.id === 'push-btn') {
      await subscribePush(api, deviceName());
      say('This device will get pushes.');
    }
  } catch (e) { showError(e); }
});

$('#mode').addEventListener('change', e => void start((e.target as HTMLSelectElement).value as Mode));

// Trip countdowns tick down from the scheduled arrival.
setInterval(() => {
  document.querySelectorAll<HTMLElement>('[data-arrival]').forEach(el => { el.textContent = String(secondsLeft(el.dataset.arrival)); });
}, 1000);

void registerServiceWorker();
void start(savedMode());
