// Changing settings by mail, a copy of the coach's (units never import each
// other). The model proposes {key, value} pairs as text; code checks each
// against the setting's type before the core saves it. Every change is listed
// in the reply, and answering "undo" takes the latest ones back.

import type { InputCtx, JobCtx, MailInfo, SettingChange, SettingDef } from '@life/core';
import { clock } from './time';

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** Turns the model's text into a value of the setting's type. Throws a readable error. */
export function coerce(def: SettingDef, raw: string): unknown {
  const t = raw.trim();
  switch (def.type) {
    case 'number':
    case 'money': {
      const n = Number(t.replace(/[^\d.\-]/g, ''));
      if (!t || !Number.isFinite(n)) throw new Error(`${def.label} needs a number.`);
      return n;
    }
    case 'time': {
      const c = clock(t);
      if (!c) throw new Error(`${def.label} needs a time like 22:00.`);
      return c;
    }
    case 'select': {
      const opts = def.options ?? [];
      const low = t.toLowerCase();
      const hit = opts.find(o => o === low) ?? (opts.every(o => WEEKDAYS.includes(o)) ? opts.find(o => low.startsWith(o)) : undefined);
      if (!hit) throw new Error(`${def.label} is one of: ${opts.join(', ')}.`);
      return hit;
    }
    case 'toggle': return /^(true|yes|on|1)$/i.test(t);
    case 'list': {
      try { const v = JSON.parse(t); if (Array.isArray(v)) return v.map(String); } catch { /* a plain list */ }
      return t.split(/[,\n]/).map(x => x.trim()).filter(Boolean);
    }
    case 'table': {
      try { return JSON.parse(t); } catch { throw new Error(`${def.label} needs rows like [{"exercise": "Deadlift", "kg": 100, "reps": 5}].`); }
    }
    default: return t;
  }
}

const show = (v: unknown): string => (v == null ? 'not set' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** The settings the agent may change, for its prompt. */
export async function editableText(ctx: JobCtx): Promise<string> {
  const list = await ctx.settings.editable();
  return list.map(({ def, value }) => {
    const kind = def.type === 'select' ? `one of ${(def.options ?? []).join('/')}`
      : def.type === 'table' ? `JSON rows with ${(def.columns ?? []).map(c => c.key).join(', ')}`
        : def.type === 'time' ? 'HH:MM, 24-hour' : def.type;
    return `- ${def.key} (${def.label}${def.unit ? `, ${def.unit}` : ''}; ${kind}): now ${show(value)}`;
  }).join('\n');
}

export interface Applied { changes: SettingChange[]; refused: string[] }

export async function applySettings(ctx: JobCtx, wanted: { key: string; value: string }[]): Promise<Applied> {
  const defs = new Map((await ctx.settings.editable()).map(e => [e.def.key, e.def]));
  const out: Applied = { changes: [], refused: [] };
  for (const w of wanted) {
    const def = defs.get(w.key);
    if (!def) { out.refused.push(`${w.key}: not a setting I can change. Change it in the admin panel.`); continue; }
    try {
      out.changes.push(await ctx.settings.set(w.key, coerce(def, w.value)));
    } catch (e) {
      out.refused.push(e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}

export function changesText(a: Applied): string[] {
  const lines = a.changes.map(c => `- ${c.label}: ${show(c.old)} → ${show(c.new)} (from ${c.effective_from})`);
  if (lines.length) lines.push('', 'Answer "undo" to take these back.');
  if (a.refused.length) lines.push('', 'Not changed:', ...a.refused.map(r => `- ${r}`));
  return lines;
}

/** A batch of changes made from one mail, so "undo" knows what to take back. */
export interface ChangeBatch { ids: number[]; labels: string[]; reply: string | null; mail: string; undone: boolean }

export async function rememberChanges(ctx: JobCtx, a: Applied, mail: MailInfo, reply: string | null): Promise<void> {
  if (!a.changes.length) return;
  const data: ChangeBatch = { ids: a.changes.map(c => c.id), labels: a.changes.map(c => c.label), reply, mail: mail.id, undone: false };
  await ctx.records.add({ type: 'setting_change', data: data as unknown as Record<string, unknown>, source: 'mail', key: `changes:${mail.id}` });
}

export const isUndo = (m: MailInfo): boolean => /^\s*undo\b/i.test(m.body) || /^\s*(re:\s*)*undo\b/i.test(m.subject);

/** Takes back the changes from the mail I answered, or else my latest changes from the last week. */
export async function undoChanges(ctx: JobCtx | InputCtx, m: MailInfo): Promise<string[]> {
  const weekAgo = ctx.now().getTime() - 7 * 86400_000;
  const batches = (await ctx.records.list({ type: 'setting_change', limit: 50 }))
    .filter(r => !(r.data as unknown as ChangeBatch).undone && r.occurred_at >= weekAgo);
  const pick = batches.find(r => m.reply_to && (r.data as unknown as ChangeBatch).reply === m.reply_to) ?? batches[0];
  if (!pick) return ['There is nothing of mine from the last week to undo. You can change any setting in the admin panel.'];
  const b = pick.data as unknown as ChangeBatch;
  const lines: string[] = [];
  for (const id of [...b.ids].reverse()) {
    try {
      const r = await ctx.settings.revert(id);
      lines.push(r ? `- ${r.label}: back to ${show(r.new)}` : '- (that change was already gone)');
    } catch (e) {
      lines.push(`- ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await ctx.records.update(pick.id, { ...pick.data, undone: true });
  return lines;
}
