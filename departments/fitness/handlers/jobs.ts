// The coach's scheduled work. The daily check and the brief line only gather
// and format (no model, no cost); the weekly review has the model write up
// numbers worked out in code.

import type { HandlerModule, JobHandler } from '@life/core';
import { sleepLine, sleepOf } from '../lib/body';
import { weekFacts } from '../lib/review';
import { addDays, lastFullWeek, shortDay } from '../lib/time';
import { planChoices, weekLine, weekStatus } from '../lib/week';

/** At `check_time`: if I have not trained today and the week can no longer fit what is expected, ask what to do. */
const dailyCheck: JobHandler = {
  type: 'daily_check',
  usesModel: false,
  patience: 'now',
  label: 'Checking today’s training',
  async run(ctx, input) {
    const day = (input as { day?: string } | null)?.day ?? ctx.today();
    const s = await weekStatus(ctx, day);
    if (!s) { await ctx.step('No sessions target set'); return { mailed: false }; }
    if (s.trainedToday) { await ctx.step('Trained today'); return { mailed: false }; }
    if (s.expected === 0) { await ctx.step('This week is skipped'); return { mailed: false }; }
    if (!s.behind && !s.promised) { await ctx.step(`On track: ${weekLine(s)}`); return { mailed: false }; }

    // One question at a time: an unanswered one from earlier this week waits for its answer.
    const thread = `fitness-week:${s.week}`;
    const open = (await ctx.thread(thread)).filter(m => m.from_tray === `unit:${ctx.unit}` && m.actions.length && m.status !== 'handled');
    if (open.length) { await ctx.step('Still waiting for your answer from earlier this week'); return { mailed: false }; }

    const need = s.expected - s.done;
    const subject = s.promised && !s.behind ? `No session today, though you planned one` : `Behind this week: ${s.done} of ${s.expected}`;
    const body = [
      `You haven’t trained today (${shortDay(day)}). This week: ${weekLine(s)}.`,
      s.behind
        ? (s.left === 0 ? `The week ends today, so ${s.expected} is out of reach.` : `You’d need ${need} session${need === 1 ? '' : 's'} in the ${s.left} day${s.left === 1 ? '' : 's'} left, so ${s.expected} is out of reach.`)
        : `You said you’d train today.`,
      '',
      `What do you want to do? Your answer sets what I expect for the rest of this week. The streak still counts against your target of ${s.goals.target}. Nothing is written to Lyfta.`,
    ].join('\n');
    await ctx.send({
      to: 'me', kind: 'action_request', name: 'missed_session', subject, body,
      actions: [{
        use: 'plan_week', label: 'What do you want to do?',
        args: { week: s.week, tomorrow: addDays(day, 1), choices: { choice: planChoices(s) }, defaults: { choice: s.left > 0 ? 'tomorrow' : 'skip' } },
      }],
      thread, key: `missed:${day}`,
    });
    await ctx.step(`Asked what to do: ${weekLine(s)}`);
    return { mailed: true };
  },
};

/** Attendance, lifts, sleep and weight for the most recent full week. */
const weeklyReview: JobHandler = {
  type: 'weekly_review',
  usesModel: true,
  patience: 'can_wait',
  label: 'Writing the weekly training review',
  async run(ctx) {
    const week = lastFullWeek(ctx.today());
    await ctx.step(`Gathering the week of ${shortDay(week)}`);
    const f = await weekFacts(ctx, week);
    const facts = f.lines.join('\n');
    await ctx.step('Writing it up');
    const text = await ctx.model.text({
      prompt: [
        'Write the person’s weekly training review from these facts. Under 150 words, plain text, no headings.',
        'Cover: sessions against the target, lifts that moved, exercises they keep leaving out (if it is a pattern), sleep, and weight.',
        'End with one concrete suggestion for next week, which is theirs to decide. The full numbers are attached below your text, so do not repeat them all.',
        '', facts,
      ].join('\n'),
      fake: () => `FAKE PROVIDER: ${f.sessions} session${f.sessions === 1 ? '' : 's'} in the week of ${shortDay(week)}.`,
    });
    const body = `${text.trim()}\n\nThe numbers\n${facts}`;
    const title = `Training review: week of ${shortDay(week)}`;
    await ctx.send({ to: 'me', kind: 'report', name: 'weekly_review', subject: title, body, key: `review:${week}` });
    await ctx.memory.write({ kind: 'weekly_review', title, body, period: week, data: { ...f }, tags: ['fitness'], key: `review:${week}` });
    return { week, sessions: f.sessions };
  },
};

/** Last night's sleep (flagged if short) and where the week stands. */
const briefLine: JobHandler = {
  type: 'brief_line',
  usesModel: false,
  patience: 'can_wait',
  label: 'Writing the brief line',
  async run(ctx) {
    const today = ctx.today();
    const target = await ctx.setting<number>('sleep_target_hours');
    const night = (await ctx.records.list({ type: 'sleep', from: today, to: today, limit: 1 }))[0];
    const parts = [night ? sleepLine(sleepOf(night), target) : 'No sleep logged for last night.'];
    const s = await weekStatus(ctx, today);
    if (s) {
      const daysLeft = s.left + (s.trainedToday ? 0 : 1);
      parts.push(`This week: ${weekLine(s)}, ${daysLeft} day${daysLeft === 1 ? '' : 's'} left including today.`);
    }
    return parts.join(' ');
  },
};

export const jobs: HandlerModule['jobs'] = [dailyCheck, weeklyReview, briefLine];
