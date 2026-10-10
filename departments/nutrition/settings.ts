// The nutritionist's settings, entered in the admin panel. TDEE and the gain
// rate are mine, so they have no defaults here. TDEE is also rewritten each
// week by the weekly review, as a new dated value (its history is each week's
// estimate). Those marked agentEditable I can change by asking in a mail.

import type { SettingDef } from '@life/core';

export const settings: SettingDef[] = [
  { key: 'tdee', label: 'TDEE', type: 'number', unit: 'kcal a day', min: 1000, max: 8000, setup: true, agentEditable: true,
    help: 'What you burn in a day. Enter a starting figure; each weekly review recalculates it from what you ate and how your weight moved.' },
  { key: 'gain_rate', label: 'Gain rate', type: 'number', unit: 'kg a week', min: -1, max: 2, setup: true, agentEditable: true,
    help: 'How fast you want to gain. The daily target is TDEE plus 7,700 kcal per kg, spread over the week (0.5 kg a week is about +550 kcal a day).' },
  { key: 'headsup_time', label: 'Evening heads-up', type: 'time', default: '20:00', agentEditable: true,
    help: 'If you are short of your target by then, the nutritionist tells you how much is left.' },
  { key: 'review_day', label: 'Weekly review day', type: 'select', options: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], default: 'mon', agentEditable: true,
    help: 'The review covers the most recent Monday-to-Sunday week that has ended by this day.' },
  { key: 'review_time', label: 'Weekly review time', type: 'time', default: '06:15', agentEditable: true },
];
