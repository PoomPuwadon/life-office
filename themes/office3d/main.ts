// The 3D office: wiring only. The data client (data/) talks to the API; the
// layout (layout/) turns the manifest and the places into floors and rooms;
// the scene (scene/) draws them; the panels (panels/) are the DOM around it.
// Only this file connects them, so the scene and panels never call the API.

import { savedMode, saveMode, SignInNeeded, type LifeEvent, type Mode } from '../../clients/shared/api';
import { registerServiceWorker } from '../../clients/shared/push';
import { Store } from './data/store.ts';
import { buildLayout, type Layout } from './layout/layout.ts';
import { checkManifest, type Manifest } from './layout/manifest.ts';
import manifestJson from './manifest.json';
import type { ActivityQuery, ActivityStep, Cue, Draft, MemoryEntry, MemoryQuery, TrayView, World } from './model.ts';
import { shareOut } from './layout/layout.ts';
import { Side, type SideCtx } from './panels/side.ts';
import { Ticker } from './panels/ticker.ts';
import { Toasts } from './panels/toast.ts';
import { Sound, type SoundEvent } from './audio.ts';
import type { MomentKind } from './scene/moments.ts';
import { h } from './panels/dom.ts';
import { FloorRail } from './panels/floors.ts';
import { Hud } from './panels/hud.ts';
import { Minimap } from './panels/minimap.ts';
import { ViewControls, type MotionPref, type QualityChoice } from './panels/view-controls.ts';
import { Scene } from './scene/index.ts';

// JSON arrays type as number[], not tuples; checkManifest below catches real mistakes.
const manifest = manifestJson as unknown as Manifest;
for (const e of checkManifest(manifest)) console.warn(`manifest.json: ${e}`);

/* ---------- small per-viewer conveniences (nothing here must persist) ---------- */

const PREFS = 'life-office-office3d';
const prefs: { tags: boolean; floor: string | null; muted: boolean; volume: number; motion: MotionPref; quality: QualityChoice } = (() => {
  const base = { tags: true, floor: null, muted: false, volume: 0.6, motion: 'system' as MotionPref, quality: 'auto' as QualityChoice };
  try { return { ...base, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') }; } catch { return base; }
})();
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* storage may be blocked */ } };

function urlMode(): Mode | null {
  const q = new URLSearchParams(location.search);
  return q.has('demo') ? 'demo' : q.has('live') ? 'live' : null;
}

/* ---------- parts ---------- */

const mode: Mode = urlMode() ?? savedMode();
document.body.classList.toggle('is-demo', mode === 'demo');
document.title = mode === 'demo' ? 'DEMO · Life Office' : 'Life Office';

const store = new Store(mode);
const hud = new Hud(mode);
const rail = new FloorRail();
const minimap = new Minimap();
const controls = new ViewControls(prefs.tags);
const side = new Side();
const ticker = new Ticker();
const toasts = new Toasts();
const sound = new Sound();
sound.muted = prefs.muted;
sound.setVolume(prefs.volume);
const stageEl = h('div', { class: 'stage' });
const demoRibbon = mode === 'demo' ? h('div', { class: 'demo-ribbon', 'aria-hidden': 'true' }, 'DEMO') : null;
document.getElementById('app')!.replaceChildren(stageEl, hud.el, rail.el, minimap.el, ticker.el, controls.el, side.el, toasts.el, ...(demoRibbon ? [demoRibbon] : []));
controls.setSound(prefs.muted, prefs.volume);

// Reduced motion: the system's setting, unless set by hand in the adjust panel. Walks still move.
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const isCalm = () => prefs.motion === 'reduced' || (prefs.motion === 'system' && reduce.matches);
const scene = new Scene(stageEl, { reducedMotion: isCalm() });
function applyMotion(): void {
  const calm = isCalm();
  scene.setReducedMotion(calm);
  document.documentElement.classList.toggle('calm', calm);
  controls.setMotion(prefs.motion, reduce.matches);
}
applyMotion();
reduce.addEventListener('change', applyMotion);
controls.onMotion = m => { prefs.motion = m; savePrefs(); applyMotion(); };
// Name tags: all or none; on Low quality, only the tapped agent's until the button asks for all.
let qualityLevel = 'high';
let lowTags: 'tap' | 'all' = 'tap';
function applyTags(): void {
  const mode = !prefs.tags ? 'none' : qualityLevel === 'low' ? lowTags : 'all';
  scene.setTags(mode);
  controls.setTagsState(mode);
}
scene.setClock(() => store.now());

let layout: Layout | null = null;
let layoutKey = '';
let problem: string | null = null;

/* ---------- data → layout, scene, panels ---------- */

/** Rebuild only when something that changes the building changes (a unit folder added or removed, say). */
function keyOf(w: World): string {
  return JSON.stringify([
    w.places.map(p => [p.id, p.kind, p.label]),
    w.units.map(u => [u.id, u.color, u.is_hq]),
    w.trays.map(t => [t.id, t.place]),
    w.agents.map(a => [a.id, a.home]),
  ]);
}

function syncLayout(w: World): void {
  const key = keyOf(w);
  if (key === layoutKey) return;
  layoutKey = key;
  layout = buildLayout(manifest, { places: w.places, units: w.units, trays: w.trays, agents: w.agents });
  rail.setFloors(layout.floors);
  minimap.setLayout(layout);
  scene.setLayout(layout, scene.floor() || prefs.floor);
  rail.setCurrent(scene.floor());
}

function refreshHud(): void {
  hud.update({ world: store.world, streaks: store.streaks, mode, now: store.now(), problem });
}

store.on(c => {
  if (c.error) {
    problem = c.error instanceof SignInNeeded ? c.error.message : c.error instanceof Error ? c.error.message : String(c.error);
    if (c.error instanceof SignInNeeded) store.stop();
  }
  if (c.world && store.world) {
    problem = null;
    syncLayout(store.world);
    scene.setWorld(store.world);
  }
  for (const e of c.events ?? []) {
    react(e);
    // A delivery the robot on screen may not have made yet: a call about it waits for the robot.
    if (e.type === 'mail.delivered' && typeof e.data.carrier === 'string' && typeof e.data.to_tray === 'string') scene.delivered(e.data.carrier, e.data.to_tray);
    const cue = cueOf(e);
    if (!cue) continue;
    scene.cue(cue);
    pingFloor(cue);
  }
  if (c.events?.length) { refreshOpen(c.events); refreshHq(false); }
  if (c.world && store.world && !hqAt) refreshHq(true);
  refreshHud();
});

/** The events the scene acts out, as cues (the scene never sees raw events). */
function cueOf(e: LifeEvent): Cue | null {
  const kinds: Record<string, Cue['kind']> = { 'agent.called': 'called', 'job.started': 'started', 'job.finished': 'finished', 'job.failed': 'failed', 'agent.moved': 'moved' };
  const kind = kinds[e.type];
  const agent = e.agent ?? e.data.agent;
  if (!kind || !agent || (kind === 'moved' && !e.data.trip)) return null;
  return {
    kind, agent, place: kind === 'called' ? e.data.place ?? null : null, at: Date.parse(e.at) || store.now(),
    ...(kind === 'moved' ? { trip: e.data.trip, state: e.data.state } : {}),
  };
}

/** A call or a failure on a floor I am not looking at lights that floor's button for a moment. */
function pingFloor(c: Cue): void {
  if (!layout || !store.world || (c.kind !== 'called' && c.kind !== 'failed')) return;
  const a = store.world.agents.find(x => x.id === c.agent);
  const place = c.place ?? a?.home;
  const floor = layout.rooms.find(r => r.place === place)?.floor;
  if (floor && floor !== scene.floor()) rail.ping(floor, c.kind === 'failed' ? '#FF6B6B' : '#F2A93B');
}

/* ---------- scene and panels → each other ---------- */

scene.on(i => {
  if (i.type === 'floor') {
    rail.setCurrent(i.floor);
    prefs.floor = i.floor;
    savePrefs();
    // A room or memory panel belongs to its floor.
    const o = open;
    if ((o?.kind === 'room' || o?.kind === 'memory') && layout?.rooms.find(r => r.place === o.place)?.floor !== i.floor) closeSide();
    if (i.floor === hqFloor()) refreshHq(false);
    controls.setScreens(scene.screensFloor() === i.floor, screensOn);
  } else if (i.type === 'agent') {
    openAgent(i.agent);
  } else if (i.type === 'place') {
    openPlace(i.place);
  } else if (i.type === 'screen') {
    if (i.screen === 'mail') openMail(null); else openScreen(i.screen);
  } else if (i.type === 'screens') {
    screensOn = i.on;
    controls.setScreens(scene.screensFloor() === scene.floor(), i.on);
  } else if (i.type === 'counts') {
    rail.setCounts(i.counts);
  } else if (i.type === 'quality') {
    if (i.level === 'low' && qualityLevel !== 'low') lowTags = 'tap';
    qualityLevel = i.level;
    controls.setQuality(prefs.quality, i.level);
    applyTags();
  } else if (i.type === 'view') {
    minimap.setView(i.view.floor, i.view.az, i.view.footprint);
    controls.update(i.view);
  }
});

scene.setQuality(prefs.quality);
applyTags();

rail.onPick = id => { if (open?.kind === 'agent') closeSide(); scene.showFloor(id); };
minimap.onPan = (x, z) => scene.panTo(x, z);
controls.onHome = () => { closeSide(); scene.home(); };
controls.onAdjust = m => scene.adjust(m);
controls.onTags = () => {
  // On Low the button goes: only the tapped agent's → all → none → back.
  if (qualityLevel === 'low' && prefs.tags) { if (lowTags === 'tap') lowTags = 'all'; else { lowTags = 'tap'; prefs.tags = false; } }
  else prefs.tags = !prefs.tags;
  savePrefs();
  applyTags();
};
controls.onQuality = q => { prefs.quality = q; savePrefs(); scene.setQuality(q); };
controls.onSound = (muted, volume) => { sound.muted = muted; sound.setVolume(volume); prefs.muted = muted; prefs.volume = volume; savePrefs(); };
hud.onMail = () => openMail(null);
hud.onLevel = () => { scene.focusAgent(null); open = { kind: 'streaks' }; void render(); };
ticker.onOpen = () => { scene.focusAgent(null); actSteps = []; open = { kind: 'activity' }; void render(); };
controls.onScreens = () => {
  if (screensOn) scene.screensView(false);
  else { if (open?.kind === 'agent' || open?.kind === 'room' || open?.kind === 'memory') closeSide(); scene.screensView(true); refreshHq(true); }
};
// The plain client reads the saved mode, so it opens in the mode shown here.
hud.onPlain = () => { saveMode(mode); location.href = '/'; };
hud.onSwitchMode = () => {
  saveMode(mode === 'demo' ? 'live' : 'demo');
  location.href = location.pathname;
};

window.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
  const floors = layout?.floors ?? [];
  const at = floors.findIndex(f => f.id === scene.floor());
  if (e.key === 'PageUp' && at > 0) scene.showFloor(floors[at - 1].id);
  else if (e.key === 'PageDown' && at >= 0 && at < floors.length - 1) scene.showFloor(floors[at + 1].id);
  else if (e.key === 'h' || e.key === 'Home') { closeSide(); scene.home(); }
  else if (e.key === 'Escape' && side.open) closeSide();
  else if (e.key === 'Escape' && screensOn) scene.screensView(false);
  else if (e.key === 'Escape' && scene.insidePlace()) closeSide();
  else return;
  e.preventDefault();
});

/** Tell the camera which parts of the screen the panels cover. */
function updateInsets(): void {
  const vw = window.innerWidth;
  const narrow = vw < 720;
  const hudBottom = hud.el.getBoundingClientRect().bottom;
  document.documentElement.style.setProperty('--hud-bottom', `${Math.round(hudBottom)}px`);
  const railBox = rail.el.getBoundingClientRect();
  // On a phone, width is scarce and height is not: keep the building clear of the rail by starting below it.
  const top = narrow ? railBox.bottom + 6 : hudBottom + 6;
  const left = narrow ? 8 : railBox.right + 12;
  let bottom = narrow ? window.innerHeight - minimap.el.getBoundingClientRect().top + 8 : 18;
  let right = narrow ? 8 : 18;
  // The panel on the right (or the sheet on a phone) takes its share; the floating card does not.
  if (side.open && side.mode === 'panel') {
    if (narrow) bottom = Math.max(bottom, side.el.getBoundingClientRect().height + 8);
    else right = window.innerWidth - side.el.getBoundingClientRect().left + 12;
  }
  scene.setInsets({ top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom), left: Math.round(left) });
}
const panelsMoved = new ResizeObserver(updateInsets);
for (const el of [hud.el, rail.el, minimap.el, side.el]) panelsMoved.observe(el);
window.addEventListener('resize', updateInsets);
updateInsets();

/* ---------- the first-person view of HQ's screens ---------- */

/** The view is on. */
let screensOn = false;

/* ---------- the side panel and HQ's screens (step d) ---------- */

type Open =
  | { kind: 'agent'; id: string }
  | { kind: 'room'; place: string }
  | { kind: 'memory'; place: string; entry: string | null }
  | { kind: 'screen'; id: string }
  | { kind: 'mail'; mail: string | null }
  | { kind: 'compose'; draft: Partial<Draft> }
  | { kind: 'activity' }
  | { kind: 'streaks' }
  | null;
let open: Open = null;
/** How an agent opens: the floating card, or the full panel once I have expanded it. */
let agentMode: 'card' | 'panel' = 'card';
let memQuery: MemoryQuery = { q: '', unit: '', kind: '', period: '' };
let memRows: MemoryEntry[] = [];
let renderSeq = 0;

function sideCtx(): SideCtx {
  return {
    units: store.world?.units ?? [],
    placeName: p => layout?.rooms.find(r => r.place === p)?.label ?? store.world?.places.find(x => x.id === p)?.label ?? p,
    now: () => store.now(),
  };
}

function openAgent(id: string): void {
  open = { kind: 'agent', id };
  scene.focusAgent(id);
  void render();
}

function openPlace(place: string): void {
  const r = layout?.rooms.find(x => x.place === place);
  if (!r) return;
  scene.focusAgent(null);
  open = r.kind === 'archive' ? { kind: 'memory', place, entry: null } : { kind: 'room', place };
  if (scene.insidePlace() !== place) scene.stepInto(place);
  void render();
}

function openScreen(id: string): void {
  scene.focusAgent(null);
  open = { kind: 'screen', id };
  void render();
}

function closeSide(): void {
  const was = open;
  open = null;
  side.hide();
  scene.focusAgent(null);
  if (was?.kind !== 'agent' && scene.insidePlace()) scene.stepInto(null);
  updateInsets();
}

/** Fill the side panel for what is open. Later calls win over slower earlier ones. */
async function render(): Promise<void> {
  const seq = ++renderSeq;
  const o = open;
  const ctx = sideCtx();
  try {
    if (!o) return;
    if (o.kind === 'agent') {
      const d = await store.agent(o.id);
      if (seq === renderSeq) side.showAgent(d, ctx, agentMode);
    } else if (o.kind === 'room') {
      const r = layout?.rooms.find(x => x.place === o.place);
      const w = store.world;
      if (!r || !w) return;
      const trayId = w.trays.find(t => t.place === o.place && t.id === `unit:${r.unit}`)?.id
        ?? w.trays.find(t => t.place === o.place && t.id !== 'hq:me')?.id ?? null;
      const dept = r.unit && r.kind !== 'rest' ? r.unit : null;
      const [tray, board, forms] = await Promise.all([
        trayId ? store.tray(trayId) : Promise.resolve(null),
        dept ? store.board(dept).catch(() => null) : Promise.resolve(null),
        dept ? store.forms(dept).catch(() => []) : Promise.resolve([]),
      ]);
      const placeOf = (a: World['agents'][number]) => ('place' in a.location ? a.location.place : a.location.trip.to);
      const people = (r.kind === 'rest' ? w.agents.filter(a => placeOf(a) === o.place) : w.agents.filter(a => a.home === o.place))
        .map(a => ({ name: a.name, state: a.state, attention: a.attention, here: placeOf(a) === o.place }));
      if (seq === renderSeq) side.showRoom(r, people, tray, board, forms, ctx);
    } else if (o.kind === 'memory') {
      if (!o.entry) memRows = await store.memory(memQuery);
      if (seq !== renderSeq) return;
      const entry = o.entry ? memRows.find(m => m.id === o.entry) ?? null : null;
      side.showMemory(memRows, memQuery, entry, ctx);
      scene.setMemoryColors([...new Set(memRows.map(m => ctx.units.find(u => u.id === m.unit_id)?.color ?? '#E06AB4'))]);
    } else if (o.kind === 'mail') {
      // Show what is already here at once (a tray can hold hundreds), then the fresh tray.
      const show = (t: TrayView) => {
        const m = o.mail ? t.incoming.find(x => x.id === o.mail) : null;
        if (m) side.showMailItem(m, ctx);
        else if (!o.mail) side.showMail(t.incoming, ctx, t.outgoing.length);
      };
      if (myTray) show(myTray);
      const t = await store.tray('hq:me');
      myTray = t;
      if (seq !== renderSeq) return;
      if (o.mail && !t.incoming.some(x => x.id === o.mail)) { open = { kind: 'mail', mail: null }; side.showMail(t.incoming, ctx, t.outgoing.length); }
      else show(t);
    } else if (o.kind === 'compose') {
      side.showCompose(o.draft, ctx);
    } else if (o.kind === 'activity') {
      if (!actSteps.length) {
        const r = await store.activity(actQuery);
        actSteps = r.steps;
        actMore = r.steps.length >= 60;
      }
      if (seq === renderSeq) side.showActivity(actSteps, actQuery, actMore, ctx, store.world?.agents ?? []);
    } else if (o.kind === 'streaks') {
      if (store.streaks) side.showStreaks(store.streaks, ctx);
    } else if (o.kind === 'screen') {
      const b = /^boards:(\d+)\/(\d+)$/.exec(o.id);
      const depts = b && layout ? shareOut(layout.departments, Number(b[2]))[Number(b[1])] ?? [] : [];
      const boards = await Promise.all(depts.map(d => store.board(d.id).catch(() => [])));
      if (seq === renderSeq) side.showBoards(depts.map((d, i) => ({ name: d.name, color: d.color, widgets: boards[i] })));
    }
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
    refreshHud();
  } finally {
    if (seq === renderSeq) updateInsets();
  }
}

side.onClose = closeSide;

/* ---------- mail, the activity log, sounds and moments (step e) ---------- */

/** My tray as last fetched, so the mail panel opens at once. */
let myTray: TrayView | null = null;
let actQuery: ActivityQuery = { unit: '', agent: '' };
let actSteps: ActivityStep[] = [];
let actMore = false;

function openMail(id: string | null): void {
  scene.focusAgent(null);
  open = { kind: 'mail', mail: id };
  void render();
}

side.onMailOpen = id => openMail(id);
side.onForm = async (unit, form, values) => {
  await store.submitForm(unit, form, values);
  toasts.show('Saved', '#3FB28F');
};
side.onCompose = d => { open = { kind: 'compose', draft: d }; void render(); };
side.onAnswer = (id, a) => {
  store.answer(id, a).then(() => openMail(null)).catch(e => { problem = e instanceof Error ? e.message : String(e); refreshHud(); });
};
side.onSend = d => {
  if (!d.subject) return;
  store.send(d).then(() => {
    toasts.show('Handed to a robot: it will collect it from your tray', '#6FE3E0');
    openMail(null);
    // Watch it go: a robot comes to my tray at HQ.
    const hq = hqFloor();
    if (hq && scene.floor() !== hq) scene.showFloor(hq);
  }).catch(e => { problem = e instanceof Error ? e.message : String(e); refreshHud(); });
};
side.onActivityQuery = q => { actQuery = q; actSteps = []; void render(); };
side.onActivityMore = () => {
  const last = actSteps[actSteps.length - 1];
  if (!last) return;
  store.activity(actQuery, last.id).then(r => { actSteps = [...actSteps, ...r.steps]; actMore = r.steps.length >= 60; void render(); }).catch(() => {});
};

/** Sounds for what happens (spec §16), no more than one of a kind at a time. */
const lastSound: Partial<Record<SoundEvent, number>> = {};
function beep(s: SoundEvent): void {
  const now = performance.now();
  if (now - (lastSound[s] ?? 0) < 400) return;
  lastSound[s] = now;
  sound.play(s);
}

/** Every event: a sound, a step on the ticker, a streak moment. */
function react(e: LifeEvent): void {
  const d = e.data ?? {};
  const unitOf = (id: string | null | undefined) => store.world?.units.find(u => u.id === id);
  switch (e.type) {
    case 'mail.delivered': if (d.to_tray === 'hq:me') beep('mail'); break;
    case 'agent.called': beep('call'); break;
    case 'job.finished': beep('done'); break;
    case 'job.failed': beep('error'); break;
    case 'job.step': {
      const a = store.world?.agents.find(x => x.id === (e.agent ?? d.agent));
      ticker.push({ color: unitOf(e.unit ?? a?.unit)?.color ?? '#8A94A6', agent: a?.name ?? e.agent ?? 'Agent', tool: d.tool ?? null, label: String(d.label ?? '') });
      break;
    }
    case 'streak.extended': moment(e.unit, 'extended', `${d.name ?? 'Streak'}: ${d.current} in a row`, 'streak'); break;
    case 'streak.broken': moment(e.unit, 'broken', `${d.name ?? 'Streak'}: broken`, 'broken'); break;
    case 'badge.earned': moment(e.unit, 'badge', `Badge: ${d.name ?? d.badge ?? ''}`, 'badge'); break;
    case 'level.up': moment(e.unit, 'level', `${e.unit ? `${unitOf(e.unit)?.name ?? e.unit} ` : ''}level ${d.level}`, 'level'); break;
  }
}

function moment(unit: string | null, kind: MomentKind, text: string, s: SoundEvent): void {
  beep(s);
  const floor = scene.moment(unit, kind, text);
  const u = store.world?.units.find(x => x.id === unit);
  if (floor && floor !== scene.floor()) {
    toasts.show(`${u ? `${u.name} · ` : ''}${text}`, kind === 'broken' ? '#FF6B6B' : kind === 'level' ? '#B48CFF' : '#F2A93B', () => scene.showFloor(floor));
  }
}
side.onMode = m => { agentMode = m; void render(); };
side.onMemoryQuery = q => { memQuery = q; if (open?.kind === 'memory') { open = { ...open, entry: null }; void render(); } };
side.onMemoryOpen = id => { if (open?.kind === 'memory') { open = { ...open, entry: id }; void render(); } };

/** Keep what is open up to date: an agent on its own events, memory when something is written, the rest on any change. */
let openTimer: ReturnType<typeof setTimeout> | null = null;
function refreshOpen(events: LifeEvent[]): void {
  const o = open;
  if (!o) return;
  const relevant = o.kind === 'agent' ? events.some(e => (e.agent ?? e.data?.agent) === o.id)
    : o.kind === 'memory' ? !o.entry && events.some(e => e.type === 'memory.written')
    : o.kind === 'compose' ? false
    : o.kind === 'mail' ? events.some(e => e.type.startsWith('mail.'))
    : o.kind === 'activity' ? events.some(e => e.type === 'job.step') && !actQuery.unit && !actQuery.agent
    : o.kind === 'streaks' ? events.some(e => /^(streak|badge|level)\./.test(e.type))
    : true;
  // Leave a form I am typing in alone; it refreshes after I save.
  if (o.kind === 'room' && side.editing) return;
  // New steps go on top of the log.
  if (o.kind === 'activity' && relevant) actSteps = [];
  if (!relevant) return;
  if (openTimer) clearTimeout(openTimer);
  openTimer = setTimeout(() => void render(), 700);
}

/** HQ's screens: drawn when the building is first built, then again after changes while HQ is on screen (at most every 10 s). */
let hqAt = 0;
let hqBusy = false;
function hqFloor(): string | undefined { return layout?.rooms.find(r => r.kind === 'hq')?.floor; }
function refreshHq(force: boolean): void {
  if (!layout || hqBusy) return;
  if (!force && (scene.floor() !== hqFloor() || store.now() - hqAt < 10_000)) return;
  hqBusy = true;
  hqAt = store.now();
  const depts = layout.departments;
  Promise.all([
    store.tray('hq:me').then(t => t.incoming).catch(() => []),
    Promise.all(depts.map(d => store.board(d.id).catch(() => []))),
    store.brief().catch(() => null),
  ]).then(([mail, boards, brief]) => {
    scene.setHq({ mail, boards: Object.fromEntries(depts.map((d, i) => [d.id, boards[i]])), brief });
  }).finally(() => { hqBusy = false; });
}

// The floating card stays beside its agent.
const followCard = () => {
  if (open?.kind === 'agent' && side.mode === 'card') side.place(scene.screenOf(open.id), stageEl.getBoundingClientRect());
  requestAnimationFrame(followCard);
};
requestAnimationFrame(followCard);

setInterval(refreshHud, 15_000);
// Screens in 3D are drawn once with the sketch's fonts, so wait for them (but never long).
const fontsReady = Promise.race([
  Promise.all(['600 16px "Chakra Petch"', '700 16px "Chakra Petch"', '400 16px "IBM Plex Sans Thai"'].map(f => document.fonts.load(f))),
  new Promise(r => setTimeout(r, 2500)),
]).catch(() => {});
void fontsReady.then(() => store.start());

// The installed app opens here, so the service worker (pushes, renewing the subscription) is registered here too.
void registerServiceWorker();
