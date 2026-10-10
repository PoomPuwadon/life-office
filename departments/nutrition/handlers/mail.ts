// Mail to the nutritionist: meals with their calories, settings to change
// ("gain rate 0.4", "heads-up at 19:30", "don't buzz me for the heads-up"),
// or a question. A meal with no calorie number is not guessed: the reply asks
// for it. "undo" takes the latest setting changes back without a model call.

import { z } from 'zod';
import type { HandlerModule, JobCtx, JobHandler } from '@life/core';
import { byDay, kcal, kgw, mealOf, mealsBetween, saveMeal, slopePerDay, targetFor, weightsBetween } from '../lib/food';
import { applySettings, changesText, editableText, isUndo, rememberChanges, undoChanges } from '../lib/talk';
import { addDays, bkkClock, clock, isDay, shortDay } from '../lib/time';

const schema = z.object({
  meals: z.array(z.object({
    kcal: z.number().nullable().describe('Calories exactly as they stated them; null if they gave none (never estimate)'),
    name: z.string().nullable(),
    protein_g: z.number().nullable().describe('Protein in grams, only if they stated it'),
    time: z.string().nullable().describe('HH:MM, 24-hour, if they said when'),
    date: z.string().nullable().describe('YYYY-MM-DD; null for today'),
  })).describe('Each meal or snack they report. Empty if none.'),
  settings: z.array(z.object({ key: z.string(), value: z.string() }))
    .describe('Settings they ask you to change, only keys from the list, values as text in the kind shown. Empty otherwise.'),
  reply: z.string().describe('Your short reply. Answer any question from the facts given. Do not list what was saved or changed; that is added for you.'),
});
type Parsed = z.infer<typeof schema>;

/** The fake provider can't read: a few fixed phrases stand in for the model in tests. */
function fakeRead(text: string): Parsed {
  const t = text.toLowerCase();
  const out: Parsed = { meals: [], settings: [], reply: 'FAKE PROVIDER reply.' };
  for (const m of t.matchAll(/([a-z][a-z ]*?)\s+(\d{2,5})\s*kcal(?:\s*,?\s*(\d{1,3})\s*g protein)?/g)) {
    out.meals.push({ kcal: Number(m[2]), name: m[1].trim(), protein_g: m[3] ? Number(m[3]) : null, time: null, date: null });
  }
  for (const m of t.matchAll(/ate (?:a |an |some )?([a-z][a-z ]*?)(?:[.,]|$)/g)) {
    if (!out.meals.some(x => x.name === m[1].trim())) out.meals.push({ kcal: null, name: m[1].trim(), protein_g: null, time: null, date: null });
  }
  const set = (re: RegExp, key: string, f: (m: RegExpExecArray) => string = m => m[1]) => { const m = re.exec(t); if (m) out.settings.push({ key, value: f(m) }); };
  set(/gain rate (?:to )?(-?\d+(?:\.\d+)?)/, 'gain_rate');
  set(/heads-?up at (\d{1,2}[:.]\d{2})/, 'headsup_time');
  set(/review on (\w+)/, 'review_day');
  set(/tdee (?:is |to )?(\d{4})/, 'tdee');
  set(/(?:don['’]?t|do not) (?:buzz|notify|push) me (?:for|about) (?:the )?heads-?up/, 'mail.headsup.urgency', () => 'normal');
  return out;
}

async function facts(ctx: JobCtx): Promise<string> {
  const today = ctx.today();
  const t = await targetFor(ctx, today);
  const meals = await mealsBetween(ctx, addDays(today, -6), today);
  const kc = byDay(meals);
  const todays = meals.filter(r => r.day === today).map(r => `${bkkClock(r.occurred_at)} ${mealOf(r).name ?? 'meal'} ${mealOf(r).kcal} kcal`);
  const ws = await weightsBetween(ctx, addDays(today, -13), today);
  const slope = slopePerDay(ws);
  return [
    `Today is ${shortDay(today)} (${today}).`,
    t ? `Daily target: ${kcal(t.target)} (TDEE ${kcal(t.tdee)} + ${kcal(t.surplus)} for ${kgw(t.gain)}).` : 'No daily target yet (TDEE or gain rate not set).',
    `Today so far: ${kcal(kc.get(today) ?? 0)}${todays.length ? ` (${todays.join('; ')})` : ''}.`,
    `Last 7 days: ${[...kc.entries()].map(([d, k]) => `${shortDay(d)} ${kcal(k)}`).join('; ') || 'nothing logged'}.`,
    `Weight, last 14 days: ${ws.length ? ws.map(w => `${shortDay(w.day)} ${w.kg} kg`).join('; ') : 'no weigh-ins'}${slope != null ? `; trend ${kgw(slope * 7)}` : ''}.`,
  ].join('\n');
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
    const p = await ctx.model.object({
      prompt: [
        'The person wrote to you (their nutritionist). Find the meals to log, what to change and what to answer. Never estimate calories: a meal without a stated number gets kcal null.',
        '', 'What you know:', await facts(ctx),
        '', 'Settings you may change when they ask (key, what it is, kind of value, current value):', await editableText(ctx),
        '', `Subject: ${mail.subject}`, '', mail.body,
      ].join('\n'),
      schema,
      fake: () => fakeRead(`${mail.subject}\n\n${mail.body}`),
    });

    const today = ctx.today();
    const saved: string[] = [];
    const problems: string[] = [];
    let i = 0;
    for (const m of p.meals) {
      const n = i++;
      const name = m.name?.trim() || 'a meal';
      if (m.kcal == null) { problems.push(`${name}: how many calories? I don’t estimate them; mail me the number.`); continue; }
      const day = isDay(m.date) ? m.date : today;
      try {
        await saveMeal(ctx, { kcal: m.kcal, name: m.name, protein_g: m.protein_g, day, time: clock(m.time) }, 'mail', `mail:${mail.id}:${n}`);
        saved.push(`- ${name}: ${kcal(m.kcal)}${m.protein_g != null ? `, ${m.protein_g} g protein` : ''}${day !== today ? ` on ${shortDay(day)}` : ''}`);
      } catch (e) {
        problems.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const changes = await applySettings(ctx, p.settings);
    await ctx.step(`Logged ${saved.length}, changed ${changes.changes.length}`);
    const t = await targetFor(ctx, today);
    const eaten = byDay(await mealsBetween(ctx, today, today)).get(today) ?? 0;

    const body = [
      p.reply.trim(),
      ...(saved.length ? ['', 'Logged:', ...saved, '', t ? `Today: ${kcal(eaten)} of ${kcal(t.target)}.` : `Today: ${kcal(eaten)}.`] : []),
      ...(changes.changes.length || changes.refused.length ? ['', ...(changes.changes.length ? ['Changed:'] : []), ...changesText(changes)] : []),
      ...(problems.length ? ['', 'Not logged:', ...problems.map(x => `- ${x}`)] : []),
    ].join('\n').trim();
    const id = await reply(body);
    await rememberChanges(ctx, changes, mail, id);
    return { logged: saved.length, changed: changes.changes.length };
  },
};

export const jobs: HandlerModule['jobs'] = [handleMail];
