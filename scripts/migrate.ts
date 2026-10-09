// Applies every migration in generated/migrations/ (the core's plus each unit's
// own) to the live and demo databases. Run `npm run gen` first (the npm scripts
// do). Usage: node scripts/migrate.ts --local | --remote

import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const where = process.argv.includes('--remote') ? '--remote' : '--local';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

for (const db of ['life-office', 'life-office-demo']) {
  console.log(`Migrating ${db} (${where.slice(2)})…`);
  const r = spawnSync(npx, ['wrangler', 'd1', 'migrations', 'apply', db, where, '-c', 'wrangler.jsonc'], {
    cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, CI: '1' },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
