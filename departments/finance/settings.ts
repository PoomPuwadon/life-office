// Finance settings, entered in the admin panel. Categories and limits are mine,
// so they have no defaults here. Limits are set month by month and never carry
// over: a month with none gets no warnings and says so.

import type { SettingDef } from '@life/core';

export const settings: SettingDef[] = [
  { key: 'categories', label: 'Spending categories', type: 'list', setup: true,
    help: 'The categories you sort spending into, e.g. food or transport. The evening batch offers these.' },
  { key: 'limits', label: 'Limits per category', type: 'table', perPeriod: 'month', setup: true,
    columns: [{ key: 'category', label: 'Category', type: 'text' }, { key: 'limit', label: 'Limit', type: 'number', unit: '฿' }],
    help: 'This month only. Warnings at 80% and 100%, and when the pace would go over (from day 8).' },
  { key: 'total_limit', label: 'Total limit', type: 'money', unit: '฿', perPeriod: 'month',
    help: 'Optional. Without it, the total limit is the sum of the category limits.' },
  { key: 'batch_time', label: 'Evening batch', type: 'time', default: '21:00',
    help: 'When the list of transactions to name and categorise reaches you, in Bangkok time.' },
];
