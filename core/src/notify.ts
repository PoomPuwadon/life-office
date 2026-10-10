// System notices, the problem list and Web Push.
// Notices are not mail: they show in every client at once and push at once.

import { buildPushPayload, type PushSubscription as WebPushSubscription } from '@block65/webcrypto-web-push';
import type { Ctx } from './ctx';
import { kickAt } from './ctx';
import { all, first, run, Tx } from './db';
import { MY_TRAY } from './registry';
import { getGlobal } from './settings';
import { addDays, atClock, bkkClock, bkkDay, inWindow } from './time';
import { newId } from './util';

/* ---------------- notices ---------------- */

export async function raiseNotice(ctx: Ctx, kind: string, message: string, data: Record<string, unknown> = {}): Promise<boolean> {
  const open = await first(ctx, 'SELECT id FROM notices WHERE kind = ? AND cleared_at IS NULL', kind);
  if (open) return false;
  const id = newId();
  await new Tx(ctx)
    .run('INSERT INTO notices (id, kind, message, data, created_at) VALUES (?, ?, ?, ?, ?)', id, kind, message, JSON.stringify(data), ctx.now())
    .event('notice.raised', { id, kind, message, ...data })
    .commit();
  await pushOrHold(ctx, 'notice', id, { title: 'Life Office', body: message, tag: `notice-${kind}` });
  return true;
}

export async function clearNotice(ctx: Ctx, kind: string): Promise<void> {
  const open = await all<{ id: string }>(ctx, 'SELECT id FROM notices WHERE kind = ? AND cleared_at IS NULL', kind);
  if (!open.length) return;
  const tx = new Tx(ctx).run('UPDATE notices SET cleared_at = ? WHERE kind = ? AND cleared_at IS NULL', ctx.now(), kind);
  for (const n of open) tx.event('notice.cleared', { id: n.id, kind });
  await tx.commit();
}

/* ---------------- problems ---------------- */

export function openProblemIn(tx: Tx, p: { kind: string; refKind?: string; refId?: string; unit?: string | null; message: string }): void {
  const id = newId();
  tx.run(`INSERT INTO problems (id, kind, ref_kind, ref_id, unit_id, message, created_at)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM problems WHERE kind = ? AND IFNULL(ref_id, '') = ? AND resolved_at IS NULL)`,
    id, p.kind, p.refKind ?? null, p.refId ?? null, p.unit ?? null, p.message, tx.ctx.now(), p.kind, p.refId ?? '');
  tx.event('problem.opened', { id, kind: p.kind, ref_kind: p.refKind ?? null, ref_id: p.refId ?? null, message: p.message }, { unit: p.unit ?? null });
}

export async function openProblem(ctx: Ctx, p: Parameters<typeof openProblemIn>[1]): Promise<void> {
  const exists = await first(ctx, "SELECT id FROM problems WHERE kind = ? AND IFNULL(ref_id, '') = ? AND resolved_at IS NULL", p.kind, p.refId ?? '');
  if (exists) return;
  const tx = new Tx(ctx);
  openProblemIn(tx, p);
  await tx.commit();
}

export function resolveProblemsIn(tx: Tx, kind: string, refId: string): void {
  tx.run('UPDATE problems SET resolved_at = ? WHERE kind = ? AND ref_id = ? AND resolved_at IS NULL', tx.ctx.now(), kind, refId);
}

/** Resolves open problems of a kind about one thing, e.g. a trigger that works again. */
export async function resolveProblems(ctx: Ctx, kind: string, refId: string): Promise<void> {
  const open = await all<{ id: string }>(ctx, 'SELECT id FROM problems WHERE kind = ? AND ref_id = ? AND resolved_at IS NULL', kind, refId);
  if (!open.length) return;
  const tx = new Tx(ctx);
  for (const p of open) {
    tx.run('UPDATE problems SET resolved_at = ? WHERE id = ?', ctx.now(), p.id);
    tx.event('problem.resolved', { id: p.id, kind, auto: true });
  }
  await tx.commit();
}

/* ---------------- push ---------------- */

interface SubRow { id: string; endpoint: string; p256dh: string; auth: string; name: string | null }
interface PushBody { title: string; body: string; tag?: string; url?: string }

async function quietNow(ctx: Ctx): Promise<{ quiet: boolean; endsAt: number }> {
  const q = await getGlobal<{ from: string; to: string }>(ctx, 'quiet.hours');
  if (!q) return { quiet: false, endsAt: 0 };
  const now = ctx.now();
  const clock = bkkClock(now);
  if (!inWindow(clock, q.from, q.to)) return { quiet: false, endsAt: 0 };
  const today = bkkDay(now);
  let end = atClock(today, q.to);
  if (end <= now) end = atClock(addDays(today, 1), q.to);
  return { quiet: true, endsAt: end };
}

/** Sends now, or holds until quiet hours end. Urgent pushes and notices may break quiet hours. */
export async function pushOrHold(ctx: Ctx, kind: 'urgent' | 'routine' | 'notice', ref: string, body: PushBody): Promise<void> {
  if (ctx.source === 'demo') return;
  const q = await quietNow(ctx);
  if (q.quiet) {
    const breaks = kind !== 'routine' && (await getGlobal<boolean>(ctx, 'quiet.urgent_breaks')) !== false;
    if (!breaks) { await kickAt(ctx, q.endsAt, { t: 'push', kind, ref }); return; }
  }
  await sendPush(ctx, kind, body);
}

export async function sendPush(ctx: Ctx, kind: string, body: PushBody): Promise<number> {
  if (ctx.source === 'demo') return 0;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = ctx.env;
  const subs = await all<SubRow>(ctx, 'SELECT * FROM push_subscriptions');
  let delivered = 0;
  if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && subs.length) {
    const vapid = { subject: VAPID_SUBJECT || 'mailto:admin@example.invalid', publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY };
    for (const s of subs) {
      try {
        const sub: WebPushSubscription = { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.p256dh, auth: s.auth } };
        const payload = await buildPushPayload({ data: JSON.stringify(body), options: { ttl: 6 * 3600, urgency: kind === 'routine' ? 'normal' : 'high' } }, sub, vapid);
        const res = await fetch(s.endpoint, payload);
        if (res.status === 404 || res.status === 410) await run(ctx, 'DELETE FROM push_subscriptions WHERE id = ?', s.id);
        else if (res.ok) { delivered++; await run(ctx, 'UPDATE push_subscriptions SET last_ok_at = ?, failures = 0 WHERE id = ?', ctx.now(), s.id); }
        else await run(ctx, 'UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?', s.id);
      } catch (e) {
        console.error('push failed', e);
        await run(ctx, 'UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?', s.id);
      }
    }
  }
  await new Tx(ctx)
    .run('INSERT INTO push_log (kind, message, day, at, delivered) VALUES (?, ?, ?, ?, ?)', kind, body.body, bkkDay(ctx.now()), ctx.now(), delivered)
    .event('push.sent', { kind, title: body.title, body: body.body, devices: delivered })
    .commit();
  return delivered;
}

/** One push listing what is waiting for me. At most two routine pushes a day. */
export async function routinePush(ctx: Ctx, ref: string): Promise<void> {
  const sent = await first<{ n: number }>(ctx, "SELECT COUNT(*) AS n FROM push_log WHERE kind = 'routine' AND day = ?", bkkDay(ctx.now()));
  if ((sent?.n ?? 0) >= 2) return;
  const waiting = await all<{ subject: string }>(ctx, "SELECT subject FROM mail WHERE to_tray = ? AND status = 'delivered' ORDER BY delivered_at DESC LIMIT 20", MY_TRAY);
  if (!waiting.length) return;
  const n = waiting.length;
  const body = `${n} item${n === 1 ? ' is' : 's are'} waiting for you: ${waiting.slice(0, 3).map(w => w.subject).join('; ')}${n > 3 ? '…' : ''}`;
  await pushOrHold(ctx, 'routine', ref, { title: 'Life Office', body, tag: 'routine', url: '/' });
}

/** Runs a push that was held for quiet hours. */
export async function heldPush(ctx: Ctx, kind: 'urgent' | 'routine' | 'notice', ref: string): Promise<void> {
  if (kind === 'routine') return routinePush(ctx, ref);
  if (kind === 'notice') {
    const n = await first<{ message: string; cleared_at: number | null; kind: string }>(ctx, 'SELECT * FROM notices WHERE id = ?', ref);
    if (n && !n.cleared_at) await sendPush(ctx, 'notice', { title: 'Life Office', body: n.message, tag: `notice-${n.kind}` });
    return;
  }
  const m = await first<{ subject: string; status: string }>(ctx, 'SELECT subject, status FROM mail WHERE id = ?', ref);
  if (m && m.status === 'delivered') await sendPush(ctx, 'urgent', { title: 'Urgent', body: m.subject, tag: `mail-${ref}`, url: '/' });
}
