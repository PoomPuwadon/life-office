// View buttons: home view, adjust the angle and zoom by hand, and show or
// hide name tags. The hand-set view stays until home view.

import { h, icon } from './dom.ts';

export type ViewValues = { az: number; el: number; zoom: number; manual: boolean; moved: boolean };
/** Motion: follow the system's reduce-motion setting, or set it here for this device. */
export type MotionPref = 'system' | 'full' | 'reduced';
/** Same as `QualityPref` in layout/quality.ts (panels do not import the layout's quality rules). */
export type QualityChoice = 'auto' | 'low' | 'medium' | 'high';

const DEG = Math.PI / 180;

function slider(label: string, min: number, max: number, step: number, unit: string, onInput: (v: number) => void) {
  const out = h('output', { class: 'adj-value' });
  const input = h('input', { type: 'range', min, max, step, 'aria-label': label });
  input.addEventListener('input', () => { out.textContent = `${input.value}${unit}`; onInput(Number(input.value)); });
  const row = h('label', { class: 'adj-row' }, h('span', { class: 'adj-label' }, label), input, out);
  return { row, set: (v: number) => { input.value = String(v); out.textContent = `${Math.round(v)}${unit}`; } };
}

/** A row of buttons, one pressed. */
function choice<T extends string>(label: string, options: [T, string][], onPick: (v: T) => void) {
  const note = h('span', { class: 'adj-note' });
  const btns = options.map(([v, text]) => h('button', { type: 'button', class: 'adj-opt', 'aria-pressed': 'false', onclick: () => { set(v); onPick(v); } }, text));
  const set = (v: T) => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)));
  const row = h('div', { class: 'adj-row adj-choice', role: 'group', 'aria-label': label },
    h('span', { class: 'adj-label' }, label), h('div', { class: 'adj-opts' }, ...btns), note);
  return { row, set, note: (text: string) => { note.textContent = text; } };
}

export class ViewControls {
  readonly el: HTMLElement;
  private panel: HTMLElement;
  private homeBtn: HTMLButtonElement;
  private tagsBtn: HTMLButtonElement;
  private adjustBtn: HTMLButtonElement;
  private screensBtn: HTMLButtonElement;
  private soundBtn: HTMLButtonElement;
  private soundPop: HTMLElement;
  private volume: HTMLInputElement;
  private muted = false;
  private popTimer: ReturnType<typeof setTimeout> | null = null;
  private angle: ReturnType<typeof slider>;
  private tilt: ReturnType<typeof slider>;
  private zoom: ReturnType<typeof slider>;
  private motion: ReturnType<typeof choice<MotionPref>>;
  private qualityRow: ReturnType<typeof choice<QualityChoice>>;
  onMotion: (m: MotionPref) => void = () => {};
  onQuality: (q: QualityChoice) => void = () => {};
  onHome: () => void = () => {};
  onAdjust: (m: { az?: number; el?: number; zoom?: number }) => void = () => {};
  /** The name-tag button was pressed; main.ts decides what that means and calls setTagsState. */
  onTags: () => void = () => {};
  /** The screen-wall button: look at all of HQ's screens in first person, or back out. */
  onScreens: () => void = () => {};
  /** Sound: muted or not, and the volume (0 to 1). */
  onSound: (muted: boolean, volume: number) => void = () => {};
  constructor(tagsOn: boolean) {
    this.angle = slider('Angle', 0, 90, 1, '°', v => this.onAdjust({ az: v * DEG }));
    this.tilt = slider('Tilt', 20, 70, 1, '°', v => this.onAdjust({ el: v * DEG }));
    this.zoom = slider('Zoom', 50, 400, 5, '%', v => this.onAdjust({ zoom: v / 100 }));
    this.motion = choice<MotionPref>('Motion', [['system', 'System'], ['full', 'Full'], ['reduced', 'Reduced']], v => this.onMotion(v));
    this.qualityRow = choice<QualityChoice>('Quality', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Med'], ['high', 'High']], v => this.onQuality(v));
    this.panel = h('div', { class: 'adjust-panel', hidden: true, role: 'dialog', 'aria-label': 'Adjust the view' },
      h('div', { class: 'adj-title' }, 'Adjust view'),
      this.angle.row, this.tilt.row, this.zoom.row,
      h('p', { class: 'adj-hint' }, 'Stays until you press home view.'),
      h('div', { class: 'adj-sep' }),
      this.motion.row,
      this.qualityRow.row,
    );
    this.tagsBtn = h('button', { class: 'btn btn-icon', type: 'button', title: 'Show or hide name tags', 'aria-pressed': String(tagsOn), onclick: () => this.onTags() }, icon('tag'));
    this.adjustBtn = h('button', { class: 'btn btn-icon', type: 'button', title: 'Adjust angle and zoom', 'aria-expanded': 'false', onclick: () => this.togglePanel() }, icon('sliders'));
    this.homeBtn = h('button', { class: 'btn btn-icon', type: 'button', title: 'Home view', onclick: () => { this.onHome(); this.panel.hidden = true; this.adjustBtn.setAttribute('aria-expanded', 'false'); } }, icon('home'));
    this.screensBtn = h('button', { class: 'btn btn-icon screens-btn', type: 'button', title: 'Look at all the screens', 'aria-pressed': 'false', hidden: true, onclick: () => this.onScreens() }, icon('screens'));
    // Sound: a click mutes or unmutes and shows the volume slider above for a moment.
    this.volume = h('input', { type: 'range', min: 0, max: 100, step: 5, 'aria-label': 'Volume' });
    this.volume.addEventListener('input', () => { this.muted = false; this.paintSound(); this.onSound(this.muted, Number(this.volume.value) / 100); this.keepPop(); });
    this.soundPop = h('div', { class: 'sound-pop', hidden: true }, h('span', { class: 'adj-label' }, 'Volume'), this.volume);
    this.soundBtn = h('button', { class: 'btn btn-icon', type: 'button', title: 'Sound on (click to mute)', 'aria-pressed': 'true', onclick: () => {
      this.muted = !this.muted;
      this.paintSound();
      this.onSound(this.muted, Number(this.volume.value) / 100);
      this.keepPop();
    } }, icon('sound'));
    const soundBox = h('div', { class: 'sound-box' }, this.soundPop, this.soundBtn);
    soundBox.addEventListener('pointerenter', () => this.keepPop());
    soundBox.addEventListener('pointerleave', () => this.keepPop(800));
    this.el = h('div', { class: 'view-controls' }, this.panel, h('div', { class: 'view-buttons' }, this.screensBtn, soundBox, this.tagsBtn, this.adjustBtn, this.homeBtn));
  }

  /** Reflect the camera, and mark home view as available when the view was changed by hand. */
  update(v: ViewValues): void {
    this.angle.set(Math.round(v.az / DEG));
    this.tilt.set(Math.round(v.el / DEG));
    this.zoom.set(Math.round(v.zoom * 100));
    this.homeBtn.classList.toggle('attention', v.manual || v.moved);
  }

  /** Show the motion setting, and what "System" means on this device right now. */
  setMotion(pref: MotionPref, reduced: boolean): void {
    this.motion.set(pref);
    this.motion.note(pref === 'system' ? `System: ${reduced ? 'reduced' : 'full'}` : '');
  }

  /** Show the quality setting, and the level Auto is using right now. */
  setQuality(pref: QualityChoice, level: string): void {
    this.qualityRow.set(pref);
    this.qualityRow.note(pref === 'auto' ? `Auto: ${level[0].toUpperCase()}${level.slice(1)}` : '');
  }

  /** The name-tag button: pressed while any tags show, with a title that says which. */
  setTagsState(mode: 'all' | 'tap' | 'none'): void {
    this.tagsBtn.setAttribute('aria-pressed', String(mode !== 'none'));
    this.tagsBtn.classList.toggle('half', mode === 'tap');
    this.tagsBtn.title = mode === 'all' ? 'Name tags: all' : mode === 'tap' ? 'Name tags: only the agent you tap (Low quality)' : 'Name tags: hidden';
  }

  /** Show the remembered sound setting. */
  setSound(muted: boolean, volume: number): void {
    this.muted = muted;
    this.volume.value = String(Math.round(volume * 100));
    this.paintSound();
  }

  private paintSound(): void {
    this.soundBtn.setAttribute('aria-pressed', String(!this.muted));
    this.soundBtn.title = this.muted ? 'Sound off (click to turn on)' : 'Sound on (click to mute)';
    this.soundBtn.replaceChildren(icon(this.muted ? 'mute' : 'sound'));
  }

  /** Show the volume slider, and hide it a little after the pointer leaves. */
  private keepPop(hideAfter = 2500): void {
    this.soundPop.hidden = false;
    if (this.popTimer) clearTimeout(this.popTimer);
    this.popTimer = setTimeout(() => { this.soundPop.hidden = true; }, hideAfter);
  }

  /** The screen-wall button shows only while HQ is on screen; pressed while the view is on. */
  setScreens(available: boolean, on: boolean): void {
    this.screensBtn.hidden = !available;
    this.screensBtn.setAttribute('aria-pressed', String(on));
    this.screensBtn.title = on ? 'Back to the room view' : 'Look at all the screens';
  }

  private togglePanel(): void {
    this.panel.hidden = !this.panel.hidden;
    this.adjustBtn.setAttribute('aria-expanded', String(!this.panel.hidden));
  }
}
