// Routing: mail addressed to the office reaches the chief of staff's tray, and
// the chief sends it on by carrier to the unit or units it belongs to.

import { z } from 'zod';
import type { HandlerModule, JobHandler, UnitSummary } from '@life/core';

/** Used only by the fake provider (tests and demo): match words of each unit's name and description. */
function guess(units: UnitSummary[], text: string): string[] {
  const t = text.toLowerCase();
  const hit = units.find(u => [u.name, ...u.description.split(/[^\p{L}\p{N}]+/u)].some(w => w.length > 3 && t.includes(w.toLowerCase())));
  return hit ? [hit.id] : [];
}

const route: JobHandler = {
  type: 'route',
  usesModel: true,
  patience: 'now',
  label: 'Routing your mail',
  async run(ctx) {
    const mail = ctx.mail;
    if (!mail) return null;
    const units = ctx.units().filter(u => u.hasTray && u.id !== 'hq');
    if (!units.length) {
      await ctx.send({ to: 'me', kind: 'message', subject: `No unit for "${mail.subject}"`, body: 'There is no unit that can take mail yet.', thread: mail.thread_id, replyTo: mail.id, key: 'no-units' });
      return { units: [] };
    }
    await ctx.step('Read the mail');
    const ids = units.map(u => u.id) as [string, ...string[]];
    const list = units.map(u => `- ${u.id}: ${u.name}. ${u.description}`).join('\n');
    const decision = await ctx.model.object({
      prompt: `Units:\n${list}\n\nMail from the person:\nSubject: ${mail.subject}\n\n${mail.body}\n\nWhich unit or units should handle it? Give an empty list if you cannot tell.`,
      schema: z.object({ units: z.array(z.enum(ids)), reason: z.string() }),
      fake: () => ({ units: guess(units, `${mail.subject} ${mail.body}`), reason: 'Matched by the fake provider.' }),
    });
    const chosen = [...new Set(decision.units)].filter(id => ids.includes(id));
    if (!chosen.length) {
      await ctx.step('Could not tell; asking you');
      await ctx.send({
        to: 'me', kind: 'action_request', name: 'routing_question', subject: `Where should "${mail.subject}" go?`,
        body: `I could not tell which unit should handle this. ${decision.reason}`.trim(),
        actions: [{ use: 'choose_unit', args: {
          mail: mail.id, subject: mail.subject, body: mail.body, kind: mail.kind, files: mail.files.map(f => f.id),
          choices: units.map(u => ({ id: u.id, name: u.name })),
        } }],
        thread: mail.thread_id, replyTo: mail.id, key: 'ask',
      });
      return { units: [], asked: true };
    }
    for (const id of chosen) {
      await ctx.step(`Sent it to ${units.find(u => u.id === id)?.name ?? id}`);
      await ctx.send({
        to: `unit:${id}`, kind: mail.kind === 'request' ? 'request' : 'message', subject: mail.subject, body: mail.body,
        files: mail.files.map(f => f.id), thread: mail.thread_id, replyTo: mail.id, meta: { forwarded_from: mail.id }, key: `forward:${id}`,
      });
    }
    return { units: chosen, reason: decision.reason };
  },
};

export const jobs: HandlerModule['jobs'] = [route];
