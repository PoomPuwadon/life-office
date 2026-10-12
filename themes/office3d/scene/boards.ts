// HQ's screens with real content (step d, style α chosen 13 Oct): screen 1 is
// my tray (how many wait, the newest subjects, those needing an answer in
// amber); screens 2–5 show every department's real board widgets drawn small
// in its colour; the hologram's panels show today's brief. Drawn on canvases
// in the sketch's fonts. The scene gets plain data from main.ts.

import { shareOut, type Department } from '../layout/layout.ts';
import type { Brief, HqData, MailItem, Widget } from '../model.ts';
import { THREE } from './kit.ts';
import { briefPanel, FONT, FONT_BODY } from './screens.ts';

/** Screens are laid out in these units and drawn at SCALE times the resolution, so text stays crisp up close. */
const W = 480, H = 320, SCALE = 2;
const BG = '#0A1622', TILE = '#0F2233', MUTED = '#8FA6BA', TEXT = '#D7E2EA', AMBER = '#F2A93B';

function canvas(w = W, h = H): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return [cv, cv.getContext('2d')!];
}

/** One material per screen, redrawn in place when the data changes. */
export class HqScreens {
  private mats = new Map<string, { mat: THREE.MeshBasicMaterial; cv: HTMLCanvasElement }>();

  /** The material for a screen id, made on first use. */
  material(id: string): THREE.MeshBasicMaterial {
    let m = this.mats.get(id);
    if (!m) {
      const [cv] = canvas(W * SCALE, H * SCALE);
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      m = { mat: new THREE.MeshBasicMaterial({ map: t, toneMapped: false }), cv };
      this.mats.set(id, m);
    }
    return m.mat;
  }

  /** Redraw every screen: `mail`, and `boards:k/n` for each of the n board screens. */
  draw(data: HqData, depts: Department[], boardIds: string[]): void {
    this.paint('mail', g => mailScreen(g, data.mail, depts));
    const n = boardIds.length;
    const shares = shareOut(depts, n);
    boardIds.forEach((id, k) => this.paint(id, g => boardScreen(g, shares[k] ?? [], data.boards)));
    briefPanels(data.brief);
  }

  private paint(id: string, fn: (g: CanvasRenderingContext2D) => void): void {
    this.material(id);
    const m = this.mats.get(id)!;
    const g = m.cv.getContext('2d')!;
    g.save();
    g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    fn(g);
    g.restore();
    m.mat.map!.needsUpdate = true;
  }
}

function header(g: CanvasRenderingContext2D, text: string, color: string, x: number, y: number, w: number, h = 30): void {
  g.fillStyle = color; g.fillRect(x, y, w, h);
  g.fillStyle = BG; g.font = `700 ${Math.round(h * 0.55)}px ${FONT}`;
  g.fillText(clip(g, text.toUpperCase(), w - 20), x + 10, y + h * 0.72);
}

/** Cuts text to fit a width, with an ellipsis. */
function clip(g: CanvasRenderingContext2D, text: string, w: number): string {
  if (g.measureText(text).width <= w) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > w) t = t.slice(0, -1);
  return `${t}…`;
}

export function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, lh: number, maxLines: number): void {
  const words = text.split(/\s+/);
  let line = '', n = 0;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (g.measureText(test).width > w && line) {
      g.fillText(n === maxLines - 1 ? clip(g, `${line} ${word}`, w) : line, x, y + n * lh);
      if (++n >= maxLines) return;
      line = word;
    } else line = test;
  }
  if (line) g.fillText(clip(g, line, w), x, y + n * lh);
}

function mailScreen(g: CanvasRenderingContext2D, mail: MailItem[], depts: Department[]): void {
  g.fillStyle = BG; g.fillRect(0, 0, W, H);
  header(g, 'Mail for you', AMBER, 0, 0, W, 44);
  const n = String(mail.length);
  g.fillStyle = AMBER; g.font = `700 64px ${FONT}`; g.fillText(n, 16, 116);
  const nw = g.measureText(n).width;
  g.fillStyle = MUTED; g.font = `600 16px ${FONT}`; g.fillText('waiting', 26 + nw, 114);
  const need = mail.filter(m => m.actions.length);
  g.fillStyle = need.length ? AMBER : '#3FB28F'; g.font = `700 16px ${FONT}`;
  g.textAlign = 'right';
  g.fillText(need.length ? `${need.length} need an answer` : 'none need an answer', W - 16, 114);
  g.textAlign = 'left';
  const colour = (tray: string) => depts.find(d => `unit:${d.id}` === tray)?.color ?? '#6FE3E0';
  const rows = Math.max(1, Math.floor((H - 136) / 42));
  [...need, ...mail.filter(m => !m.actions.length)].slice(0, rows).forEach((m, i) => {
    const y = 136 + i * 42;
    g.fillStyle = i % 2 ? '#12283A' : TILE; g.fillRect(10, y, W - 20, 36);
    const asks = m.actions.length > 0;
    g.fillStyle = asks ? AMBER : colour(m.from_tray); g.fillRect(18, y + 12, 12, 12);
    g.fillStyle = asks ? '#FFD596' : TEXT; g.font = `500 16px ${FONT_BODY}`;
    g.fillText(clip(g, m.subject, W - 70), 40, y + 24);
  });
  if (!mail.length) { g.fillStyle = MUTED; g.font = `500 16px ${FONT_BODY}`; g.fillText('Nothing waiting.', 18, 160); }
}

function boardScreen(g: CanvasRenderingContext2D, mine: Department[], boards: Record<string, Widget[]>): void {
  g.fillStyle = BG; g.fillRect(0, 0, W, H);
  if (!mine.length) return;
  const th = (H - 8 * (mine.length + 1)) / mine.length;
  mine.forEach((d, i) => {
    const y = 8 + i * (th + 8);
    header(g, d.name, d.color, 8, y, W - 16, 30);
    const all = boards[d.id] ?? [];
    // Real widgets first; a board with only notes shows its notes.
    const real = all.filter(w => w.kind !== 'note');
    const shown = (real.length ? real : all).slice(0, 4);
    const cols = shown.length > 1 ? 2 : 1, rows = Math.ceil(shown.length / cols) || 1;
    const cw = (W - 16 - 8 * (cols - 1)) / cols, ch = (th - 38 - 8 * (rows - 1)) / rows;
    if (!shown.length) { g.fillStyle = MUTED; g.font = `500 14px ${FONT_BODY}`; g.fillText('No board yet', 16, y + 56); }
    shown.forEach((w, j) => drawWidget(g, w, 8 + (j % cols) * (cw + 8), y + 38 + Math.floor(j / cols) * (ch + 8), cw, ch, d.color));
  });
}

/** One widget in a box, small. */
export function drawWidget(g: CanvasRenderingContext2D, w: Widget, x: number, y: number, ww: number, hh: number, color: string): void {
  g.save();
  g.fillStyle = TILE; g.fillRect(x, y, ww, hh);
  g.fillStyle = MUTED; g.font = `600 14px ${FONT}`;
  g.fillText(clip(g, w.title, ww - 16), x + 8, y + 18);
  const top = y + 26, ih = hh - 32;
  switch (w.kind) {
    case 'number': {
      const size = Math.max(14, Math.min(ih * 0.7, 40));
      g.fillStyle = color; g.font = `700 ${size}px ${FONT}`;
      g.fillText(clip(g, w.value, ww - 16), x + 8, top + size);
      if (w.sub && ih > size + 14) { g.fillStyle = MUTED; g.font = `500 12px ${FONT_BODY}`; g.fillText(clip(g, w.sub, ww - 16), x + 8, y + hh - 8); }
      break;
    }
    case 'progress': {
      const k = Math.min(1, w.value / (w.max || 1));
      g.fillStyle = '#1B3A50'; g.fillRect(x + 8, top + ih / 2 - 8, ww - 16, 16);
      g.fillStyle = color; g.fillRect(x + 8, top + ih / 2 - 8, (ww - 16) * k, 16);
      break;
    }
    case 'bars': {
      const bars = w.bars.slice(0, 10);
      const max = Math.max(1, ...bars.map(b => b.max ?? b.value));
      const bw = (ww - 16) / Math.max(1, bars.length);
      bars.forEach((b, i) => { const bh = Math.max(2, (b.value / max) * ih); g.fillStyle = color; g.fillRect(x + 8 + i * bw + 2, top + ih - bh, bw - 4, bh); });
      if (!bars.length) { g.fillStyle = '#4C6A80'; g.font = `500 13px ${FONT_BODY}`; g.fillText('No data yet', x + 8, top + ih / 2); }
      break;
    }
    case 'line': {
      const ys = w.points.map(p => p.y), max = Math.max(1, ...ys), n = Math.max(1, ys.length - 1);
      g.strokeStyle = color; g.lineWidth = 3; g.beginPath();
      ys.forEach((v, i) => { const px = x + 8 + ((ww - 16) * i) / n, py = top + ih - (v / max) * (ih - 4); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      g.stroke();
      break;
    }
    case 'list':
      g.fillStyle = TEXT; g.font = `500 13px ${FONT_BODY}`;
      (w.items.length ? w.items : [{ text: 'Nothing yet' }]).slice(0, Math.max(1, Math.floor(ih / 18))).forEach((it, i) => g.fillText(clip(g, `• ${it.text}`, ww - 16), x + 8, top + 16 + i * 18));
      break;
    case 'note':
      g.fillStyle = '#B8C4D0'; g.font = `500 13px ${FONT_BODY}`;
      wrap(g, w.text, x + 8, top + 16, ww - 16, 16, Math.max(1, Math.floor(ih / 16)));
      break;
  }
  g.restore();
}

/** Today's brief on the hologram's three panels: the day and its status, then each unit's line. */
function briefPanels(b: Brief | null): void {
  for (let i = 0; i < 3; i++) {
    const m = briefPanel(i);
    const img = (m.map as THREE.CanvasTexture).image as HTMLCanvasElement;
    const g = img.getContext('2d')!;
    // Laid out at 192 × 256, whatever the canvas's real size.
    const cv = { width: 192, height: 256 };
    g.setTransform(img.width / cv.width, 0, 0, img.height / cv.height, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = 'rgba(111,227,224,0.25)'; g.fillRect(0, 0, cv.width, cv.height);
    g.strokeStyle = 'rgba(111,227,224,0.9)'; g.lineWidth = 4; g.strokeRect(2, 2, cv.width - 4, cv.height - 4);
    g.fillStyle = 'rgba(230,252,250,0.98)';
    if (b && i === 0) {
      g.font = `700 20px ${FONT}`; g.fillText("TODAY'S BRIEF", 14, 34);
      g.font = `600 16px ${FONT}`; g.fillText(b.day, 14, 60);
      g.font = `500 15px ${FONT_BODY}`;
      wrap(g, b.status === 'not_started' ? `Put together at ${b.time}` : b.status === 'sent' ? 'Sent to you' : `Being put together (${b.status})`, 14, 96, cv.width - 28, 20, 3);
    } else if (b) {
      b.lines.slice((i - 1) * 3, i * 3).forEach((l, k) => {
        g.font = `700 15px ${FONT}`; g.fillText(clip(g, l.name.toUpperCase(), cv.width - 28), 14, 32 + k * 76);
        g.font = `500 13px ${FONT_BODY}`; wrap(g, l.text ?? 'Waiting for its line', 14, 52 + k * 76, cv.width - 28, 16, 3);
      });
    }
    (m.map as THREE.CanvasTexture).needsUpdate = true;
  }
}
