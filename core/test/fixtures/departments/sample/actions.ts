import { z } from 'zod';
import type { ActionDef } from '@life/core';

export const actions: ActionDef[] = [{
  id: 'confirm',
  label: 'Answer',
  input: z.object({ practised: z.boolean(), note: z.string().optional() }),
  async apply(ctx, mail, input, args) {
    await ctx.records.add({ type: 'confirmation', data: { ...(input as object), day: args?.day ?? null, mail: mail.id }, key: `confirm:${mail.id}` });
  },
}];
