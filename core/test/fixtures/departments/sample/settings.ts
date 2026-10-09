import type { SettingDef } from '@life/core';

export const settings: SettingDef[] = [
  { key: 'target', label: 'Sessions per week', type: 'number', unit: 'sessions', min: 0, setup: true },
  { key: 'budget', label: 'Monthly budget', type: 'money', perPeriod: 'month', setup: true },
];
