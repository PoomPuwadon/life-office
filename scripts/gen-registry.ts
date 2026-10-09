// Builds generated/registry.ts from the folder list: hq/ plus every folder in
// departments/ whose name does not start with "_". Also writes
// generated/registry.test.ts (the same plus test fixtures) and collects every
// migration into generated/migrations/ for wrangler.
//
// Run with: node scripts/gen-registry.ts

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'generated');
const SHARED_TOOLS = ['add_record', 'query_records', 'update_record', 'send_mail', 'read_memory', 'write_memory', 'get_setting', 'schedule'];
const PROVIDERS = ['claude-local', 'anthropic-api', 'openai-api', 'google-api', 'openrouter-api'];
const CAPABILITIES = ['images', 'tools'];
const URGENCIES = ['low', 'normal', 'urgent'];
const PLACE_KINDS = ['hq', 'rest', 'archive'];
const ID = /^[a-z][a-z0-9_]*$/;
const MODULE_FILES = ['forms', 'actions', 'settings', 'streaks', 'board', 'tools'];

const errors: string[] = [];
const fail = (where: string, msg: string) => { errors.push(`${where}: ${msg}`); };

const posix = (p: string) => p.split('\\').join('/');
const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)]);

function frontMatter(text: string, where: string): { head: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) { fail(where, 'missing a --- front matter header'); return { head: {}, body: text }; }
  return { head: (parseYaml(m[1]) ?? {}) as Record<string, unknown>, body: m[2].trim() };
}

interface UnitOut {
  data: Record<string, unknown>;
  imports: { name: string; path: string; slot: string }[];
}

function readUnit(dir: string, isHq: boolean): UnitOut | null {
  const folder = posix(relative(ROOT, dir)) + '/';
  const yamlPath = join(dir, 'department.yaml');
  if (!existsSync(yamlPath)) { fail(folder, 'missing department.yaml'); return null; }
  const y = (parseYaml(readFileSync(yamlPath, 'utf8')) ?? {}) as Record<string, unknown>;
  const folderName = dir.split(/[\\/]/).pop()!;
  const id = String(y.id ?? '');
  if (!ID.test(id)) fail(folder, `id "${id}" must be lower case letters, digits and _`);
  if (!isHq && id !== folderName) fail(folder, `id "${id}" must match the folder name "${folderName}"`);
  if (isHq && id !== 'hq') fail(folder, 'HQ must have id "hq"');
  if (!isHq && id === 'hq') fail(folder, 'the id "hq" is reserved for HQ');
  for (const k of ['name', 'color', 'description']) if (!y[k]) fail(folder, `department.yaml needs "${k}"`);

  const agents: Record<string, unknown>[] = [];
  const agentsDir = join(dir, 'agents');
  if (isDir(agentsDir)) {
    for (const f of readdirSync(agentsDir).filter(f => f.endsWith('.md')).sort()) {
      const where = `${folder}agents/${f}`;
      const { head, body } = frontMatter(readFileSync(join(agentsDir, f), 'utf8'), where);
      const key = String(head.id ?? f.replace(/\.md$/, ''));
      if (!ID.test(key)) fail(where, `agent id "${key}" must be lower case letters, digits and _`);
      const kind = String(head.kind ?? '');
      if (kind !== 'llm' && kind !== 'script') fail(where, 'kind must be llm or script');
      const providers = asList(head.providers);
      for (const p of providers) {
        if (p.includes(':')) fail(where, `"${p}": list providers only; you choose the model in the admin panel`);
        else if (!PROVIDERS.includes(p)) fail(where, `unknown provider "${p}" (known: ${PROVIDERS.join(', ')})`);
      }
      if (kind === 'script' && providers.length) fail(where, 'a script agent has no providers');
      const needs = asList(head.needs);
      for (const n of needs) if (!CAPABILITIES.includes(n)) fail(where, `unknown need "${n}" (known: ${CAPABILITIES.join(', ')})`);
      agents.push({
        id: `${id}.${key}`, key, name: String(head.name ?? key), kind, providers, needs,
        tools: asList(head.tools), prompt: body, file: posix(relative(ROOT, join(agentsDir, f))),
      });
    }
  }

  let mailAgent: string | null = y.mail_agent == null ? null : String(y.mail_agent);
  if (agents.length && !mailAgent) {
    if (agents.length === 1) mailAgent = String(agents[0].key);
    else fail(folder, 'several agents: department.yaml must say which one is mail_agent');
  }
  if (mailAgent && !agents.some(a => a.key === mailAgent)) fail(folder, `mail_agent "${mailAgent}" is not in agents/`);

  const mailKinds = (y.mail_kinds ?? {}) as Record<string, Record<string, unknown>>;
  for (const [k, v] of Object.entries(mailKinds)) {
    if (!URGENCIES.includes(String(v?.urgency))) fail(folder, `mail_kinds.${k}.urgency must be low, normal or urgent`);
    if (v?.push != null && v.push !== 'routine' && v.push !== 'none') fail(folder, `mail_kinds.${k}.push must be routine or none`);
  }
  const schedule = Array.isArray(y.schedule) ? y.schedule as Record<string, unknown>[] : [];
  for (const s of schedule) {
    if (!s.job) fail(folder, 'every schedule entry needs a job');
    if (!s.at && !s.at_setting) fail(folder, `schedule "${s.job}" needs at or at_setting`);
    if (s.at && !/^\d{2}:\d{2}$/.test(String(s.at))) fail(folder, `schedule "${s.job}": at must be HH:MM`);
  }

  const imports: UnitOut['imports'] = [];
  const handlersDir = join(dir, 'handlers');
  if (isDir(handlersDir)) {
    for (const f of readdirSync(handlersDir).filter(f => f.endsWith('.ts')).sort()) {
      imports.push({ name: '', path: posix(join(dir, 'handlers', f)), slot: 'handlers' });
    }
  }
  for (const m of MODULE_FILES) {
    const p = join(dir, `${m}.ts`);
    if (existsSync(p)) imports.push({ name: '', path: posix(p), slot: m });
  }

  const migrations: string[] = [];
  if (existsSync(join(dir, 'schema.sql'))) migrations.push(posix(join(dir, 'schema.sql')));
  const migDir = join(dir, 'migrations');
  if (isDir(migDir)) for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()) migrations.push(posix(join(migDir, f)));

  return {
    data: {
      id, name: String(y.name ?? id), color: String(y.color ?? '#888888'), description: String(y.description ?? ''),
      parent: y.parent == null ? null : String(y.parent), mail_agent: mailAgent,
      shares: asList(y.shares), inputs: asList(y.inputs), schedule, mail_kinds: mailKinds,
      folder, isHq, agents, migrations: migrations.map(m => posix(relative(ROOT, m))),
    },
    imports,
  };
}

function unitDirs(base: string): string[] {
  if (!isDir(base)) return [];
  return readdirSync(base).filter(n => !n.startsWith('_') && !n.startsWith('.') && isDir(join(base, n))).sort().map(n => join(base, n));
}

function build(withFixtures: boolean): { units: UnitOut[]; places: unknown[]; models: unknown[] } {
  const places = (parseYaml(readFileSync(join(ROOT, 'config', 'places.yaml'), 'utf8')) ?? []) as Record<string, unknown>[];
  const seen = new Set<string>();
  for (const p of places) {
    if (!ID.test(String(p.id))) fail('config/places.yaml', `place id "${p.id}" is not valid`);
    if (!PLACE_KINDS.includes(String(p.kind))) fail('config/places.yaml', `place "${p.id}" kind must be ${PLACE_KINDS.join(', ')}`);
    if (seen.has(String(p.id))) fail('config/places.yaml', `place "${p.id}" is listed twice`);
    seen.add(String(p.id));
  }
  if (!places.some(p => p.kind === 'hq')) fail('config/places.yaml', 'needs one place of kind hq');
  if (!places.some(p => p.kind === 'rest')) fail('config/places.yaml', 'needs at least one rest place');

  const models = (parseYaml(readFileSync(join(ROOT, 'config', 'models.yaml'), 'utf8')) ?? []) as Record<string, unknown>[];
  for (const m of models) {
    if (!PROVIDERS.includes(String(m.provider))) fail('config/models.yaml', `unknown provider "${m.provider}"`);
    if (!m.model || !m.name) fail('config/models.yaml', 'every model needs model and name');
  }

  const dirs = [join(ROOT, 'hq'), ...unitDirs(join(ROOT, 'departments'))];
  if (withFixtures) dirs.push(...unitDirs(join(ROOT, 'core', 'test', 'fixtures', 'departments')));
  const units = dirs.map(d => readUnit(d, d === join(ROOT, 'hq'))).filter((u): u is UnitOut => !!u);

  const ids = new Set<string>();
  for (const u of units) {
    const id = String(u.data.id);
    if (ids.has(id)) fail(String(u.data.folder), `unit id "${id}" is used twice`);
    ids.add(id);
  }
  for (const u of units) {
    const parent = u.data.parent as string | null;
    if (parent && !ids.has(parent)) fail(String(u.data.folder), `parent "${parent}" does not exist`);
    for (const a of u.data.agents as Record<string, unknown>[]) {
      for (const t of a.tools as string[]) {
        if (!SHARED_TOOLS.includes(t) && !u.imports.some(i => i.slot === 'tools')) {
          fail(String(a.file), `tool "${t}" is not a shared tool and this unit has no tools.ts`);
        }
      }
    }
  }
  return { units, places, models };
}

function emit(file: string, withFixtures: boolean): void {
  const { units, places, models } = build(withFixtures);
  if (errors.length) return;
  const lines: string[] = [
    '// Generated by scripts/gen-registry.ts. Do not edit.',
    "import type { RegistryData } from '../core/src/registry/types';",
  ];
  let n = 0;
  const unitCode: string[] = [];
  for (const u of units) {
    const slots: Record<string, string[]> = {};
    for (const imp of u.imports) {
      const name = `m${n++}`;
      const rel = posix(relative(OUT, imp.path)).replace(/\.ts$/, '');
      lines.push(`import * as ${name} from '${rel.startsWith('.') ? rel : './' + rel}';`);
      (slots[imp.slot] ??= []).push(name);
    }
    const mods = [`handlers: [${(slots.handlers ?? []).join(', ')}]`];
    for (const m of MODULE_FILES) if (slots[m]) mods.push(`${m}: ${slots[m][0]}`);
    unitCode.push(`    { ...${JSON.stringify(u.data)}, modules: { ${mods.join(', ')} } }`);
  }
  const hash = createHash('sha256').update(JSON.stringify({ places, models, units: units.map(u => [u.data, u.imports.map(i => i.path)]) })).digest('hex').slice(0, 16);
  lines.push('', 'export const registry: RegistryData = {', `  hash: '${hash}',`, `  places: ${JSON.stringify(places)},`,
    `  startingModels: ${JSON.stringify(models)},`, '  units: [', unitCode.join(',\n'), '  ],', '};', '');
  writeFileSync(join(OUT, file), lines.join('\n'));
}

function emitMigrations(): void {
  const dir = join(OUT, 'migrations');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const core = join(ROOT, 'core', 'migrations');
  for (const f of readdirSync(core).filter(f => f.endsWith('.sql')).sort()) copyFileSync(join(core, f), join(dir, f));
  const { units } = build(false);
  for (const u of units) {
    for (const m of u.data.migrations as string[]) {
      const base = m.endsWith('/schema.sql') ? '0000_schema.sql' : m.split('/').pop()!;
      copyFileSync(join(ROOT, m), join(dir, `u_${u.data.id}__${base}`));
    }
  }
}

mkdirSync(OUT, { recursive: true });
emit('registry.ts', false);
emit('registry.test.ts', true);
if (!errors.length) emitMigrations();
if (errors.length) {
  console.error(`Registry has ${errors.length} problem${errors.length === 1 ? '' : 's'}:`);
  for (const e of [...new Set(errors)]) console.error('  - ' + e);
  process.exit(1);
}
console.log('Registry written to generated/.');
