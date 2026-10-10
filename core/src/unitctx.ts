// The context objects a unit folder's code receives. They are the only door
// from a department into the core.

import { unitSettings } from './agent-settings';
import type { BaseCtx, InputCtx, JobCtx, MailInfo, ModelObject, ModelText } from './contract';
import type { Ctx } from './ctx';
import { addRecord, getFile, getRecord, listRecords, readMemory, removeRecord, sharedRecords, updateRecord, writeMemory } from './data';
import { Tx } from './db';
import { createJob, type JobDb } from './jobs/create';
import { unitServices } from './services';
import { threadMail, unitSend } from './mail';
import { callModel, type CallState } from './providers/call';
import type { AgentDef } from './registry/types';
import { getSetting, GLOBAL } from './settings';
import { atRiskAll } from './streaks';
import { bkkDay } from './time';
import { parseJson, UserError } from './util';

export function baseCtx(ctx: Ctx, unit: string): BaseCtx {
  return {
    unit,
    source: ctx.source,
    now: () => new Date(ctx.now()),
    today: () => bkkDay(ctx.now()),
    setting: (key, opts = {}) => getSetting(ctx, opts.global ? GLOBAL : unit, key, { day: opts.day, period: opts.period }),
    records: {
      add: r => addRecord(ctx, unit, r),
      update: (id, data) => updateRecord(ctx, id, data, unit).then(() => undefined),
      remove: id => removeRecord(ctx, id, unit),
      get: async id => { const r = await getRecord(ctx, id); return r && r.unit_id === unit ? r : null; },
      list: f => listRecords(ctx, unit, f),
    },
    shared: (owner, type, f) => (owner === unit ? listRecords(ctx, unit, { ...f, type }) : sharedRecords(ctx, owner, type, f)),
    memory: {
      read: q => readMemory(ctx, { ...q, unit: q.unit ?? unit }),
      write: e => writeMemory(ctx, { ...e, unit: e.shared ? null : unit, key: e.key ? `${unit}:${e.key}` : undefined }),
    },
    files: { get: id => getFile(ctx, id) },
    units: () => ctx.reg.summaries(),
    services: unitServices(ctx, unit),
  };
}

export function inputCtx(ctx: Ctx, unit: string, keyPrefix: string): InputCtx {
  return {
    ...baseCtx(ctx, unit),
    settings: unitSettings(ctx, unit, `unit:${unit}`),
    createJob: j => createJob(ctx, { unit, type: j.type, input: j.input, agent: j.agent, key: j.key, notBefore: j.notBefore }),
    send: m => unitSend(ctx, unit, m, keyPrefix),
  };
}

/** The agent's role prompt from its file, the language setting, then the call's own instructions. */
async function systemFor(ctx: Ctx, agent: AgentDef, extra?: string): Promise<string> {
  const lang = (await getSetting<string>(ctx, GLOBAL, 'agents.language')) || 'English';
  return [agent.prompt, `Write to the user in ${lang}. Keep names and text from their data exactly as they are, including Thai.`, extra]
    .filter(Boolean).join('\n\n');
}

export function jobCtx(ctx: Ctx, job: JobDb, agent: AgentDef, mail: MailInfo | null, state: CallState): JobCtx {
  const base = baseCtx(ctx, job.unit_id);
  const self: JobCtx = {
    ...base,
    agent: agent.id,
    settings: unitSettings(ctx, job.unit_id, `agent:${agent.id}`),
    job: { id: job.id, type: job.type, input: parseJson(job.input, null), patience: job.patience },
    mail,
    send: m => unitSend(ctx, job.unit_id, m, job.id, job.id),
    thread: id => threadMail(ctx, id),
    async step(label, tool) {
      await new Tx(ctx)
        .run('INSERT INTO job_steps (job_id, at, tool, label) VALUES (?, ?, ?, ?)', job.id, ctx.now(), tool ?? null, label)
        .event('job.step', { job: job.id, type: job.type, tool: tool ?? null, label }, { unit: job.unit_id, agent: agent.id, subject: job.id })
        .commit();
    },
    async progress(p) {
      const v = Math.max(0, Math.min(1, p));
      await new Tx(ctx)
        .run('UPDATE jobs SET progress = ? WHERE id = ?', v, job.id)
        .event('job.progress', { job: job.id, progress: v }, { unit: job.unit_id, agent: agent.id, subject: job.id })
        .commit();
    },
    model: {
      async text(o: ModelText) {
        if (agent.kind !== 'llm') throw new UserError(`${agent.name} is a script agent and makes no model calls.`);
        return String(await callModel(ctx, job, agent, self, state, { ...o, system: await systemFor(ctx, agent, o.system), fake: o.fake }));
      },
      async object(o: ModelObject<any>) {
        if (agent.kind !== 'llm') throw new UserError(`${agent.name} is a script agent and makes no model calls.`);
        return callModel(ctx, job, agent, self, state, { ...o, system: await systemFor(ctx, agent, o.system), fake: o.fake }) as any;
      },
    },
    streaksAtRisk: () => atRiskAll(ctx),
    createJob: j => createJob(ctx, { unit: job.unit_id, type: j.type, input: j.input, agent: j.agent, key: `${job.id}:${j.key}`, notBefore: j.notBefore }),
    key: suffix => `${job.id}:${suffix}`,
  };
  return self;
}
