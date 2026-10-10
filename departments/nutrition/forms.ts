// The meal form: calories (stated by me), and optionally a name, protein, time
// and date. It saves a record at once (no carrier, no model).

import { z } from 'zod';
import type { FormDef } from '@life/core';
import { saveMeal } from './lib/food';
import { clock, isDay } from './lib/time';

export const forms: FormDef[] = [{
  id: 'meal',
  title: 'Log a meal',
  schema: z.object({
    kcal: z.number().positive().describe('Calories (kcal)'),
    name: z.string().trim().max(120).optional().describe('What it was'),
    protein_g: z.number().min(0).max(500).optional().describe('Protein (g)'),
    time: z.string().trim().refine(v => !v || clock(v) != null, 'Use HH:MM, 24-hour.').optional().describe('Time, HH:MM (now if empty)'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional().describe('Date, YYYY-MM-DD (today if empty)'),
  }),
  async save(ctx, v) {
    const day = isDay(v.date) ? v.date : ctx.today();
    return saveMeal(ctx, {
      kcal: Number(v.kcal), name: (v.name as string | undefined) ?? null, protein_g: (v.protein_g as number | undefined) ?? null,
      day, time: v.time ? clock(v.time) : null,
    }, 'form');
  },
}];
