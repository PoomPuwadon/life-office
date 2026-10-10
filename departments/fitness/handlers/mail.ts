// Mail to the coach: weight and sleep to log, what to do about this week,
// settings to change ("4 sessions a week", "check at 23:00", "don't buzz me
// for missed sessions"), or a question about training. The model reads the
// mail; code saves, checks and lists everything it did. "undo" takes the
// latest setting changes back without a model call.

import { z } from 'zod';
import type { HandlerModule, JobCtx, JobHandler } from '@life/core';
import { saveSleep, saveWeight, sleepOf, sleepStats, statsLine, weightOf, weightsBetween } from '../lib/body';
import { programOf, workoutOf, workoutsBetween } from '../lib/lyfta';
import { applySettings, changesText, editableText, isUndo, rememberChanges, undoChanges } from '../lib/talk';
import { matchDay } from '../lib/training';
import { addDays, clock, isDay, shortDay } from '../lib/time';
import { planText, toPlan, weekLine, weekStatus } from '../lib/week';

const nullableNum = z.number().nullable();
const schema = z.object({
  weights: z.array(z.object({ kg: z.number(), date: z.string().nullable().describe('YYYY-MM-DD; null for today') }))
    .describe('Body weights they report. Empty if none.'),
  sleeps: z.array(z.object({
    bed: z.string().describe('HH:MM, 24-hour'), wake: z.string().describe('HH:MM, 24-hour'),
    date: z.string().nullable().describe('The day they woke up, YYYY-MM-DD; null for today'),
    deep: nullableNum, light: nullableNum, rem: nullableNum, awake: nullableNum,
  })).describe('Nights of sleep they report, with stage minutes if given. Empty if none.'),
  settings: z.array(z.object({ key: z.string(), value: z.string() }))
    .describe('Settings they ask you to change, only keys from the list, values as text in the kind shown. Empty otherwise.'),
  week: z.object({
    choice: z.enum(['tomorrow', 'settle', 'skip', 'other']),
    sessions: nullableNum.describe('For settle: how many sessions this week'),
    note: z.string().nullable(),
  }).nullable().describe('Only when they tell you what to do about this week’s sessions: train tomorrow, settle for fewer, skip the rest of the week, or something else.'),
  reply: z.string().describe('Your short reply. Answer any question from the facts given. Do not list what was saved or changed; that is added for you.'),
});
type Parsed = z.infer<typeof schema>;

/** The fake provider can't read: a few fixed phrases stand in for the model in tests. */
function fakeRead(text: string): Parsed {
  const t = text.toLowerCase();
  const out: Parsed = { weights: [], sleeps: [], settings: [], week: null, reply: 'FAKE PROVIDER reply.' };
  const kg = /(\d{2,3}(?:\.\d)?)\s*kg/.exec(t);
  if (kg && /weigh/.test(t)) out.weights.push({ kg: Number(kg[1]), date: null });
  const sl = /slept\s+(\d{1,2}[:.]\d{2})\s*(?:-|to|–)\s*(\d{1,2}[:.]\d{2})/.exec(t);
  if (sl) out.sleeps.push({ bed: sl[1], wake: sl[2], date: null, deep: null, light: null, rem: null, awake: null });
  const set = (re: RegExp, key: string, f: (m: RegExpExecArray) => string = m => m[1]) => { const m = re.exec(t); if (m) out.settings.push({ key, value: f(m) }); };
  set(/(\d)\s*(?:sessions?|times?)\s*(?:a|per)\s*week/, 'sessions_target');
  set(/minimum (?:of )?(\d)/, 'sessions_min');
  set(/check at (\d{1,2}[:.]\d{2})/, 'check_time');
  set(/review on (\w+)/, 'review_day');
  set(/review at (\d{1,2}[:.]\d{2})/, 'review_time');
  set(/sleep target (?:to )?(\d+(?:\.\d)?)/, 'sleep_target_hours');
  if (/(?:buzz|notify|push) me (?:for|about) (?:the )?missed/.test(t)) {
    out.settings.push({ key: 'mail.missed_session.urgency', value: /(?:don['’]?t|do not) (?:buzz|notify|push) me/.test(t) ? 'normal' : 'urgent' });
  }
  const raw = /set ([a-z_.]+) to (\S+)/.exec(t);
  if (raw) out.settings.push({ key: raw[1], value: raw[2] });
  if (/train tomorrow/.test(t)) out.week = { choice: 'tomorrow', sessions: null, note: null };
  const settle = /settle for (\d)/.exec(t);
  if (settle) out.week = { choice: 'settle', sessions: Number(settle[1]), note: null };
  if (/skip (?:this|the rest of this|the) week/.test(t)) out.week = { choice: 'skip', sessions: null, note: null };
  return out;
}

/** What the coach knows right now, for the model. */
async function facts(ctx: JobCtx): Promise<string> {
  const today = ctx.today();
  const lines = [`Today is ${shortDay(today)} (${today}).`];
  const s = await weekStatus(ctx, today);
  lines.push(s ? `This week: ${weekLine(s)}; trained on ${s.days.map(shortDay).join(', ') || 'no days yet'}.${s.plans.length ? ` Earlier this week ${s.plans.map(planText).join('; ')}.` : ''}` : 'No sessions target is set.');
  const program = programOf((await ctx.records.list({ type: 'program', limit: 1 }))[0]);
  const recent = await workoutsBetween(ctx, addDays(today, -13), today);
  lines.push(`Sessions in the last 14 days: ${recent.length ? recent.map(r => { const m = matchDay(program, workoutOf(r)); return `${shortDay(r.day)} ${m ? `"${m.day.title}"${m.missed.length ? ` (left out ${m.missed.join(', ')})` : ''}` : `"${workoutOf(r).title}"`}`; }).join('; ') : 'none'}.`);
  const target = await ctx.setting<number>('sleep_target_hours');
  const st = sleepStats((await ctx.records.list({ type: 'sleep', from: addDays(today, -6), to: today, limit: 20 })).map(sleepOf), target);
  lines.push(`Sleep, last 7 days: ${st ? statsLine(st, target) : 'none logged'}`);
  const ws = await weightsBetween(ctx, addDays(today, -13), today);
  lines.push(`Weights, last 14 days: ${ws.length ? ws.map(r => `${shortDay(r.day)} ${weightOf(r)} kg`).join('; ') : 'none'}.`);
  return lines.join('\n');
}

const handleMail: JobHandler = {
  type: 'handle_mail',
  usesModel: true,
  patience: 'now',
  label: 'Reading your mail',
  async run(ctx) {
    const mail = ctx.mail;
    if (!mail) return null;
    const reply = (body: string) => ctx.send({ to: 'me', kind: 'message', name: 'mail_reply', subject: `Re: ${mail.subject}`, body, thread: mail.thread_id, replyTo: mail.id, key: 'reply' });

    if (isUndo(mail)) {
      await ctx.step('Undoing my latest changes');
      await reply(['Undone:', ...(await undoChanges(ctx, mail))].join('\n'));
      return { undo: true };
    }

    await ctx.step(`Read "${mail.subject}"`);
    const text = `${mail.subject}\n\n${mail.body}`;
    const p = await ctx.model.object({
      prompt: [
        'The person wrote to you (their fitness coach). Find what to log, what to change and what to answer.',
        '', 'What you know:', await facts(ctx),
        '', 'Settings you may change when they ask (key, what it is, kind of value, current value):', await editableText(ctx),
        '', `Subject: ${mail.subject}`, '', mail.body,
      ].join('\n'),
      schema,
      fake: () => fakeRead(text),
    });

    const today = ctx.today();
    const saved: string[] = [];
    const problems: string[] = [];
    const tryDo = async (what: () => Promise<string>) => { try { saved.push(await what()); } catch (e) { problems.push(e instanceof Error ? e.message : String(e)); } };
    for (const w of p.weights) {
      const day = isDay(w.date) ? w.date : today;
      await tryDo(async () => { await saveWeight(ctx, w.kg, day, 'mail'); return `- Weight ${w.kg} kg on ${shortDay(day)}`; });
    }
    for (const s of p.sleeps) {
      const day = isDay(s.date) ? s.date : today;
      const bed = clock(s.bed);
      const wake = clock(s.wake);
      if (!bed || !wake) { problems.push(`A night of sleep needs bed and wake times like 23:30 and 07:00 (got "${s.bed}" and "${s.wake}").`); continue; }
      await tryDo(async () => { await saveSleep(ctx, { day, bed, wake, deep: s.deep, light: s.light, rem: s.rem, awake: s.awake }, 'mail'); return `- Sleep ${bed} to ${wake}, waking ${shortDay(day)}`; });
    }
    if (p.week) {
      const wk = await weekStatus(ctx, today);
      const choice = p.week.choice === 'settle' ? `settle:${p.week.sessions ?? ''}` : p.week.choice;
      await tryDo(async () => {
        const plan = toPlan(wk?.week ?? today, addDays(today, 1), choice, p.week!.note, 'mail');
        await ctx.records.add({ type: 'week_plan', data: plan as unknown as Record<string, unknown>, source: 'mail', key: `plan:${mail.id}` });
        return `- This week: ${planText(plan)}`;
      });
    }
    const changes = await applySettings(ctx, p.settings);
    await ctx.step(`Saved ${saved.length}, changed ${changes.changes.length}`);

    const body = [
      p.reply.trim(),
      ...(saved.length ? ['', 'Saved:', ...saved] : []),
      ...(changes.changes.length || changes.refused.length ? ['', ...(changes.changes.length ? ['Changed:'] : []), ...changesText(changes)] : []),
      ...(problems.length ? ['', 'Not saved:', ...problems.map(x => `- ${x}`)] : []),
    ].join('\n').trim();
    const id = await reply(body);
    await rememberChanges(ctx, changes, mail, id);
    return { saved: saved.length, changed: changes.changes.length };
  },
};

export const jobs: HandlerModule['jobs'] = [handleMail];
