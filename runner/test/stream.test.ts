// The stream reader, fed lines shaped like real Claude Code output (checked
// 11 Oct 2026, Claude Code 2.1.296). No Claude Code run, no paid call.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StreamReader } from '../stream.ts';

const line = (o: unknown) => JSON.stringify(o);

test('turns core tool uses into steps and skips StructuredOutput', () => {
  const r = new StreamReader();
  const steps = r.line(line({ type: 'assistant', message: { content: [
    { type: 'tool_use', id: 't1', name: 'mcp__life__get_setting', input: { key: 'x' } },
    { type: 'tool_use', id: 't2', name: 'StructuredOutput', input: {} },
    { type: 'text', text: 'ok' },
  ] } }));
  assert.deepEqual(steps, [{ tool: 'get_setting', label: 'Used get_setting' }]);
});

test('reads usage windows and the answer', () => {
  const r = new StreamReader();
  r.line(line({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1791813600, unifiedWindows: { five_hour: { utilization: 0.15 }, seven_day: { utilization: 0.79 } } } }));
  r.line('not json');
  r.line(line({ type: 'result', subtype: 'success', is_error: false, result: '{"key":"a"}', structured_output: { key: 'a', value: 42 },
    usage: { input_tokens: 2, cache_creation_input_tokens: 3004, cache_read_input_tokens: 535, output_tokens: 4 } }));
  assert.equal(r.rejected, false);
  assert.deepEqual(r.limits, { five_hour: 0.15, seven_day: 0.79, resets_at: '2026-10-12T14:00:00.000Z' });
  assert.deepEqual(r.outcome, { ok: true, text: '{"key":"a"}', object: { key: 'a', value: 42 }, error: null, input_tokens: 3541, output_tokens: 4 });
});

test('a rejected rate limit means the limit is reached', () => {
  const r = new StreamReader();
  r.line(line({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1791813600, unifiedWindows: {} } }));
  r.line(line({ type: 'result', subtype: 'success', is_error: true, result: 'Claude usage limit reached.' }));
  assert.equal(r.rejected, true);
  assert.equal(r.resetsAt, '2026-10-12T14:00:00.000Z');
});

test('an error that mentions the limit counts too; other errors do not', () => {
  const a = new StreamReader();
  a.line(line({ type: 'result', subtype: 'success', is_error: true, result: "You've reached your limit · resets 5pm" }));
  assert.equal(a.rejected, true);
  const b = new StreamReader();
  b.line(line({ type: 'result', subtype: 'error_max_turns', is_error: true }));
  assert.equal(b.rejected, false);
  assert.equal(b.outcome!.ok, false);
  assert.match(b.outcome!.error!, /error_max_turns/);
});
