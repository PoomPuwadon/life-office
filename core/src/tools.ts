// The core's shared tools. The API path and (in phase 5) the MCP endpoint call
// these same functions. A tool can only act through the core: it never runs
// commands or touches files on a PC.

import { z } from 'zod';
import type { JobCtx } from './contract';

export interface CoreTool {
  name: string;
  description: string;
  input: z.ZodType;
  run(ctx: JobCtx, input: any): Promise<unknown>;
}

const dataSchema = z.record(z.string(), z.unknown());

export const SHARED_TOOLS: CoreTool[] = [
  {
    name: 'add_record',
    description: 'Save a record (a fact this unit keeps, such as a transaction or a meal). Returns its id.',
    input: z.object({
      type: z.string().describe('Record type, lower case, e.g. transaction'),
      data: dataSchema,
      occurred_at: z.string().optional().describe('When it happened, ISO 8601. Defaults to now.'),
      key: z.string().optional().describe('A stable key so the same fact is never saved twice'),
    }),
    async run(ctx, i) {
      const at = i.occurred_at ? Date.parse(i.occurred_at) : undefined;
      const key = i.key ?? ctx.key(`add_record:${i.type}:${JSON.stringify(i.data)}:${i.occurred_at ?? ''}`);
      return { id: await ctx.records.add({ type: i.type, data: i.data, occurredAt: Number.isFinite(at) ? at : undefined, key }) };
    },
  },
  {
    name: 'query_records',
    description: "Read this unit's records, or another unit's shared records when owner is given.",
    input: z.object({
      type: z.string(),
      owner: z.string().optional(),
      from: z.string().optional().describe('YYYY-MM-DD, Bangkok'),
      to: z.string().optional().describe('YYYY-MM-DD, Bangkok'),
      limit: z.number().int().min(1).max(500).optional(),
    }),
    async run(ctx, i) {
      const f = { type: i.type, from: i.from, to: i.to, limit: i.limit ?? 100 };
      return i.owner && i.owner !== ctx.unit ? ctx.shared(i.owner, i.type, f) : ctx.records.list(f);
    },
  },
  {
    name: 'update_record',
    description: "Change one of this unit's records.",
    input: z.object({ id: z.string(), data: dataSchema }),
    async run(ctx, i) { await ctx.records.update(i.id, i.data); return { ok: true }; },
  },
  {
    name: 'send_mail',
    description: 'Send mail to me (to: "me"), to the chief of staff (to: "office") or to a unit (to: "unit:<id>"). A carrier takes it.',
    input: z.object({
      to: z.string(),
      subject: z.string().min(1).max(200),
      body: z.string().max(20000),
      kind: z.enum(['message', 'request', 'report']).optional(),
    }),
    async run(ctx, i) {
      const id = await ctx.send({ to: i.to, kind: i.kind ?? 'message', subject: i.subject, body: i.body, key: `tool-mail:${i.to}:${i.subject}` });
      return { mail: id };
    },
  },
  {
    name: 'read_memory',
    description: 'Search shared knowledge and history. Load only what the job needs.',
    input: z.object({
      q: z.string().optional(),
      kind: z.string().optional(),
      period: z.string().optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    async run(ctx, i) { return ctx.memory.read({ ...i, limit: i.limit ?? 10 }); },
  },
  {
    name: 'write_memory',
    description: 'Save something worth remembering.',
    input: z.object({
      kind: z.string().default('note'),
      title: z.string().min(1).max(200),
      body: z.string().max(20000),
      tags: z.array(z.string()).optional(),
    }),
    async run(ctx, i) { return { id: await ctx.memory.write({ ...i, key: ctx.key(`memory:${i.title}`) }) }; },
  },
  {
    name: 'get_setting',
    description: "Read one of this unit's settings (goals, limits, options) as of today or a given day.",
    input: z.object({ key: z.string(), day: z.string().optional(), period: z.string().optional() }),
    async run(ctx, i) { return { value: await ctx.setting(i.key, { day: i.day, period: i.period }) }; },
  },
  {
    name: 'schedule',
    description: "Schedule one of this unit's job types to run later. The agent is called when it is due.",
    input: z.object({
      type: z.string().describe("A job type of this unit"),
      at: z.string().describe('When, ISO 8601'),
      input: z.unknown().optional(),
    }),
    async run(ctx, i) {
      const at = Date.parse(i.at);
      if (!Number.isFinite(at)) return { ok: false, reason: 'at is not a date' };
      const id = await ctx.createJob({ type: i.type, input: i.input, notBefore: at, key: ctx.key(`schedule:${i.type}:${i.at}`) });
      return { ok: true, job: id };
    },
  },
];
