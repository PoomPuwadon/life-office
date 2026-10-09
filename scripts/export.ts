// Backup: downloads a SQL dump of the live database into backups/ (git-ignored).
// Needs `npx wrangler login`. Files in R2 are copied separately; see the README.
// Usage: node scripts/export.ts

import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const dir = join(ROOT, 'backups');
mkdirSync(dir, { recursive: true });
const stamp = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16).replace(/[:T]/g, '-');
const out = join(dir, `life-office-${stamp}.sql`);
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const r = spawnSync(npx, ['wrangler', 'd1', 'export', 'life-office', '--remote', '--output', out, '-c', 'wrangler.jsonc'], {
  cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32',
});
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`Saved ${out}`);
console.log('Copy the file buckets too (see README, "Backup"): life-office-files and, from phase 2, life-office-slips.');
