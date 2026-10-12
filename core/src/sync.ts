// Keeps the database's mirror of the unit folders up to date. Adding or
// deleting a folder needs no other change: the next deploy syncs it here.

import { kick, type Ctx } from './ctx';
import { all, getState, setState, Tx } from './db';
import { numberSetting } from './settings';

/** One indexed read per request; a database that was reset or restored is re-synced at once. */
export async function ensureSynced(ctx: Ctx): Promise<void> {
  if ((await getState(ctx, 'registry_hash')) !== ctx.reg.hash) await syncRegistry(ctx);
}

/** Kept for callers that reset a database; syncing no longer caches anything. */
export function forgetSync(): void {}

export async function syncRegistry(ctx: Ctx): Promise<void> {
  const reg = ctx.reg;
  const tx = new Tx(ctx);
  const units = new Map((await all<{ id: string; active: number }>(ctx, 'SELECT id, active FROM units')).map(u => [u.id, u.active]));
  for (const u of reg.units) {
    tx.run(`INSERT INTO units (id, name, color, description, parent_id, has_tray, active) VALUES (?, ?, ?, ?, ?, ?, 1)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color, description = excluded.description,
            parent_id = excluded.parent_id, has_tray = excluded.has_tray, active = 1`,
      u.id, u.name, u.color, u.description, u.parent, u.agents.length ? 1 : 0);
    if (units.get(u.id) !== 1) tx.event('unit.added', { id: u.id, name: u.name }, { unit: u.id });
  }
  for (const [id, active] of units) {
    if (active && !reg.unit(id)) {
      tx.run('UPDATE units SET active = 0 WHERE id = ?', id);
      tx.event('unit.removed', { id }, { unit: id });
    }
  }

  const agents = new Map((await all<{ id: string; active: number }>(ctx, 'SELECT id, active FROM agents')).map(a => [a.id, a.active]));
  const rests = reg.restPlaces();
  let i = agents.size;
  for (const { agent, unit } of reg.agents()) {
    if (!agents.has(agent.id)) {
      // A new agent starts resting: at a rest place, or at its desk if its file says it does not rest when idle.
      const place = agent.rests ? rests[i++ % rests.length].id : reg.homeOf(agent.id);
      tx.run(`INSERT INTO agents (id, unit_id, name, kind, state, place_id, last_rest_place, active) VALUES (?, ?, ?, ?, 'resting', ?, ?, 1)`,
        agent.id, unit.id, agent.name, agent.kind, place, place);
      tx.event('agent.added', { agent: agent.id, name: agent.name, place }, { unit: unit.id, agent: agent.id });
    } else {
      tx.run('UPDATE agents SET unit_id = ?, name = ?, kind = ?, active = 1 WHERE id = ?', unit.id, agent.name, agent.kind, agent.id);
    }
  }
  // Agents that rest at their desk by default are asked to check where they are (one resting elsewhere walks back).
  for (const { agent } of reg.agents()) if (!agent.rests && agents.has(agent.id)) tx.onCommit(() => kick(ctx, { t: 'wake', agent: agent.id }));
  for (const [id, active] of agents) {
    if (active && !reg.agent(id)) {
      tx.run('UPDATE agents SET active = 0 WHERE id = ?', id);
      tx.event('agent.removed', { agent: id }, { agent: id });
    }
  }

  for (const m of reg.data.startingModels) {
    tx.run(`INSERT OR IGNORE INTO models (id, provider, model, name, images, tools, input_usd_per_m, output_usd_per_m, long_prompt_tokens,
            long_input_usd_per_m, long_output_usd_per_m, note, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'starting list', ?)`,
      `${m.provider}:${m.model}`, m.provider, m.model, m.name, m.images ? 1 : 0, m.tools ? 1 : 0, m.input ?? null, m.output ?? null,
      m.long_prompt_tokens ?? null, m.long_input ?? null, m.long_output ?? null, m.note ?? null, ctx.now());
  }
  await tx.commit();
  await syncCarriers(ctx);
  await setState(ctx, 'registry_hash', reg.hash);
  await setState(ctx, 'registry_synced_at', String(ctx.now()));
}

/** Makes the number of active carriers match the setting. */
export async function syncCarriers(ctx: Ctx): Promise<void> {
  const want = Math.max(1, Math.round(await numberSetting(ctx, 'carriers.count')));
  const rows = await all<{ id: string; state: string; trip_id: string | null; active: number }>(ctx, 'SELECT id, state, trip_id, active FROM carriers');
  const byId = new Map(rows.map(r => [r.id, r]));
  const tx = new Tx(ctx);
  for (let n = 1; n <= want; n++) {
    const id = `carrier-${n}`;
    const r = byId.get(id);
    if (!r) {
      tx.run("INSERT INTO carriers (id, state, place_id, active) VALUES (?, 'idle', 'hq', 1)", id);
      tx.event('carrier.added', { carrier: id, place: 'hq' }, { subject: id });
    } else if (!r.active) {
      tx.run('UPDATE carriers SET active = 1 WHERE id = ?', id);
      tx.event('carrier.added', { carrier: id, place: 'hq' }, { subject: id });
    }
  }
  for (const r of rows) {
    const n = Number(r.id.split('-')[1]);
    if (r.active && n > want) {
      tx.run('UPDATE carriers SET active = 0 WHERE id = ?', r.id);
      tx.event('carrier.removed', { carrier: r.id, busy: !!r.trip_id }, { subject: r.id });
    }
  }
  await tx.commit();
}
