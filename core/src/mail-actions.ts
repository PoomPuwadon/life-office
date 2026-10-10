// Mail I send, and my answers to mail that reached my tray.

import type { MailInfo, Urgency } from './contract';
import type { Ctx } from './ctx';
import { refreshAttention } from './engine';
import { createMail, getMail, getMailRow, markHandled } from './mail';
import { CHIEF_TRAY, MY_TRAY } from './registry';
import { inputCtx } from './unitctx';
import { parseJson, unitError, UserError } from './util';
import { Tx } from './db';

export interface MyMail {
  to: string;
  subject: string;
  body?: string;
  kind?: 'message' | 'request';
  urgency?: Urgency;
  files?: string[];
  reply_to?: string;
}

/** Handing mail to a carrier at HQ: it waits in my tray's outgoing pile. */
export async function sendFromMe(ctx: Ctx, m: MyMail): Promise<string> {
  const to = m.to === 'office' ? CHIEF_TRAY : m.to;
  if (to === MY_TRAY) throw new UserError('You can’t mail yourself.');
  if (!to.startsWith('unit:') && to !== CHIEF_TRAY) throw new UserError('Send to "office" or to "unit:<id>".');
  return createMail(ctx, {
    fromTray: MY_TRAY, toTray: to, kind: m.kind ?? 'message', subject: m.subject ?? '', body: m.body ?? '',
    files: m.files, urgency: m.urgency ?? 'normal', push: 'none', replyTo: m.reply_to ?? null,
  });
}

export async function answerMail(ctx: Ctx, id: string, req: { action?: string; input?: unknown; dismiss?: boolean }): Promise<MailInfo> {
  const m = await getMailRow(ctx, id);
  if (!m || m.to_tray !== MY_TRAY) throw new UserError('That mail is not in your tray.', 404);
  if (m.status === 'handled') throw new UserError('That mail is already handled.', 409);
  if (m.status !== 'delivered') throw new UserError('That mail has not arrived yet.', 409);
  if (req.dismiss) {
    await markHandled(ctx, id, { dismissed: true });
  } else {
    const info = (await getMail(ctx, id))!;
    const action = info.actions.find(a => a.key === req.action);
    if (!action) throw new UserError('That mail has no such action.', 404);
    const unit = ctx.reg.unitOfTray(m.from_tray);
    const def = unit ? ctx.reg.action(unit, action.use) : undefined;
    if (!unit || !def) throw new UserError('The unit that sent this no longer handles that action.', 410);
    const parsed = def.input.safeParse(req.input ?? {});
    if (!parsed.success) throw new UserError(`${action.label}: ${parsed.error.issues[0]?.message ?? 'not valid'}`);
    const answers = { ...parseJson<Record<string, unknown>>(m.answer, {}), [action.key]: parsed.data };
    await def.apply(inputCtx(ctx, unit, `answer:${m.id}:${action.key}`), info, parsed.data, action.args).catch(unitError);
    if (info.actions.every(a => a.key in answers)) {
      await markHandled(ctx, id, answers);
    } else {
      await new Tx(ctx)
        .run('UPDATE mail SET answer = ? WHERE id = ?', JSON.stringify(answers), id)
        .event('mail.answered', { mail: id, action: action.key, label: action.label }, { unit, subject: id })
        .commit();
    }
  }
  await refreshAttention(ctx);
  return (await getMail(ctx, id))!;
}
