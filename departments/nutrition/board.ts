// The nutritionist's screen as neutral widgets: today against the target, the
// 7-day average, intake by day, weight trend against the planned rate, TDEE
// week by week, and today's meals.

import type { BoardDef, Widget } from '@life/core';
import { byDay, kcal, kgw, mealOf, mealsBetween, slopePerDay, targetFor, weightsBetween } from './lib/food';
import { tdeeOf } from './lib/tdee';
import { addDays, bkkClock, shortDay } from './lib/time';

export const board: BoardDef = async ctx => {
  const today = ctx.today();
  const w: Widget[] = [];
  const t = await targetFor(ctx, today);
  const meals = await mealsBetween(ctx, addDays(today, -13), today);
  const kc = byDay(meals);
  const eaten = kc.get(today) ?? 0;

  if (t) w.push({ kind: 'progress', title: 'Today', value: eaten, max: t.target, label: `${kcal(eaten)} of ${kcal(t.target)}` });
  else w.push({ kind: 'note', title: 'No calorie target yet', text: 'Enter your starting TDEE and gain rate in the admin panel (Units, Nutrition), or mail the nutritionist.' });

  const week = [...Array(7)].map((_, i) => addDays(today, -7 + i)); // The 7 days before today (today is not over).
  const logged = week.filter(d => kc.has(d));
  const avg = logged.length ? logged.reduce((a, d) => a + kc.get(d)!, 0) / logged.length : null;
  w.push({ kind: 'number', title: '7-day average', value: avg == null ? '–' : kcal(avg),
    sub: avg == null ? 'nothing logged in the last 7 days' : `${logged.length} day${logged.length === 1 ? '' : 's'} logged${t ? `; target ${kcal(t.target)}` : ''}` });

  const bars: { label: string; value: number; max?: number }[] = [];
  for (let d = addDays(today, -13); d <= today; d = addDays(d, 1)) {
    const td = await targetFor(ctx, d);
    bars.push({ label: shortDay(d), value: kc.get(d) ?? 0, max: td?.target });
  }
  w.push({ kind: 'bars', title: 'Calories by day', bars });

  const ws = await weightsBetween(ctx, addDays(today, -55), today);
  if (ws.length) {
    const slope = slopePerDay(ws.filter(x => x.day >= addDays(today, -13)));
    w.push({ kind: 'line', title: 'Weight (from the fitness coach)', points: ws.map(x => ({ x: shortDay(x.day), y: x.kg })) });
    w.push({ kind: 'number', title: 'Gaining', value: slope == null ? '–' : kgw(slope * 7),
      sub: `over the last 14 days${t ? `; planned ${kgw(t.gain)}` : ''}` });
  } else {
    w.push({ kind: 'note', title: 'Weight', text: 'No weigh-ins yet. Log weight with the fitness coach’s form, or mail the coach.' });
  }

  const tdees = (await ctx.records.list({ type: 'tdee_week', limit: 26 })).map(tdeeOf).filter(n => n.tdee != null).sort((a, b) => a.week.localeCompare(b.week));
  if (tdees.length) w.push({ kind: 'line', title: 'TDEE, week by week', points: tdees.map(n => ({ x: shortDay(n.week), y: n.tdee! })) });
  if (t) w.push({ kind: 'number', title: 'TDEE now', value: kcal(t.tdee), sub: `+ ${kcal(t.surplus)} for ${kgw(t.gain)} = ${kcal(t.target)} a day` });

  const todays = meals.filter(r => r.day === today);
  w.push({ kind: 'list', title: 'Today’s meals', items: todays.length
    ? todays.map(r => { const m = mealOf(r); return { text: `${bkkClock(r.occurred_at)} ${m.name ?? 'Meal'}`, sub: `${kcal(m.kcal)}${m.protein_g != null ? `, ${m.protein_g} g protein` : ''}` }; })
    : [{ text: 'Nothing logged yet today.' }] });
  return w;
};
