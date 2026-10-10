// Mail: the only thing that moves between me and the units. A new mail waits in
// the sender's outgoing pile; only a carrier moves it (see engine/).

import { z } from 'zod';
import type { MailAction, MailInfo, MailKind, OutgoingMail, Urgency } from './contract';
import type { Ctx } from './ctx';
import { kick } from './ctx';
import { fileRefs, writeMemoryIn } from './data';
import { all, first, placeholders, Tx } from './db';
import { CHIEF_TRAY, HQ, MY_TRAY, urgencyKey } from './registry';
import { getSetting } from './settings';
import { bkkDay } from './time';
import { newId, parseJson, UserError } from './util';

export interface MailDb {
  id: string; thread_id: string; reply_to: string | null; from_tray: string; to_tray: string; kind: MailKind; name: string | null;
  subject: string; body: string; actions: string | null; urgency: Urgency; push: string; meta: string | null;
  status: MailInfo['status']; carrier_id: string | null; trip_id: string | null; answer: string | null; created_by_job: string | null;
  created_at: number; picked_up_at: number | null; delivered_at: number | null; handled_at: number | null;
}

export async function toMailInfo(ctx: Ctx, m: MailDb): Promise<MailInfo & { picked_up_at: number | null; handled_at: number | null; name: string | null; carrier_id: string | null }> {
  const fileIds = (await all<{ file_id: string }>(ctx, 'SELECT file_id FROM mail_files WHERE mail_id = ?', m.id)).map(r => r.file_id);
  return {
    id: m.id, thread_id: m.thread_id, reply_to: m.reply_to, from_tray: m.from_tray, to_tray: m.to_tray, kind: m.kind,
    subject: m.subject, body: m.body, meta: parseJson(m.meta, null), actions: parseJson<MailAction[]>(m.actions, []),
    answer: parseJson(m.answer, null), files: await fileRefs(ctx, fileIds), urgency: m.urgency, status: m.status,
    created_at: m.created_at, delivered_at: m.delivered_at, picked_up_at: m.picked_up_at, handled_at: m.handled_at,
    name: m.name, carrier_id: m.carrier_id,
  };
}

export async function getMailRow(ctx: Ctx, id: string): Promise<MailDb | null> {
  return first<MailDb>(ctx, 'SELECT * FROM mail WHERE id = ?', id);
}

export async function getMail(ctx: Ctx, id: string): Promise<MailInfo | null> {
  const m = await getMailRow(ctx, id);
  return m ? toMailInfo(ctx, m) : null;
}

export async function threadMail(ctx: Ctx, threadId: string): Promise<MailInfo[]> {
  const rows = await all<MailDb>(ctx, 'SELECT * FROM mail WHERE thread_id = ? ORDER BY created_at, id', threadId);
  return Promise.all(rows.map(r => toMailInfo(ctx, r)));
}

export function trayExists(ctx: Ctx, tray: string): boolean {
  if (tray === MY_TRAY || tray === CHIEF_TRAY) return true;
  const u = ctx.reg.unitOfTray(tray);
  return !!u && u !== HQ && ctx.reg.hasTray(u);
}

export interface NewMail {
  fromTray: string;
  toTray: string;
  kind: MailKind;
  name?: string | null;
  subject: string;
  body: string;
  actions?: MailAction[];
  files?: string[];
  meta?: Record<string, unknown> | null;
  thread?: string | null;
  replyTo?: string | null;
  urgency?: Urgency;
  push?: 'none' | 'routine';
  idemKey?: string | null;
  createdByJob?: string | null;
}

export async function createMail(ctx: Ctx, m: NewMail): Promise<string> {
  if (!trayExists(ctx, m.toTray)) throw new UserError('That tray does not exist.', 404);
  if (!m.subject.trim()) throw new UserError('Mail needs a subject.');
  if (m.idemKey) {
    const ex = await first<{ id: string }>(ctx, 'SELECT id FROM mail WHERE idem_key = ?', m.idemKey);
    if (ex) return ex.id;
  }
  const fromUnit = ctx.reg.unitOfTray(m.fromTray);
  const kindDef = fromUnit ? ctx.reg.mailKind(fromUnit, m.name ?? undefined) : null;
  // I can change a kind's urgency as a setting; department.yaml gives its default.
  const set = fromUnit && m.name ? await getSetting<Urgency>(ctx, fromUnit, urgencyKey(m.name)) : null;
  const urgency: Urgency = m.urgency ?? set ?? kindDef?.urgency ?? 'normal';
  const push = m.push ?? (kindDef?.push === 'routine' ? 'routine' : 'none');
  const id = newId();
  let thread = m.thread ?? null;
  if (!thread && m.replyTo) thread = (await first<{ thread_id: string }>(ctx, 'SELECT thread_id FROM mail WHERE id = ?', m.replyTo))?.thread_id ?? null;
  thread ??= id;
  const files = [...new Set(m.files ?? [])];
  if (files.length) {
    const found = await all<{ id: string }>(ctx, `SELECT id FROM files WHERE id IN (${placeholders(files.length)})`, ...files);
    if (found.length !== files.length) throw new UserError('An attachment could not be found. Upload it again.');
  }
  const tx = new Tx(ctx);
  tx.run(`INSERT OR IGNORE INTO mail (id, thread_id, reply_to, from_tray, to_tray, kind, name, subject, body, actions, urgency, push, meta,
          status, created_by_job, idem_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
    id, thread, m.replyTo ?? null, m.fromTray, m.toTray, m.kind, m.name ?? null, m.subject.trim(), m.body,
    m.actions?.length ? JSON.stringify(m.actions) : null, urgency, push, m.meta ? JSON.stringify(m.meta) : null,
    m.createdByJob ?? null, m.idemKey ?? null, ctx.now());
  for (const f of files) tx.run('INSERT OR IGNORE INTO mail_files (mail_id, file_id) VALUES (?, ?)', id, f);
  tx.event('mail.created', {
    mail: id, thread, from_tray: m.fromTray, to_tray: m.toTray, kind: m.kind, subject: m.subject.trim(), urgency,
    files: files.length, actions: m.actions?.length ?? 0,
  }, { unit: fromUnit ?? ctx.reg.unitOfTray(m.toTray), subject: id });
  if (m.meta?.purpose === 'brief' && m.toTray === MY_TRAY && typeof m.meta.day === 'string') {
    tx.run("UPDATE briefs SET status = 'compiled', compiled_at = ?, mail_id = ? WHERE day = ?", ctx.now(), id, m.meta.day);
  }
  tx.onCommit(() => kick(ctx, { t: 'dispatch' }));
  await tx.commit();
  return id;
}

/** Mail sent by a unit (from a job, an input handler or an action). */
export async function unitSend(ctx: Ctx, unit: string, m: OutgoingMail, keyPrefix: string, jobId: string | null = null): Promise<string> {
  const fromTray = ctx.reg.trayOfUnit(unit);
  let toTray: string;
  if (m.to === 'me') toTray = MY_TRAY;
  else if (m.to === 'office') toTray = CHIEF_TRAY;
  else if (m.to.startsWith('unit:')) toTray = m.to;
  else throw new UserError(`Unknown mail destination "${m.to}".`);
  if (toTray === fromTray) throw new UserError('A unit can’t mail itself.');
  const actions: MailAction[] = (m.actions ?? []).map((a, i) => {
    const def = ctx.reg.action(unit, a.use);
    if (!def) throw new Error(`Unit ${unit} has no action "${a.use}" in actions.ts`);
    return { key: `a${i}`, use: a.use, label: a.label ?? def.label, args: a.args ?? null, input_schema: z.toJSONSchema(def.input) };
  });
  return createMail(ctx, {
    fromTray, toTray, kind: actions.length ? 'action_request' : m.kind, name: m.name ?? null, subject: m.subject, body: m.body,
    actions, files: m.files, meta: m.meta ?? null, thread: m.thread ?? null, replyTo: m.replyTo ?? null,
    idemKey: `${keyPrefix}:${m.key}`, createdByJob: jobId,
  });
}

/** Which unit's memory a handled mail belongs to: the unit at the other end from me or the chief. */
export function mailUnit(ctx: Ctx, m: { from_tray: string; to_tray: string }): string | null {
  const to = ctx.reg.unitOfTray(m.to_tray);
  const from = ctx.reg.unitOfTray(m.from_tray);
  if (to && to !== HQ) return to;
  if (from && from !== HQ) return from;
  return to ?? from;
}

/** Marks mail handled and files it in memory, as part of a larger change. */
export function markHandledIn(tx: Tx, m: MailDb | MailInfo, answer: Record<string, unknown> | null = null, fileIds: string[] = []): void {
  const ctx = tx.ctx;
  tx.run("UPDATE mail SET status = 'handled', handled_at = ?, answer = COALESCE(?, answer) WHERE id = ? AND status != 'handled'",
    ctx.now(), answer ? JSON.stringify(answer) : null, m.id);
  tx.event('mail.handled', { mail: m.id, thread: m.thread_id, from_tray: m.from_tray, to_tray: m.to_tray, subject: m.subject },
    { unit: mailUnit(ctx, m), subject: m.id });
  const ans = answer ? `\n\nAnswer: ${JSON.stringify(answer)}` : '';
  writeMemoryIn(tx, {
    unit: mailUnit(ctx, m), kind: 'mail', title: m.subject, body: `${m.body}${ans}`,
    data: { mail: m.id, thread: m.thread_id, from: m.from_tray, to: m.to_tray, kind: m.kind, answer, files: fileIds },
    period: bkkDay(ctx.now()), tags: [m.kind], refKind: 'mail', refId: m.id, key: `mail:${m.id}`,
  });
}

export async function markHandled(ctx: Ctx, id: string, answer: Record<string, unknown> | null = null): Promise<void> {
  const m = await getMailRow(ctx, id);
  if (!m || m.status === 'handled') return;
  const fileIds = (await all<{ file_id: string }>(ctx, 'SELECT file_id FROM mail_files WHERE mail_id = ?', id)).map(r => r.file_id);
  const tx = new Tx(ctx);
  markHandledIn(tx, m, answer, fileIds);
  await tx.commit();
}
