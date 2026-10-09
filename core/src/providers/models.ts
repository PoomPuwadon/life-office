// The models table (managed on the admin panel's Models page) and each agent's
// provider list. No model is ever chosen for you: an agent file lists only the
// order of providers.

import { z } from 'zod';
import type { Capability } from '../contract';
import type { Ctx } from '../ctx';
import { all, first, Tx } from '../db';
import { getSetting, putSetting } from '../settings';
import { UserError, joinAnd } from '../util';

export const PROVIDERS = {
  'claude-local': { name: 'Your PC', key: null as string | null, paid: false },
  'anthropic-api': { name: 'Anthropic API', key: 'ANTHROPIC_API_KEY', paid: true },
  'openai-api': { name: 'OpenAI API', key: 'OPENAI_API_KEY', paid: true },
  'google-api': { name: 'Google API', key: 'GOOGLE_GENERATIVE_AI_API_KEY', paid: true },
  'openrouter-api': { name: 'OpenRouter', key: 'OPENROUTER_API_KEY', paid: true },
} as const;
export type ProviderId = keyof typeof PROVIDERS;
export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];
export const isProvider = (p: string): p is ProviderId => p in PROVIDERS;

export interface ModelRow {
  id: string;
  provider: ProviderId;
  model: string;
  name: string;
  images: number;
  tools: number;
  input_usd_per_m: number | null;
  output_usd_per_m: number | null;
  long_prompt_tokens: number | null;
  long_input_usd_per_m: number | null;
  long_output_usd_per_m: number | null;
  note: string | null;
  source: string;
  created_at: number;
  updated_at: number | null;
  retired_at: number | null;
}

export const modelKey = (provider: string, model: string): string => `${provider}:${model}`;
export const hasCap = (m: ModelRow, c: Capability): boolean => (c === 'images' ? !!m.images : !!m.tools);

export async function listModels(ctx: Ctx, includeRetired = true): Promise<ModelRow[]> {
  return all<ModelRow>(ctx, `SELECT * FROM models ${includeRetired ? '' : 'WHERE retired_at IS NULL'} ORDER BY provider, created_at, name`);
}

export async function getModel(ctx: Ctx, provider: string, model: string): Promise<ModelRow | null> {
  return first<ModelRow>(ctx, 'SELECT * FROM models WHERE provider = ? AND model = ?', provider, model);
}

export interface ProviderEntry { provider: ProviderId; model: string | null }

export const providerListSchema = z.array(z.object({
  provider: z.string(),
  model: z.string().trim().min(1).nullable(),
})).max(10);

/** An agent's provider list: your choice from the admin panel, or the order in its file with no models. */
export async function agentProviders(ctx: Ctx, agentId: string): Promise<ProviderEntry[]> {
  const saved = await getSetting<ProviderEntry[]>(ctx, `agent:${agentId}`, 'providers');
  if (saved) return saved.filter(e => isProvider(e.provider));
  const def = ctx.reg.agent(agentId)?.agent;
  return (def?.providers ?? []).filter(isProvider).map(p => ({ provider: p, model: null }));
}

/** Saves an agent's list, refusing any model that lacks something the agent needs. */
export async function setAgentProviders(ctx: Ctx, agentId: string, list: unknown): Promise<ProviderEntry[]> {
  const found = ctx.reg.agent(agentId);
  if (!found) throw new UserError('There is no such agent.', 404);
  if (found.agent.kind !== 'llm') throw new UserError(`${found.agent.name} runs a script and makes no model calls.`);
  const parsed = providerListSchema.safeParse(list);
  if (!parsed.success) throw new UserError('The provider list is not valid.');
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const e of parsed.data) {
    if (!isProvider(e.provider)) throw new UserError(`Unknown provider "${e.provider}".`);
    if (seen.has(e.provider)) throw new UserError(`${PROVIDERS[e.provider].name} is in the list twice.`);
    seen.add(e.provider);
    if (!e.model) continue;
    const m = await getModel(ctx, e.provider, e.model);
    if (!m) throw new UserError(`${e.model} is not on the Models page. Add it there first.`);
    if (m.retired_at) throw new UserError(`${m.name} is retired. Restore it on the Models page, or choose another.`);
    const missing = found.agent.needs.filter(n => !hasCap(m, n));
    if (missing.length) problems.push(`${m.name} can’t ${missing.map(n => (n === 'images' ? 'read images' : 'use tools')).join(' or ')}, and ${found.agent.name} needs ${joinAnd(missing)}.`);
  }
  if (problems.length) throw new UserError(problems.join(' '), 422);
  const value = parsed.data.map(e => ({ provider: e.provider as ProviderId, model: e.model }));
  await putSetting(ctx, { scope: `agent:${agentId}`, key: 'providers', value }, providerListSchema, `${found.agent.name}: providers`);
  return value;
}

/** Agents whose saved list uses a model. */
export async function agentsUsing(ctx: Ctx, provider: string, model: string): Promise<string[]> {
  const out: string[] = [];
  for (const { agent } of ctx.reg.agents()) {
    if (agent.kind !== 'llm') continue;
    const list = await agentProviders(ctx, agent.id);
    if (list.some(e => e.provider === provider && e.model === model)) out.push(agent.id);
  }
  return out;
}

const price = z.number().finite().min(0).nullable().optional();
export const modelInputSchema = z.object({
  provider: z.string(),
  model: z.string().trim().min(1).max(200),
  name: z.string().trim().max(200).optional(),
  images: z.boolean(),
  tools: z.boolean(),
  input_usd_per_m: price,
  output_usd_per_m: price,
  long_prompt_tokens: z.number().int().positive().nullable().optional(),
  long_input_usd_per_m: price,
  long_output_usd_per_m: price,
  note: z.string().trim().max(500).nullable().optional(),
});
export type ModelInput = z.infer<typeof modelInputSchema>;

function checkPrices(provider: ProviderId, m: { input_usd_per_m?: number | null; output_usd_per_m?: number | null }): void {
  if (PROVIDERS[provider].paid && (m.input_usd_per_m == null || m.output_usd_per_m == null)) {
    throw new UserError('Enter both prices, in dollars per million tokens. Use 0 for a free model.');
  }
}

export async function addModel(ctx: Ctx, input: unknown): Promise<ModelRow> {
  const p = modelInputSchema.safeParse(input);
  if (!p.success) throw new UserError(`The model is not valid: ${p.error.issues[0]?.message}`);
  const m = p.data;
  if (!isProvider(m.provider)) throw new UserError(`Unknown provider "${m.provider}". Providers come with the code.`);
  checkPrices(m.provider, m);
  const existing = await getModel(ctx, m.provider, m.model);
  if (existing) throw new UserError(existing.retired_at ? 'That model is already listed but retired. Restore it instead.' : 'That model is already listed.', 409);
  const id = modelKey(m.provider, m.model);
  const paid = PROVIDERS[m.provider].paid;
  await new Tx(ctx)
    .run(`INSERT INTO models (id, provider, model, name, images, tools, input_usd_per_m, output_usd_per_m, long_prompt_tokens,
          long_input_usd_per_m, long_output_usd_per_m, note, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'panel', ?)`,
      id, m.provider, m.model, m.name || m.model, m.images ? 1 : 0, m.tools ? 1 : 0,
      paid ? m.input_usd_per_m : null, paid ? m.output_usd_per_m : null, m.long_prompt_tokens ?? null,
      paid ? m.long_input_usd_per_m ?? null : null, paid ? m.long_output_usd_per_m ?? null : null, m.note ?? null, ctx.now())
    .event('model.added', { id, provider: m.provider, model: m.model, name: m.name || m.model })
    .commit();
  return (await getModel(ctx, m.provider, m.model))!;
}

export async function editModel(ctx: Ctx, id: string, input: unknown): Promise<ModelRow> {
  const cur = await first<ModelRow>(ctx, 'SELECT * FROM models WHERE id = ?', id);
  if (!cur) throw new UserError('That model is not listed.', 404);
  const p = modelInputSchema.partial().safeParse(input);
  if (!p.success) throw new UserError(`The change is not valid: ${p.error.issues[0]?.message}`);
  const d = p.data;
  const pick = <K extends keyof ModelInput>(k: K, fallback: unknown) => (d[k] !== undefined ? d[k] : fallback);
  const m = {
    name: pick('name', cur.name) as string | undefined,
    input_usd_per_m: pick('input_usd_per_m', cur.input_usd_per_m) as number | null,
    output_usd_per_m: pick('output_usd_per_m', cur.output_usd_per_m) as number | null,
    long_prompt_tokens: pick('long_prompt_tokens', cur.long_prompt_tokens) as number | null,
    long_input_usd_per_m: pick('long_input_usd_per_m', cur.long_input_usd_per_m) as number | null,
    long_output_usd_per_m: pick('long_output_usd_per_m', cur.long_output_usd_per_m) as number | null,
    note: pick('note', cur.note) as string | null,
  };
  const images = d.images !== undefined ? d.images : !!cur.images;
  const tools = d.tools !== undefined ? d.tools : !!cur.tools;
  checkPrices(cur.provider, m);
  const lost: Capability[] = [];
  if (cur.images && !images) lost.push('images');
  if (cur.tools && !tools) lost.push('tools');
  if (lost.length) {
    const users = (await agentsUsing(ctx, cur.provider, cur.model)).map(a => ctx.reg.agent(a)!.agent).filter(a => a.needs.some(n => lost.includes(n)));
    if (users.length) throw new UserError(`${joinAnd(users.map(a => a.name))} ${users.length === 1 ? 'uses this model and needs' : 'use this model and need'} what you turned off. Choose another model for ${users.length === 1 ? 'it' : 'them'} first.`, 422);
  }
  await new Tx(ctx)
    .run(`UPDATE models SET name = ?, images = ?, tools = ?, input_usd_per_m = ?, output_usd_per_m = ?, long_prompt_tokens = ?,
          long_input_usd_per_m = ?, long_output_usd_per_m = ?, note = ?, updated_at = ? WHERE id = ?`,
      m.name || cur.model, images ? 1 : 0, tools ? 1 : 0, m.input_usd_per_m ?? null, m.output_usd_per_m ?? null, m.long_prompt_tokens ?? null,
      m.long_input_usd_per_m ?? null, m.long_output_usd_per_m ?? null, m.note ?? null, ctx.now(), id)
    .event('model.changed', { id, name: m.name || cur.model })
    .commit();
  return (await first<ModelRow>(ctx, 'SELECT * FROM models WHERE id = ?', id))!;
}

export async function retireModel(ctx: Ctx, id: string, retire: boolean): Promise<void> {
  const cur = await first<ModelRow>(ctx, 'SELECT * FROM models WHERE id = ?', id);
  if (!cur) throw new UserError('That model is not listed.', 404);
  if (retire) {
    const users = await agentsUsing(ctx, cur.provider, cur.model);
    if (users.length) {
      const names = users.map(u => ctx.reg.agent(u)!.agent.name);
      throw new UserError(`${joinAnd(names)} ${names.length === 1 ? 'uses' : 'use'} this model. Choose another model for ${names.length === 1 ? 'it' : 'them'} first.`, 409);
    }
  }
  await new Tx(ctx)
    .run('UPDATE models SET retired_at = ?, updated_at = ? WHERE id = ?', retire ? ctx.now() : null, ctx.now(), id)
    .event(retire ? 'model.retired' : 'model.restored', { id, name: cur.name })
    .commit();
}

/** Prices one call. Long prompts may cost more (e.g. Haiku 5.5 above 100K tokens). */
export function costOf(m: ModelRow, inputTokens: number, outputTokens: number): number {
  const long = m.long_prompt_tokens != null && inputTokens > m.long_prompt_tokens;
  const pin = (long ? m.long_input_usd_per_m : null) ?? m.input_usd_per_m ?? 0;
  const pout = (long ? m.long_output_usd_per_m : null) ?? m.output_usd_per_m ?? 0;
  return (inputTokens * pin + outputTokens * pout) / 1e6;
}
