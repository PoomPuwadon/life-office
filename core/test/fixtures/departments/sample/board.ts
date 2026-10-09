import type { BoardDef } from '@life/core';

export const board: BoardDef = async ctx => [
  { kind: 'number', title: 'Sessions', value: String((await ctx.records.list({ type: 'session' })).length) },
];
