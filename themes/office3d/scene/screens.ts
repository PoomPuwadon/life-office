// Pictures for screens, drawn in code. Until a screen has real content
// (step d) it shows a quiet dashboard in the right colours: my mail screen in
// amber, each board screen with a tile per department in that department's
// colour and name, and the brief panels for the hologram.

import { shareOut, type Department } from '../layout/layout.ts';
import { rng, THREE } from './kit.ts';

const cache = new Map<string, THREE.MeshBasicMaterial>();
/** The sketch's fonts (loaded by the page): headings and numbers, and running text. */
export const FONT = '"Chakra Petch", "IBM Plex Sans Thai", system-ui, sans-serif';
export const FONT_BODY = '"IBM Plex Sans Thai", "Noto Sans Thai", system-ui, sans-serif';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return [cv, cv.getContext('2d')!];
}

function material(cv: HTMLCanvasElement, transparent = false): THREE.MeshBasicMaterial {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map: t, toneMapped: false, transparent, side: transparent ? THREE.DoubleSide : THREE.FrontSide, depthWrite: !transparent });
}

function seed(s: string): () => number { return rng(s.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 100000); }

function bars(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, r: () => number, n = 6): void {
  const bw = (w - (n - 1) * 4) / n;
  for (let i = 0; i < n; i++) {
    const bh = h * (0.25 + r() * 0.75);
    g.fillStyle = color;
    g.globalAlpha = i === n - 1 ? 1 : 0.7;
    g.fillRect(x + i * (bw + 4), y + h - bh, bw, bh);
  }
  g.globalAlpha = 1;
}

function line(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, r: () => number): void {
  g.strokeStyle = color;
  g.lineWidth = 3;
  g.beginPath();
  for (let i = 0; i <= 8; i++) {
    const px = x + (w * i) / 8, py = y + h - (0.2 + r() * 0.7) * h;
    if (i) g.lineTo(px, py); else g.moveTo(px, py);
  }
  g.stroke();
}

function frame(g: CanvasRenderingContext2D, w: number, h: number, accent: string): void {
  g.fillStyle = '#0A1622';
  g.fillRect(0, 0, w, h);
  g.fillStyle = accent;
  g.fillRect(0, 0, w, 6);
}

/** Screens that carry a heading. */
const TITLES: Record<string, string> = { chief: 'CHIEF OF STAFF', memory: 'KNOWLEDGE AND HISTORY' };

/** A screen with nothing particular on it yet. */
export function standby(key: string, accent: string): THREE.MeshBasicMaterial {
  const hit = cache.get(`s:${key}`);
  if (hit) return hit;
  const [cv, g] = canvas(256, 160);
  const r = seed(key);
  frame(g, 256, 160, accent);
  const title = TITLES[key];
  if (title) {
    // A heading pushes the dashboard down a little.
    g.fillStyle = accent;
    g.font = `700 13px ${FONT}`;
    g.fillText(title, 10, 20);
    g.translate(0, 10);
    g.scale(1, 0.93);
  }
  g.fillStyle = '#10283A'; g.fillRect(10, 18, 112, 70); g.fillRect(134, 18, 112, 70); g.fillRect(10, 98, 236, 52);
  bars(g, 18, 26, 96, 56, accent, r);
  line(g, 140, 26, 100, 56, '#6FE3E0', r);
  for (let i = 0; i < 4; i++) {
    g.fillStyle = '#1B3A50'; g.fillRect(16, 104 + i * 11, 224, 8);
    g.fillStyle = '#3E6A85'; g.fillRect(24, 106 + i * 11, 40 + r() * 140, 4);
  }
  const m = material(cv);
  cache.set(`s:${key}`, m);
  return m;
}

/** My mail screen: what waits on me. */
function mailPicture(): THREE.MeshBasicMaterial {
  const [cv, g] = canvas(256, 320);
  const r = seed('mail');
  frame(g, 256, 320, '#F2A93B');
  g.fillStyle = '#F2A93B';
  g.font = `700 18px ${FONT}`;
  g.fillText('MAIL FOR YOU', 14, 34);
  for (let i = 0; i < 7; i++) {
    const y = 52 + i * 36;
    g.fillStyle = i % 2 ? '#12283A' : '#0F2233';
    g.fillRect(10, y, 236, 30);
    g.fillStyle = ['#F2A93B', '#6FE3E0', '#FF6B6B', '#3FB28F'][i % 4];
    g.fillRect(16, y + 9, 12, 12);
    g.fillStyle = '#4C7A96';
    g.fillRect(38, y + 8, 80 + r() * 110, 5);
    g.fillStyle = '#2E5068';
    g.fillRect(38, y + 18, 50 + r() * 80, 4);
  }
  return material(cv);
}

/** One board screen: a tile per department in its colour, with its name. */
function boardPicture(depts: Department[], key: string): THREE.MeshBasicMaterial {
  const [cv, g] = canvas(256, 320);
  const r = seed(key);
  frame(g, 256, 320, depts.length === 1 ? depts[0].color : '#6FE3E0');
  const n = Math.max(1, depts.length);
  const th = (320 - 14 - 8 * n) / n;
  depts.forEach((d, i) => {
    const y = 14 + i * (th + 8);
    g.fillStyle = '#0F2233';
    g.fillRect(8, y, 240, th);
    g.fillStyle = d.color;
    g.fillRect(8, y, 240, 26);
    g.fillStyle = '#0A1622';
    g.font = `700 16px ${FONT}`;
    g.fillText(d.name.toUpperCase().slice(0, 22), 16, y + 19);
    const ih = th - 40;
    if (ih > 20) {
      bars(g, 16, y + 34, 108, ih, d.color, r, 5);
      line(g, 134, y + 34, 106, ih, d.color, r);
    }
  });
  return material(cv);
}

/** One floating panel of the brief, for the hologram (see-through). */
export function briefPanel(i: number): THREE.MeshBasicMaterial {
  const hit = cache.get(`b:${i}`);
  if (hit) return hit;
  // Twice the resolution, so the brief stays crisp in the first-person view.
  const [cv, g] = canvas(384, 512);
  g.scale(2, 2);
  const r = seed(`brief${i}`);
  g.clearRect(0, 0, 192, 256);
  g.fillStyle = 'rgba(111,227,224,0.3)';
  g.fillRect(0, 0, 192, 256);
  g.strokeStyle = 'rgba(111,227,224,0.9)';
  g.lineWidth = 4;
  g.strokeRect(2, 2, 188, 252);
  g.fillStyle = i === 0 ? 'rgba(242,169,59,0.95)' : 'rgba(111,227,224,0.95)';
  g.fillRect(14, 16, 110, 12);
  for (let k = 0; k < 9; k++) {
    g.fillStyle = 'rgba(215,250,248,0.95)';
    g.fillRect(14, 44 + k * 22, 60 + r() * 100, 7);
  }
  const m = material(cv, true);
  m.opacity = 0.9;
  m.blending = THREE.AdditiveBlending;
  cache.set(`b:${i}`, m);
  return m;
}

/**
 * The picture for a screen id: `mail`, `boards:k/n` (the k-th of n board
 * screens; departments are shared out between them in order, so every one
 * appears however many there are), `exams`, `grades`, `calories`, `protein`, or anything else as a
 * standby screen.
 */
export function picture(id: string, accent: string, depts: Department[]): THREE.MeshBasicMaterial {
  if (id === 'mail') return mailPicture();
  if (id === 'exams' || id === 'grades' || id === 'calories' || id === 'protein') return studyPicture(id, accent);
  const b = /^boards:(\d+)\/(\d+)$/.exec(id);
  if (b) {
    const k = Number(b[1]), n = Number(b[2]);
    const mine = shareOut(depts, n)[k] ?? [];
    return mine.length ? boardPicture(mine, id) : standby(id, accent);
  }
  return standby(id, accent);
}

/**
 * Boards that will show real data in step (d), as placeholders until then: an
 * exam countdown with empty digit boxes, grade bars per course, and a week of
 * calorie or protein bars against a dashed target line. No numbers, so none
 * can be mistaken for real data.
 */
function studyPicture(id: 'exams' | 'grades' | 'calories' | 'protein', accent: string): THREE.MeshBasicMaterial {
  const hit = cache.get(`e:${id}:${accent}`);
  if (hit) return hit;
  const [cv, g] = canvas(384, 176);
  const r = seed(id);
  const courses = [accent, '#F2D15C', '#F7A1C4', '#8EDB8E', '#7ED3F7'];
  frame(g, 384, 176, accent);
  g.fillStyle = accent;
  g.font = `800 20px ${FONT}`;
  g.fillText(id.toUpperCase(), 14, 34);
  if (id === 'calories' || id === 'protein') {
    for (let i = 0; i < 7; i++) {
      const h = 40 + r() * 70;
      g.fillStyle = id === 'calories' ? accent : '#6FE3E0';
      g.fillRect(28 + i * 48, 160 - h, 30, h);
    }
    g.strokeStyle = '#F2A93B';
    g.setLineDash([8, 6]);
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(16, 82); g.lineTo(370, 82); g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#3E6A85'; g.fillRect(16, 160, 352, 2);
  } else if (id === 'exams') {
    for (let i = 0; i < 4; i++) {
      const y = 48 + i * 30;
      g.fillStyle = '#10283A'; g.fillRect(12, y, 360, 24);
      g.fillStyle = courses[i]; g.fillRect(12, y, 8, 24);
      g.fillStyle = '#3E6A85'; g.fillRect(30, y + 9, 90 + r() * 100, 6);
      for (let k = 0; k < 2; k++) { g.strokeStyle = '#6FE3E0'; g.lineWidth = 2; g.strokeRect(300 + k * 32, y + 3, 26, 18); }
      g.fillStyle = '#6FE3E0'; g.fillRect(306, y + 11, 14, 2); g.fillRect(338, y + 11, 14, 2);
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const h = 30 + r() * 90;
      g.fillStyle = courses[i];
      g.fillRect(30 + i * 68, 160 - h, 42, h);
    }
    g.fillStyle = '#3E6A85'; g.fillRect(20, 160, 344, 2);
  }
  const m = material(cv);
  cache.set(`e:${id}:${accent}`, m);
  return m;
}

/** A room's name on a slim wall screen, with a bar in its colour. */
export function nameSign(label: string, accent: string): THREE.MeshBasicMaterial {
  const key = `n:${label}:${accent}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [cv, g] = canvas(512, 96);
  g.fillStyle = '#0D1520';
  g.fillRect(0, 0, 512, 96);
  g.fillStyle = accent;
  g.fillRect(0, 0, 14, 96);
  g.fillStyle = '#E8F2F6';
  g.font = `800 46px ${FONT}`;
  g.fillText(label.toUpperCase().slice(0, 18), 34, 64);
  const m = material(cv);
  cache.set(key, m);
  return m;
}

/** A network graph: nodes joined by lines, a few bright, round one big hub. */
export function networkPicture(key: string, accent: string): THREE.MeshBasicMaterial {
  const hit = cache.get(`g:${key}`);
  if (hit) return hit;
  const [cv, g] = canvas(512, 288);
  const r = seed(key);
  g.fillStyle = '#081320';
  g.fillRect(0, 0, 512, 288);
  const nodes = Array.from({ length: 34 }, (_, i) => i === 0 ? { x: 256, y: 144 } : { x: 30 + r() * 452, y: 24 + r() * 240 });
  g.lineWidth = 1.5;
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i], b = r() < 0.45 ? nodes[0] : nodes[Math.floor(r() * nodes.length)];
    g.strokeStyle = r() < 0.3 ? `${accent}CC` : 'rgba(111,227,224,0.35)';
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
  }
  for (const [i, n] of nodes.entries()) {
    const big = i === 0;
    g.fillStyle = big ? accent : r() < 0.25 ? '#F2A93B' : '#6FE3E0';
    g.beginPath(); g.arc(n.x, n.y, big ? 12 : 3 + r() * 4, 0, Math.PI * 2); g.fill();
  }
  const m = material(cv);
  cache.set(`g:${key}`, m);
  return m;
}

/**
 * A texture that scrolls: columns of data (`stream`) or a ticker of prices
 * going up and down (`ticker`). Each call makes its own, so each screen can
 * scroll at its own pace by moving the texture's offset.
 */
export function scrolling(kind: 'stream' | 'ticker', accent: string, key: string): THREE.MeshBasicMaterial {
  const r = seed(key);
  if (kind === 'stream') {
    const [cv, g] = canvas(256, 512);
    g.fillStyle = '#071019';
    g.fillRect(0, 0, 256, 512);
    for (let col = 0; col < 8; col++) {
      for (let row = 0; row < 40; row++) {
        if (r() < 0.35) continue;
        g.fillStyle = r() < 0.15 ? accent : r() < 0.5 ? 'rgba(111,227,224,0.9)' : 'rgba(80,150,170,0.6)';
        g.fillRect(10 + col * 31, row * 12.8 + 2, 6 + r() * 18, 6);
      }
    }
    const m = material(cv);
    m.map!.wrapT = THREE.RepeatWrapping;
    return m;
  }
  const [cv, g] = canvas(1024, 64);
  g.fillStyle = '#05080D';
  g.fillRect(0, 0, 1024, 64);
  g.font = `700 30px ${FONT}`;
  let x = 10;
  while (x < 1000) {
    const up = r() < 0.6;
    const label = ['SET', 'GOLD', 'THB', 'BTC', 'USD', 'OIL', 'BOND'][Math.floor(r() * 7)];
    g.fillStyle = '#C9D4DE';
    g.fillText(label, x, 43);
    x += g.measureText(label).width + 10;
    g.fillStyle = up ? '#3FE38B' : '#FF6B6B';
    const v = `${up ? '▲' : '▼'}${(r() * 4).toFixed(2)}`;
    g.fillText(v, x, 43);
    x += g.measureText(v).width + 34;
  }
  const m = material(cv);
  m.map!.wrapS = THREE.RepeatWrapping;
  return m;
}

/** Big white numbers on a clear background, for things like plyo boxes. */
export function decal(text: string): THREE.MeshBasicMaterial {
  const key = `d:${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [cv, g] = canvas(128, 96);
  g.clearRect(0, 0, 128, 96);
  g.fillStyle = '#FFFFFF';
  g.font = `900 72px ${FONT}`;
  g.textAlign = 'center';
  g.fillText(text, 64, 76);
  const m = material(cv, true);
  m.side = THREE.FrontSide;
  m.depthWrite = false;
  cache.set(key, m);
  return m;
}
