// One adapter for every API provider (the Vercel AI SDK), the fake provider for
// tests and demo, spend tracking, retries with backoff and falling through the
// agent's provider list. Retries wait with queue delays, never by sleeping.

import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { APICallError, generateText, Output, stepCountIs, tool, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { z } from 'zod';
import type { JobCtx } from '../contract';
import type { Ctx } from '../ctx';
import { getFile } from '../data';
import { run, Tx } from '../db';
import type { JobDb } from '../jobs/create';
import { raiseSpendNotice } from '../jobs/create';
import type { AgentDef } from '../registry/types';
import { SHARED_TOOLS } from '../tools';
import { bkkDay } from '../time';
import { newId, parseJson } from '../util';
import { costOf, modelKey, type ModelRow } from './models';
import { capReached, keyIsSet, providerPlan, type PlanEntry } from './plan';

export const MAX_ATTEMPTS = 3;
const BACKOFF = [10, 60];

/** Try again later; the job goes back on the queue with a delay. */
export class RetryLater extends Error {
  seconds: number;
  constructor(seconds: number) { super(`retry in ${seconds}s`); this.seconds = seconds; }
}

/** No provider can run this now (spend cap, PC offline, no model): the job waits without failing. */
export class WaitForProvider extends Error {
  reason: string;
  constructor(reason: string) { super(reason); this.reason = reason; }
}

/* ---------------- fake provider ---------------- */

export type FakeOutcome = 'ok' | 'retryable' | 'fatal';
/** Tests can make the fake provider fail for a given provider. */
export const fakeHooks: { outcome: (provider: string, model: string) => FakeOutcome } = { outcome: () => 'ok' };

function fakeModel(provider: string, model: string, answer: () => string): LanguageModel {
  return new MockLanguageModelV4({
    provider: `fake:${provider}`,
    modelId: model,
    doGenerate: async () => {
      const o = fakeHooks.outcome(provider, model);
      if (o !== 'ok') {
        throw new APICallError({
          message: o === 'retryable' ? 'Fake provider is overloaded' : 'Fake provider refused the request',
          url: 'fake://provider', requestBodyValues: {}, statusCode: o === 'retryable' ? 529 : 400, isRetryable: o === 'retryable',
        });
      }
      return {
        content: [{ type: 'text', text: answer() }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 120, noCache: 120, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 40, text: 40, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
}

function realModel(ctx: Ctx, e: PlanEntry): LanguageModel {
  const env = ctx.env;
  switch (e.provider) {
    case 'anthropic-api': return createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(e.model!);
    case 'openai-api': return createOpenAI({ apiKey: env.OPENAI_API_KEY })(e.model!);
    case 'google-api': return createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY })(e.model!);
    case 'openrouter-api': return createOpenRouter({ apiKey: env.OPENROUTER_API_KEY })(e.model!);
    default: throw new Error(`${e.provider} is not an API provider`);
  }
}

/* ---------------- spend ---------------- */

async function recordUsage(ctx: Ctx, jobId: string | null, row: ModelRow, input: number, output: number, cacheRead: number): Promise<number> {
  const cost = costOf(row, input, output);
  await new Tx(ctx)
    .run(`INSERT INTO usage (id, job_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cost_usd, day, at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, newId(), jobId, row.provider, row.model, input, output, cacheRead, cost, bkkDay(ctx.now()), ctx.now())
    .event('spend.updated', { provider: row.provider, model: row.model, cost_usd: cost, input_tokens: input, output_tokens: output, job: jobId })
    .commit();
  if (row.provider !== 'claude-local' && (await capReached(ctx))) await raiseSpendNotice(ctx);
  return cost;
}

/** "Try it" on the Models page: one tiny request to check the model ID works. Counts toward today's spend. */
export async function tryModel(ctx: Ctx, row: ModelRow): Promise<{ ok: boolean; latency_ms: number; cost_usd: number; reply?: string; error?: string }> {
  if (row.provider === 'claude-local') return { ok: false, latency_ms: 0, cost_usd: 0, error: 'Models on your PC can be tried once the local runner exists (phase 5).' };
  const entry: PlanEntry = { provider: row.provider, model: row.model, row, paid: true, available: true, reason: null };
  if (!keyIsSet(ctx, row.provider)) return { ok: false, latency_ms: 0, cost_usd: 0, error: 'Its API key is not set.' };
  if (await capReached(ctx)) return { ok: false, latency_ms: 0, cost_usd: 0, error: 'The daily spend cap is reached (or not set), so paid calls are off.' };
  const model = ctx.fake ? fakeModel(row.provider, row.model, () => 'OK') : realModel(ctx, entry);
  const start = Date.now();
  try {
    const r = await generateText({ model, prompt: 'Reply with the single word OK.', maxRetries: 0, maxOutputTokens: 16 });
    const cost = await recordUsage(ctx, null, row, r.usage.inputTokens ?? 0, r.usage.outputTokens ?? 0, 0);
    return { ok: true, latency_ms: Date.now() - start, cost_usd: cost, reply: r.text.slice(0, 100) };
  } catch (e) {
    return { ok: false, latency_ms: Date.now() - start, cost_usd: 0, error: e instanceof Error ? e.message.slice(0, 300) : String(e) };
  }
}

/* ---------------- the call ---------------- */

export interface ModelRequest {
  system?: string;
  prompt: string;
  images?: string[];
  tools?: string[];
  maxSteps?: number;
  schema?: z.ZodType;
  fake: () => unknown;
}

export interface CallState { attempts: Record<string, number> }

export function loadCallState(job: JobDb): CallState {
  return { attempts: parseJson<Record<string, number>>(job.provider_state, {}) };
}

async function buildMessages(ctx: Ctx, req: ModelRequest): Promise<ModelMessage[]> {
  if (!req.images?.length) return [{ role: 'user', content: req.prompt }];
  const parts: Exclude<ModelMessage & { role: 'user' }, string>['content'] = [{ type: 'text', text: req.prompt }];
  for (const id of req.images) {
    const f = await getFile(ctx, id);
    if (f) (parts as unknown[]).push({ type: 'image', image: new Uint8Array(f.bytes), mediaType: f.ref.content_type ?? undefined });
  }
  return [{ role: 'user', content: parts }];
}

function buildTools(jctx: JobCtx, agent: AgentDef, unitTools: { name: string; description: string; input: z.ZodType; run(c: JobCtx, i: unknown): Promise<unknown> }[], names: string[] | undefined): ToolSet | undefined {
  const allowed = (names ?? agent.tools).filter(n => agent.tools.includes(n));
  if (!allowed.length) return undefined;
  const set: ToolSet = {};
  for (const name of allowed) {
    const def = SHARED_TOOLS.find(t => t.name === name) ?? unitTools.find(t => t.name === name);
    if (!def) continue;
    set[name] = tool({
      description: def.description,
      inputSchema: def.input,
      execute: async (input: unknown) => {
        await jctx.step(`Used ${name}`, name);
        return def.run(jctx, input);
      },
    });
  }
  return set;
}

/**
 * Runs one model call for a job, trying the agent's providers in order.
 * Retryable errors wait (RetryLater) up to MAX_ATTEMPTS per provider, then fall through.
 */
export async function callModel(ctx: Ctx, job: JobDb, agent: AgentDef, jctx: JobCtx, state: CallState, req: ModelRequest): Promise<unknown> {
  const plan = await providerPlan(ctx, agent.id);
  const unitTools = ctx.reg.tools(job.unit_id);
  for (const e of plan) {
    if (!e.row || !e.available) continue;
    const key = modelKey(e.provider, e.model!);
    if ((state.attempts[key] ?? 0) >= MAX_ATTEMPTS) continue;
    if (e.provider === 'claude-local') continue; // The local runner path arrives in phase 5.
    const model = ctx.fake
      ? fakeModel(e.provider, e.model!, () => { const v = req.fake(); return typeof v === 'string' ? v : JSON.stringify(v); })
      : realModel(ctx, e);
    await jctx.step(`Asked ${e.row.name}`, 'model');
    try {
      const result = await generateText({
        model,
        system: req.system,
        messages: await buildMessages(ctx, req),
        tools: buildTools(jctx, agent, unitTools, req.tools),
        stopWhen: stepCountIs(req.maxSteps ?? 8),
        maxRetries: 0,
        ...(req.schema ? { output: Output.object({ schema: req.schema }) } : {}),
      });
      for (const s of result.steps) {
        const u = s.usage;
        await recordUsage(ctx, job.id, e.row, u.inputTokens ?? 0, u.outputTokens ?? 0, u.inputTokenDetails?.cacheReadTokens ?? 0);
      }
      await run(ctx, 'UPDATE jobs SET provider = ?, model = ? WHERE id = ?', e.provider, e.model, job.id);
      return req.schema ? result.output : result.text;
    } catch (err) {
      const retryable = APICallError.isInstance(err) ? err.isRetryable : !(err instanceof Error && /schema|parse|invalid/i.test(err.message));
      const n = (state.attempts[key] ?? 0) + 1;
      state.attempts[key] = retryable ? n : MAX_ATTEMPTS;
      const why = err instanceof Error ? err.message : String(err);
      await jctx.step(`${e.row.name} failed: ${why.slice(0, 160)}`, 'model');
      if (retryable && n < MAX_ATTEMPTS) throw new RetryLater(BACKOFF[Math.min(n - 1, BACKOFF.length - 1)]);
    }
  }
  if (plan.some(e => e.reason === 'spend_cap')) throw new WaitForProvider('spend_cap');
  if (!plan.some(e => e.row && !e.row.retired_at)) throw new WaitForProvider('no_model');
  if (plan.some(e => e.reason === 'offline' || e.reason === 'limited')) throw new WaitForProvider('provider_offline');
  const tried = plan.filter(e => e.row).map(e => `${e.row!.name}${e.reason ? ` (${e.reason.replace('_', ' ')})` : ''}`);
  throw new Error(`No provider could do this job. Tried: ${tried.join(', ') || 'nothing'}.`);
}
