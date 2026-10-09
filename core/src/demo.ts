// Demo mode: a sandbox with its own database, file prefix and only the fake
// provider. It never reads or writes live data. A scripted scenario runs while
// a demo client is watching, and stops when nobody is.

import type { Ctx } from './ctx';
import { kickAt } from './ctx';
import { all, getState, run, setState, Tx } from './db';
import { createJob } from './jobs/create';
import { createMail } from './mail';
import { agentProviders, listModels } from './providers/models';
import { CHIEF_TRAY, HQ, MY_TRAY } from './registry';
import { getGlobal, putSetting, GLOBAL } from './settings';
import { forgetSync, ensureSynced } from './sync';

const ACTIVE_MS = 10 * 60_000;
const STEP_SECONDS = 25;
const TABLES = ['units', 'agents', 'carriers', 'trips', 'mail', 'files', 'mail_files', 'jobs', 'job_steps', 'usage', 'records', 'settings',
  'memory', 'events', 'streak_periods', 'streak_runs', 'xp_awards', 'badges', 'levels', 'problems', 'notices', 'push_subscriptions',
  'push_log', 'runners', 'briefs', 'once', 'models', 'machine_tokens', 'system_state'];

function assertDemo(ctx: Ctx): void {
  if (ctx.source !== 'demo') throw new Error('Demo functions only run on the demo sandbox.');
}

/** Called whenever a demo client polls: keeps the scenario going. */
export async function demoSeen(ctx: Ctx): Promise<void> {
  assertDemo(ctx);
  const last = Number(await getState(ctx, 'demo_seen') ?? 0);
  if (ctx.now() - last < 60_000) return;
  await setState(ctx, 'demo_seen', String(ctx.now()));
  const running = Number(await getState(ctx, 'demo_running_until') ?? 0);
  if (running < ctx.now()) await demoStart(ctx);
}

export async function demoStart(ctx: Ctx): Promise<void> {
  assertDemo(ctx);
  await ensureSynced(ctx);
  await seed(ctx);
  await setState(ctx, 'demo_seen', String(ctx.now()));
  await setState(ctx, 'demo_running_until', String(ctx.now() + (STEP_SECONDS + 30) * 1000));
  const step = Number(await getState(ctx, 'demo_step') ?? 0);
  await kickAt(ctx, ctx.now() + 2000, { t: 'demo', step });
}

export async function demoReset(ctx: Ctx): Promise<void> {
  assertDemo(ctx);
  for (const t of TABLES) await run(ctx, `DELETE FROM ${t}`);
  forgetSync();
  await demoStart(ctx);
}

/** Every LLM agent gets the first listed model and the cap is set, so the fake provider can run. */
async function seed(ctx: Ctx): Promise<void> {
  if ((await getGlobal(ctx, 'spend.daily_cap_usd')) == null) await putSetting(ctx, { scope: GLOBAL, key: 'spend.daily_cap_usd', value: 1 });
  const models = (await listModels(ctx, false)).filter(m => m.provider !== 'claude-local');
  for (const { agent } of ctx.reg.agents()) {
    if (agent.kind !== 'llm') continue;
    const list = await agentProviders(ctx, agent.id);
    if (list.some(e => e.model)) continue;
    const m = models.find(x => (!agent.needs.includes('images') || x.images) && (!agent.needs.includes('tools') || x.tools));
    if (m) await putSetting(ctx, { scope: `agent:${agent.id}`, key: 'providers', value: [{ provider: m.provider, model: m.model }] });
  }
}

export async function demoStep(ctx: Ctx, step: number): Promise<void> {
  assertDemo(ctx);
  const seen = Number(await getState(ctx, 'demo_seen') ?? 0);
  if (ctx.now() - seen > ACTIVE_MS) { await setState(ctx, 'demo_running_until', '0'); return; }
  const units = ctx.reg.trayUnits().filter(u => u.id !== HQ);
  const pick = units.length ? units[step % units.length] : null;
  const n = step % 5;
  try {
    if (n === 0 && pick) {
      await createMail(ctx, {
        fromTray: `unit:${pick.id}`, toTray: MY_TRAY, kind: 'report', subject: `DEMO: an update from ${pick.name}`,
        body: 'DEMO: sample text. Nothing here is real.', urgency: 'normal', idemKey: `demo:${step}`,
      });
    } else if (n === 1) {
      await createMail(ctx, {
        fromTray: MY_TRAY, toTray: CHIEF_TRAY, kind: 'message', subject: 'DEMO: please file this for me',
        body: 'DEMO: a sample message to the office.', urgency: 'normal', push: 'none', idemKey: `demo:${step}`,
      });
    } else if (n === 2 && pick) {
      await createMail(ctx, {
        fromTray: CHIEF_TRAY, toTray: `unit:${pick.id}`, kind: 'request', subject: 'DEMO: a request from the chief of staff',
        body: 'DEMO: sample request.', urgency: 'normal', idemKey: `demo:${step}`,
      });
    } else if (n === 3 && pick) {
      await createJob(ctx, { unit: pick.id, type: 'demo_fail', key: `demo:${step}` });
    } else if (n === 4 && pick) {
      const runs = await all<{ n: number }>(ctx, 'SELECT COUNT(*) AS n FROM events WHERE type = ?', 'streak.extended');
      const current = (runs[0]?.n ?? 0) + 1;
      const tx = new Tx(ctx).event('streak.extended', { streak: 'demo', name: 'DEMO streak', period: 'day', current, best: current, demo: true }, { unit: pick.id });
      if (current % 3 === 0) tx.event('badge.earned', { badge: `demo-${current}`, name: `DEMO badge, ${current} in a row`, streak: 'demo', run: current, demo: true }, { unit: pick.id });
      await tx.commit();
    }
  } catch (e) {
    console.error('demo step failed', e);
  }
  await setState(ctx, 'demo_step', String(step + 1));
  await setState(ctx, 'demo_running_until', String(ctx.now() + (STEP_SECONDS + 30) * 1000));
  await kickAt(ctx, ctx.now() + STEP_SECONDS * 1000, { t: 'demo', step: step + 1 });
}
