// The nutritionist's scheduled work. The heads-up and the brief line only add
// up numbers (no model, no cost). The weekly review recalculates TDEE in code,
// writes it as the new dated TDEE setting, and has the model write it up.

import type { HandlerModule, JobHandler } from '@life/core';
import { byDay, kcal, kgw, mealsBetween, targetFor } from '../lib/food';
import { tdeeOf, weekNumbers, type TdeeWeek } from '../lib/tdee';
import { addDays, lastFullWeek, shortDay } from '../lib/time';

/** Left before bed, when the day is ending short. */
const headsup: JobHandler = {
  type: 'headsup',
  usesModel: false,
  patience: 'now',
  label: 'Checking today’s calories',
  async run(ctx, input) {
    const day = (input as { day?: string } | null)?.day ?? ctx.today();
    const t = await targetFor(ctx, day);
    if (!t) { await ctx.step('No target yet (TDEE and gain rate)'); return { mailed: false }; }
    const eaten = byDay(await mealsBetween(ctx, day, day)).get(day) ?? 0;
    const left = t.target - eaten;
    if (left <= 100) { await ctx.step(`On target: ${kcal(eaten)} of ${kcal(t.target)}`); return { mailed: false }; }
    await ctx.send({
      to: 'me', kind: 'message', name: 'headsup', subject: `${kcal(left)} to go today`,
      body: eaten
        ? `You’ve logged ${kcal(eaten)} of ${kcal(t.target)} today. ${kcal(left)} left before bed.`
        : `Nothing logged today yet, against a target of ${kcal(t.target)}. If you have eaten, log it with the meal form or mail me the calories.`,
      key: `headsup:${day}`,
    });
    await ctx.step(`Sent: ${kcal(left)} to go`);
    return { mailed: true, left };
  },
};

function factLines(n: TdeeWeek): string[] {
  const end = addDays(n.week, 6);
  const lines = [`Week of ${shortDay(n.week)} to ${shortDay(end)}.`];
  lines.push(n.intake_avg == null ? 'Intake: no fully logged days.' : `Intake: ${kcal(n.intake_avg)} a day on average over ${n.days_logged} fully logged day${n.days_logged === 1 ? '' : 's'}${n.target != null ? ` (target ${kcal(n.target)}); on target ${n.days_on_target} of 7 days` : ''}.`);
  lines.push(n.gain_kg_week == null ? `Weight: not enough weigh-ins to tell (${n.weigh_ins} in the last 14 days).` : `Weight: ${kgw(n.gain_kg_week)} over the last 14 days (${n.weigh_ins} weigh-ins)${n.gain_rate != null ? `, against a planned ${kgw(n.gain_rate)}` : ''}.`);
  if (n.used === 'estimate') lines.push(`TDEE: estimated ${kcal(n.estimate!)} from this week; ${n.old == null ? `set to ${kcal(n.tdee!)}` : `moved from ${kcal(n.old)} to ${kcal(n.tdee!)} (halfway)`}.`);
  else lines.push(`TDEE: kept at ${n.old == null ? 'not set' : kcal(n.old)}, because ${n.reason}.`);
  if (n.protein_avg != null) lines.push(`Protein: ${n.protein_avg} g a day on the days you logged it.`);
  return lines;
}

/** Actual gain against the target rate, the new TDEE, and what to eat now. */
const weeklyReview: JobHandler = {
  type: 'weekly_review',
  usesModel: true,
  patience: 'can_wait',
  label: 'Writing the weekly nutrition review',
  async run(ctx) {
    const week = lastFullWeek(ctx.today());
    await ctx.step(`Adding up the week of ${shortDay(week)}`);
    // Once per week: a second run (a changed review day) reuses the first numbers and never moves TDEE twice.
    const done = (await ctx.records.list({ type: 'tdee_week', limit: 60 })).map(tdeeOf).find(n => n.week === week);
    const n = done ?? await weekNumbers(ctx, week);
    if (!done) {
      await ctx.records.add({ type: 'tdee_week', data: n as unknown as Record<string, unknown>, source: 'review', key: `tdee:${week}` });
      if (n.used === 'estimate' && n.tdee != null && n.tdee !== n.old) await ctx.settings.set('tdee', n.tdee);
    }
    const now = await targetFor(ctx, ctx.today());
    const lines = factLines(n);
    if (now) lines.push(`From today: TDEE ${kcal(now.tdee)} + ${kcal(now.surplus)} for ${kgw(now.gain)} = target ${kcal(now.target)} a day.`);
    else lines.push('No daily target yet: set TDEE and the gain rate in the admin panel, or mail me.');
    const under = n.gain_kg_week != null && n.gain_rate != null && n.gain_kg_week < n.gain_rate - 0.1;
    const over = n.gain_kg_week != null && n.gain_rate != null && n.gain_kg_week > n.gain_rate + 0.25;
    if (under) lines.push(`You are gaining slower than planned: eat to the new target${now && n.target ? ` (${now.target - n.target >= 0 ? '+' : ''}${kcal(now.target - n.target)} a day on last week’s)` : ''}.`);
    if (over) lines.push('You are gaining faster than planned.');
    const facts = lines.join('\n');

    await ctx.step('Writing it up');
    const text = await ctx.model.text({
      prompt: [
        'Write the person’s weekly nutrition review from these facts. Under 120 words, plain text, no headings.',
        'Say how their actual gain compares with the planned rate. If they are under, recommend raising intake to the new target and give one practical way to add the calories. If they logged too little to judge, say so plainly.',
        'The full numbers are attached below your text, so do not repeat them all.',
        '', facts,
      ].join('\n'),
      fake: () => `FAKE PROVIDER: the week of ${shortDay(week)}${n.gain_kg_week != null ? `, ${kgw(n.gain_kg_week)}` : ''}.`,
    });
    const body = `${text.trim()}\n\nThe numbers\n${facts}`;
    const title = `Nutrition review: week of ${shortDay(week)}`;
    await ctx.send({ to: 'me', kind: 'report', name: 'weekly_review', subject: title, body, key: `review:${week}` });
    await ctx.memory.write({ kind: 'weekly_review', title, body, period: week, data: { ...n }, tags: ['nutrition'], key: `review:${week}` });
    return { week, tdee: n.tdee, used: n.used };
  },
};

/** Yesterday against its target, and today's target. */
const briefLine: JobHandler = {
  type: 'brief_line',
  usesModel: false,
  patience: 'can_wait',
  label: 'Writing the brief line',
  async run(ctx) {
    const today = ctx.today();
    const y = addDays(today, -1);
    const t = await targetFor(ctx, today);
    if (!t) return 'No calorie target yet: set TDEE and the gain rate in the admin panel.';
    const ty = await targetFor(ctx, y);
    const eaten = byDay(await mealsBetween(ctx, y, y)).get(y) ?? 0;
    const diff = ty ? eaten - ty.target : null;
    const yLine = eaten
      ? `Yesterday: ${kcal(eaten)}${ty ? ` of ${kcal(ty.target)} (${diff! >= 0 ? `${kcal(diff!)} over` : `${kcal(-diff!)} short`})` : ''}.`
      : 'Nothing logged yesterday.';
    return `${yLine} Today’s target: ${kcal(t.target)}.`;
  },
};

export const jobs: HandlerModule['jobs'] = [headsup, weeklyReview, briefLine];
