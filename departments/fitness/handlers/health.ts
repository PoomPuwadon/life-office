// Sleep from the phone bridge: HC Webhook posts what it read from Health
// Connect to /ingest/health. Each sync re-sends recent nights, so a night is
// saved once per wake day and replaced only when it changed (see `lib/bridge.ts`).

import type { HandlerModule } from '@life/core';
import { saveSleepAt, sleepOf } from '../lib/body';
import { nightsFrom, sameNight } from '../lib/bridge';
import { bkkDay } from '../lib/time';

export const inputs: HandlerModule['inputs'] = [{
  source: 'health',
  async handle(ctx, item) {
    const nights = nightsFrom(item);
    let saved = 0, unchanged = 0;
    for (const n of nights) {
      const day = bkkDay(n.wake_at);
      if (day > ctx.today()) continue;
      const ex = (await ctx.records.list({ type: 'sleep', from: day, to: day, limit: 1 }))[0];
      if (ex) {
        const old = sleepOf(ex);
        if (sameNight(old, n)) { unchanged++; continue; }
        // A shorter sleep that doesn't overlap the saved one is a nap: keep the night.
        const overlaps = n.bed_at < old.wake_at && old.bed_at < n.wake_at;
        if (!overlaps && n.minutes < old.minutes) { unchanged++; continue; }
      }
      await saveSleepAt(ctx, n);
      saved++;
    }
    return { accepted: saved > 0, duplicate: saved === 0 && unchanged > 0 };
  },
}];
