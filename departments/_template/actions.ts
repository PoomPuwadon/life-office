// What each mail action does when I answer it. A job attaches an action to a
// mail with ctx.send({ ..., actions: [{ use: 'id', args: {...} }] }).

import type { ActionDef } from '@life/core';

export const actions: ActionDef[] = [
  // Example:
  // {
  //   id: 'confirm',
  //   label: 'Confirm',
  //   input: z.object({ note: z.string().optional() }),
  //   async apply(ctx, mail, input, args) { ... },
  // },
];
