// Quick forms: weight and last night's sleep. Each saves a record at once (no
// carrier, no model). A second entry for the same day replaces the first.

import { z } from 'zod';
import type { FormDef } from '@life/core';
import { saveSleep, saveWeight } from './lib/body';
import { clock, isDay } from './lib/time';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional();
const time = (d: string) => z.string().trim().refine(v => clock(v) != null, 'Use HH:MM, 24-hour.').describe(d);
const minutes = (d: string) => z.number().int().min(0).max(900).optional().describe(d);

export const forms: FormDef[] = [
  {
    id: 'weight',
    title: 'Log weight',
    schema: z.object({
      kg: z.number().positive().describe('Weight (kg)'),
      date: date.describe('Date, YYYY-MM-DD (today if empty)'),
    }),
    async save(ctx, v) {
      const day = isDay(v.date) ? v.date : ctx.today();
      return saveWeight(ctx, Number(v.kg), day, 'form');
    },
  },
  {
    id: 'sleep',
    title: 'Log sleep',
    schema: z.object({
      bed: time('Went to bed (HH:MM)'),
      wake: time('Woke up (HH:MM)'),
      date: date.describe('Day you woke up, YYYY-MM-DD (today if empty)'),
      deep: minutes('Deep sleep (minutes)'),
      light: minutes('Light sleep (minutes)'),
      rem: minutes('REM sleep (minutes)'),
      awake: minutes('Awake (minutes)'),
    }),
    async save(ctx, v) {
      const day = isDay(v.date) ? v.date : ctx.today();
      return saveSleep(ctx, {
        day, bed: clock(v.bed)!, wake: clock(v.wake)!,
        deep: v.deep as number | undefined, light: v.light as number | undefined, rem: v.rem as number | undefined, awake: v.awake as number | undefined,
      }, 'form');
    },
  },
];
