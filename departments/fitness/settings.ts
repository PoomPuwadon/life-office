// The coach's settings, entered in the admin panel. Goals are mine, so they
// have no defaults here. Those marked agentEditable I can also change by
// asking the coach in a mail.

import type { SettingDef } from '@life/core';

const sessions = (key: string, label: string, help: string): SettingDef => ({
  key, label, type: 'number', unit: 'sessions a week', min: 0, max: 7, setup: true, agentEditable: true, help,
});

export const settings: SettingDef[] = [
  sessions('sessions_target', 'Sessions target', 'A session is a day with a workout in Lyfta. The weekly streak counts against this.'),
  sessions('sessions_min', 'Sessions minimum', 'The fewest you accept in a week. A second streak counts weeks at or above it.'),
  sessions('sessions_max', 'Sessions maximum', 'The most you want in a week. The weekly review notes a week above it.'),
  { key: 'weight_target', label: 'Bodyweight target', type: 'number', unit: 'kg', min: 20, max: 400, setup: true, agentEditable: true,
    help: 'The weight you are working towards. The board and the weekly review measure against it.' },
  { key: 'target_lifts', label: 'Target lifts', type: 'table', agentEditable: true,
    columns: [{ key: 'exercise', label: 'Exercise (as named in Lyfta)', type: 'text' }, { key: 'kg', label: 'Weight', type: 'number', unit: 'kg' }, { key: 'reps', label: 'Reps', type: 'number' }],
    help: 'Optional. Progress is the best estimated one-rep max from your sets, against the one this target implies.' },
  { key: 'sleep_target_hours', label: 'Sleep target', type: 'number', unit: 'hours a night', min: 3, max: 12, setup: true, agentEditable: true,
    help: 'A night shorter than this is flagged in the morning brief line and counted in the weekly review.' },
  { key: 'check_time', label: 'Daily check', type: 'time', default: '22:00', agentEditable: true,
    help: 'If you have not trained by then and the rest of the week can no longer fit what is expected, the coach asks what to do.' },
  { key: 'review_day', label: 'Weekly review day', type: 'select', options: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], default: 'mon', agentEditable: true,
    help: 'The review covers the most recent Monday-to-Sunday week that has ended by this day.' },
  { key: 'review_time', label: 'Weekly review time', type: 'time', default: '06:00', agentEditable: true },
  { key: 'program', label: 'Lyfta program', type: 'text', agentEditable: true,
    help: 'The name of the program you follow in Lyfta. Empty: your one program that has workouts in it.' },
  { key: 'poll_minutes', label: 'Check Lyfta every', type: 'number', unit: 'minutes', min: 5, max: 180, default: 15,
    help: 'Each check is one call; Lyfta allows 5,000 a day.' },
];
