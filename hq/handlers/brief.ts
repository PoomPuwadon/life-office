// The daily brief. The core starts these two jobs at the right times (brief
// time and lead times are settings). Neither uses a model.

import type { HandlerModule, JobHandler } from '@life/core';

interface BriefInput { day: string; thread: string; due?: number }

const request: JobHandler = {
  type: 'brief_request',
  usesModel: false,
  patience: 'now',
  label: 'Asking units for their brief line',
  async run(ctx, input) {
    const { day, thread, due } = input as BriefInput;
    const units = ctx.units().filter(u => u.hasTray && u.id !== 'hq');
    for (const u of units) {
      await ctx.send({
        to: `unit:${u.id}`, kind: 'request', subject: `Your line for the ${day} brief`,
        body: 'Reply with one line for today’s brief: anything the person should know today, or "nothing to report".',
        meta: { purpose: 'brief_request', day, due }, thread, key: `brief-request:${u.id}`,
      });
    }
    await ctx.step(`Asked ${units.length} unit${units.length === 1 ? '' : 's'} for their line`);
    return { asked: units.map(u => u.id) };
  },
};

const compile: JobHandler = {
  type: 'brief_compile',
  usesModel: false,
  patience: 'now',
  label: 'Compiling the daily brief',
  async run(ctx, input) {
    const { day, thread } = input as BriefInput;
    const units = ctx.units().filter(u => u.hasTray && u.id !== 'hq');
    const mail = await ctx.thread(thread);
    // Arrival is what counts: a line still on its way is "no reply".
    const arrived = mail.filter(m => m.meta?.purpose === 'brief_line' && (m.status === 'delivered' || m.status === 'handled'));
    const lines = units.map(u => {
      const r = arrived.filter(m => m.from_tray === `unit:${u.id}`).pop();
      return { unit: u.id, name: u.name, text: r ? r.body : null };
    });
    const risk = await ctx.streaksAtRisk();
    await ctx.step(`Collected ${lines.filter(l => l.text).length} of ${lines.length} lines`);
    const body = [
      ...lines.map(l => `${l.name}: ${l.text ?? 'no reply'}`),
      ...(risk.length ? ['', `Streaks at risk today: ${risk.map(r => `${r.name} (${r.current} in a row)`).join('; ')}`] : []),
    ].join('\n');
    await ctx.send({
      to: 'me', kind: 'report', name: 'daily_brief', subject: `Daily brief, ${day}`, body,
      meta: { purpose: 'brief', day, lines, at_risk: risk }, thread, key: 'brief',
    });
    await ctx.memory.write({ kind: 'daily_brief', title: `Daily brief, ${day}`, body, period: day, data: { lines, at_risk: risk }, shared: true, key: `brief:${day}` });
    return { lines: lines.length };
  },
};

export const jobs: HandlerModule['jobs'] = [request, compile];
