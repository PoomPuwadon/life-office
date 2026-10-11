// The MCP endpoint: the core's tools over MCP's streamable HTTP transport, as
// plain JSON replies (no sessions, no server-sent events). It serves one local
// call at a time: the token names the call, and only the tools that call may
// use are listed. They are the same functions the API path runs.

import { z } from 'zod';
import type { Ctx } from './ctx';
import { first } from './db';
import type { JobDb } from './jobs/create';
import type { LocalCallDb, LocalRequest } from './local';
import { getMail } from './mail';
import { loadCallState } from './providers/call';
import { SHARED_TOOLS } from './tools';
import { jobCtx } from './unitctx';
import { parseJson } from './util';

const VERSION = '2025-06-18';

interface RpcRequest { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> }
type RpcReply = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const ok = (id: RpcRequest['id'], result: unknown): RpcReply => ({ jsonrpc: '2.0', id: id ?? null, result });
const err = (id: RpcRequest['id'], code: number, message: string): RpcReply => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function toolsFor(ctx: Ctx, job: JobDb, call: LocalCallDb) {
  const names = parseJson<LocalRequest>(call.request, { tools: [] } as unknown as LocalRequest).tools ?? [];
  const unitTools = ctx.reg.tools(job.unit_id);
  return names.map(n => SHARED_TOOLS.find(t => t.name === n) ?? unitTools.find(t => t.name === n)).filter(t => !!t);
}

/** One JSON-RPC message. Returns null for a notification (no reply). */
export async function handleMcp(ctx: Ctx, call: LocalCallDb, msg: RpcRequest): Promise<RpcReply | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(null, -32600, 'Not a JSON-RPC 2.0 request.');
  if (msg.id === undefined) return null;
  const job = await first<JobDb>(ctx, 'SELECT * FROM jobs WHERE id = ?', call.job_id);
  if (!job) return err(msg.id, -32000, 'The job for this call is gone.');
  switch (msg.method) {
    case 'initialize':
      return ok(msg.id, {
        protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'life-office', version: '1' },
      });
    case 'ping':
      return ok(msg.id, {});
    case 'tools/list':
      return ok(msg.id, { tools: toolsFor(ctx, job, call).map(t => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(t.input) })) });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const def = toolsFor(ctx, job, call).find(t => t.name === name);
      if (!def) return err(msg.id, -32602, `This job may not use a tool called "${name}".`);
      const input = def.input.safeParse(msg.params?.arguments ?? {});
      if (!input.success) return ok(msg.id, { content: [{ type: 'text', text: `Invalid input: ${input.error.message}` }], isError: true });
      const found = ctx.reg.agent(job.agent_id);
      if (!found) return err(msg.id, -32000, 'The agent for this job is gone.');
      const mail = job.origin_mail_id ? await getMail(ctx, job.origin_mail_id) : null;
      const jctx = jobCtx(ctx, job, found.agent, mail, loadCallState(job));
      try {
        const out = await def.run(jctx, input.data);
        return ok(msg.id, { content: [{ type: 'text', text: JSON.stringify(out ?? null) }] });
      } catch (e) {
        return ok(msg.id, { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    }
    default:
      return err(msg.id, -32601, `Unknown method ${msg.method}.`);
  }
}
