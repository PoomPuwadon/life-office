// Reading Lyfta is a trigger, not a job: it runs every minute, does nothing
// until a check is due, and saves workouts directly. It never calls the coach.

import type { HandlerModule } from '@life/core';
import { syncLyfta } from '../lib/lyfta';

export const triggers: HandlerModule['triggers'] = [{ id: 'lyfta_sync', everyMinutes: 1, run: syncLyfta }];
