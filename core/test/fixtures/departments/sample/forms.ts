import { z } from 'zod';
import type { FormDef } from '@life/core';

export const forms: FormDef[] = [{
  id: 'session',
  title: 'Log a session',
  schema: z.object({ minutes: z.number().int().positive().describe('Minutes'), day: z.string().optional().describe('Day, YYYY-MM-DD') }),
  save: (ctx, v) => ctx.records.add({ type: 'session', data: { minutes: v.minutes }, occurredAt: v.day ? Date.parse(`${v.day}T05:00:00Z`) : undefined }),
}];
