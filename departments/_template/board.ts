// This unit's screen, as neutral widgets (number, progress, bars, line, list,
// note), or { panel: { url } } to mount a page of its own.

import type { BoardDef } from '@life/core';

export const board: BoardDef = async () => [
  { kind: 'note', title: 'Not set up yet', text: 'This unit has no board yet.' },
];
