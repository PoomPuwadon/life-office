// Builds the static clients into public/: the plain client at /, the admin
// panel at /admin/, the 3D office theme at /office/, the service worker and
// manifest, and the app icons, which are drawn here in code (no image files
// in the repo).
//
// Run with: node scripts/build-clients.ts

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { build } from 'esbuild';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'public');
const C = (p: string) => join(ROOT, 'clients', p);
const T = (p: string) => join(ROOT, 'themes', p);

// Empty the folder rather than delete it: a running dev server keeps it open.
if (existsSync(OUT)) for (const e of readdirSync(OUT)) rmSync(join(OUT, e), { recursive: true, force: true });
for (const d of ['', 'admin', 'office', 'icons']) mkdirSync(join(OUT, d), { recursive: true });

await build({
  entryPoints: { plain: C('plain/main.ts'), 'admin/admin': C('admin/main.ts'), 'office/office': T('office3d/main.ts') },
  outdir: OUT,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  sourcemap: true,
  logLevel: 'warning',
});

copyFileSync(C('plain/index.html'), join(OUT, 'index.html'));
copyFileSync(C('admin/index.html'), join(OUT, 'admin/index.html'));
copyFileSync(C('admin/admin.css'), join(OUT, 'admin/admin.css'));
copyFileSync(T('office3d/index.html'), join(OUT, 'office/index.html'));
copyFileSync(T('office3d/office.css'), join(OUT, 'office/office.css'));
copyFileSync(C('pwa/sw.js'), join(OUT, 'sw.js'));
copyFileSync(C('pwa/manifest.webmanifest'), join(OUT, 'manifest.webmanifest'));
writeFileSync(join(OUT, '_headers'), [
  '/sw.js', '  Cache-Control: no-cache',
  '/manifest.webmanifest', '  Content-Type: application/manifest+json',
  '/*', '  X-Content-Type-Options: nosniff', '  Referrer-Policy: same-origin', '',
].join('\n'));

/* ---------------- icons ---------------- */

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
type Px = [number, number, number, number];
function png(size: number, pixel: (x: number, y: number) => Px): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) raw.set(pixel(x + 0.5, y + 0.5), y * (size * 4 + 1) + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const BG: Px = [0x15, 0x18, 0x1d, 255];
const AMBER: Px = [0xf2, 0xa9, 0x3b, 255];
const CYAN: Px = [0x6f, 0xe3, 0xe0, 255];
const CLEAR: Px = [0, 0, 0, 0];

/** Inside a rounded rectangle (all in 0..1 units). */
function inRound(u: number, v: number, x0: number, y0: number, x1: number, y1: number, r: number): boolean {
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.min(Math.max(u, x0 + r), x1 - r), cy = Math.min(Math.max(v, y0 + r), y1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}

/** A 3×3 grid of lit windows: an office seen from outside. `inset` leaves room for maskable crops. */
function windowAt(u: number, v: number, inset: number): 'amber' | 'cyan' | null {
  const span = 1 - 2 * inset, cell = span / 3, gap = cell * 0.18;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const x0 = inset + i * cell + gap / 2, y0 = inset + j * cell + gap / 2;
    if (inRound(u, v, x0, y0, x0 + cell - gap, y0 + cell - gap, cell * 0.14)) return i === 2 && j === 0 ? 'cyan' : 'amber';
  }
  return null;
}

function icon(size: number, maskable: boolean): Buffer {
  return png(size, (x, y) => {
    const u = x / size, v = y / size;
    if (!maskable && !inRound(u, v, 0, 0, 1, 1, 0.22)) return CLEAR;
    const w = windowAt(u, v, maskable ? 0.28 : 0.2);
    return w === 'amber' ? AMBER : w === 'cyan' ? CYAN : BG;
  });
}

writeFileSync(join(OUT, 'icons/icon-192.png'), icon(192, false));
writeFileSync(join(OUT, 'icons/icon-512.png'), icon(512, false));
writeFileSync(join(OUT, 'icons/maskable-512.png'), icon(512, true));
writeFileSync(join(OUT, 'icons/badge-96.png'), png(96, (x, y) => (windowAt(x / 96, y / 96, 0.12) ? [255, 255, 255, 255] : CLEAR)));

console.log('Clients built into public/.');
