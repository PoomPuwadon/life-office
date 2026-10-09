// Quick forms. A form saves a record directly: no carrier, no model call.
// Clients draw the form from its schema.

import type { FormDef } from '@life/core';

export const forms: FormDef[] = [
  // Example:
  // {
  //   id: 'note',
  //   title: 'Add a note',
  //   schema: z.object({ text: z.string().min(1).describe('Note') }),
  //   save: (ctx, v) => ctx.records.add({ type: 'note', data: v }),
  // },
];
