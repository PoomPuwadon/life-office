import type { SettingDef } from '@life/core';

export const settings: SettingDef[] = [
  { key: 'target', label: 'Sessions per week', type: 'number', unit: 'sessions', min: 0, setup: true, agentEditable: true },
  { key: 'note_day', label: 'Weekly note day', type: 'select', options: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], agentEditable: true },
  { key: 'note_time', label: 'Weekly note time', type: 'time', default: '09:00', agentEditable: true },
  { key: 'budget', label: 'Monthly budget', type: 'money', perPeriod: 'month', setup: true },
];
