// My answer to "you're behind this week": one action with a list of choices
// (train tomorrow, settle for fewer, skip the rest of the week, something else)
// and room for my own words. The answer is recorded and changes what the coach
// expects for that week only. Nothing is written to Lyfta.

import { z } from 'zod';
import type { ActionDef } from '@life/core';
import { toPlan } from './lib/week';

export const actions: ActionDef[] = [{
  id: 'plan_week',
  label: 'What do you want to do?',
  input: z.object({
    choice: z.string().trim().min(1).describe('Choice'),
    note: z.string().trim().max(500).optional().describe('In your own words'),
  }),
  async apply(ctx, mail, input, args) {
    const v = input as { choice: string; note?: string };
    const week = String(args?.week ?? '');
    const tomorrow = String(args?.tomorrow ?? '');
    const plan = toPlan(week, tomorrow, v.choice, v.note ?? null, 'answer');
    await ctx.records.add({ type: 'week_plan', data: plan as unknown as Record<string, unknown>, source: 'answer', key: `plan:${mail.id}` });
  },
}];
