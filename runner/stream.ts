// Reads Claude Code's stream-json output, one line at a time: tool uses become
// steps, rate-limit events tell us how much of the plan is used, and the result
// line carries the answer.

export interface Step { tool: string | null; label: string }
export interface Limits { five_hour: number | null; seven_day: number | null; resets_at: string | null }
export interface Outcome {
  ok: boolean;
  text: string | null;
  object: unknown;
  error: string | null;
  input_tokens: number;
  output_tokens: number;
}

export const TOOL_PREFIX = 'mcp__life__';

export class StreamReader {
  steps: Step[] = [];
  limits: Limits | null = null;
  /** True once Claude Code says the plan's limit is reached. */
  rejected = false;
  resetsAt: string | null = null;
  outcome: Outcome | null = null;

  /** Feeds one line; returns the new steps it held. */
  line(text: string): Step[] {
    let m: any;
    try { m = JSON.parse(text); } catch { return []; }
    if (!m || typeof m !== 'object') return [];
    const fresh: Step[] = [];
    if (m.type === 'assistant' && Array.isArray(m.message?.content)) {
      for (const part of m.message.content) {
        if (part?.type !== 'tool_use' || typeof part.name !== 'string') continue;
        // StructuredOutput is how Claude Code hands back an object; it is not a core tool.
        if (!part.name.startsWith(TOOL_PREFIX)) continue;
        const tool = part.name.slice(TOOL_PREFIX.length);
        fresh.push({ tool, label: `Used ${tool}` });
      }
    } else if (m.type === 'rate_limit_event' && m.rate_limit_info) {
      const r = m.rate_limit_info;
      const w = r.unifiedWindows ?? {};
      const at = typeof r.resetsAt === 'number' ? new Date(r.resetsAt * 1000).toISOString() : null;
      this.limits = {
        five_hour: typeof w.five_hour?.utilization === 'number' ? w.five_hour.utilization : null,
        seven_day: typeof w.seven_day?.utilization === 'number' ? w.seven_day.utilization : null,
        resets_at: at,
      };
      if (r.status === 'rejected') { this.rejected = true; this.resetsAt = at; }
    } else if (m.type === 'result') {
      const u = m.usage ?? {};
      const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      const isError = m.is_error === true || m.subtype !== 'success';
      this.outcome = {
        ok: !isError,
        text: typeof m.result === 'string' ? m.result : null,
        object: m.structured_output,
        error: isError ? (typeof m.result === 'string' && m.result ? m.result : `Claude Code stopped: ${m.subtype ?? 'error'}`) : null,
        input_tokens: input,
        output_tokens: u.output_tokens ?? 0,
      };
      if (isError && LIMIT_TEXT.test(this.outcome.error ?? '')) this.rejected = true;
    }
    this.steps.push(...fresh);
    return fresh;
  }
}

/** How Claude Code words a reached limit, when no rate-limit event says so. */
export const LIMIT_TEXT = /usage limit|limit reached|reached your limit|rate limit|out of (?:extra )?usage/i;
