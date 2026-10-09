// What each mail action from HQ does when I answer it.

import { z } from 'zod';
import type { ActionDef } from '@life/core';

const chooseUnit: ActionDef = {
  id: 'choose_unit',
  label: 'Send it to',
  input: z.object({ unit: z.string().min(1) }),
  async apply(ctx, _mail, input, args) {
    const { unit } = input as { unit: string };
    const a = (args ?? {}) as { mail?: string; subject?: string; body?: string; kind?: string; files?: string[] };
    const target = ctx.units().find(u => u.id === unit && u.hasTray && u.id !== 'hq');
    if (!target) throw new Error('Choose one of the listed units.');
    await ctx.send({
      to: `unit:${target.id}`, kind: a.kind === 'request' ? 'request' : 'message', subject: a.subject ?? 'Mail from you',
      body: a.body ?? '', files: a.files ?? [], replyTo: a.mail, meta: { forwarded_from: a.mail ?? null, chosen_by: 'you' }, key: `forward:${target.id}`,
    });
  },
};

export const actions: ActionDef[] = [chooseUnit];
