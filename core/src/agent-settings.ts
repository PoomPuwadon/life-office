// Settings a unit's agents may change when I ask them to: only the unit's own,
// and only those it marks `agentEditable`. A change applies from today through
// the same writer as the admin panel (an effective-dated row and an event), so
// streaks follow it from the current period on and past periods keep their old
// value. Each change can be taken back.

import type { SettingChange, SettingDef, UnitSettings } from './contract';
import type { Ctx } from './ctx';
import { kick } from './ctx';
import { first, getState, run, setState, Tx } from './db';
import { getSetting, putSetting } from './settings';
import { recomputeForSetting } from './streaks';
import { bkkDay } from './time';
import { parseJson, UserError } from './util';

const undoKey = (id: number) => `setting_undo:${id}`;

function editableDef(ctx: Ctx, unit: string, key: string): SettingDef {
  const def = ctx.reg.settings(unit).find(d => d.key === key);
  if (!def) throw new UserError(`There is no setting called ${key}.`);
  if (!def.agentEditable) throw new UserError(`${def.label} can only be changed in the admin panel.`);
  if (def.perPeriod) throw new UserError(`${def.label} is set month by month, in the admin panel.`);
  return def;
}

async function afterChange(ctx: Ctx, unit: string, key: string): Promise<void> {
  await recomputeForSetting(ctx, unit, key);
  await kick(ctx, { t: 'reeval' });
}

export function unitSettings(ctx: Ctx, unit: string, by: string): UnitSettings {
  return {
    async editable() {
      const defs = ctx.reg.settings(unit).filter(d => d.agentEditable && !d.perPeriod);
      return Promise.all(defs.map(async def => ({ def, value: await getSetting(ctx, unit, def.key) })));
    },

    async set(key, value): Promise<SettingChange> {
      editableDef(ctx, unit, key);
      const r = await putSetting(ctx, { scope: unit, key, value, by });
      await setState(ctx, undoKey(r.id), JSON.stringify(r.old ?? null));
      await afterChange(ctx, unit, key);
      return { id: r.id, key, label: r.label, old: r.old, new: r.new, effective_from: r.effective_from };
    },

    async revert(id): Promise<SettingChange | null> {
      const row = await first<{ id: number; key: string; value: string; effective_from: string; period: string | null }>(ctx,
        'SELECT id, key, value, effective_from, period FROM settings WHERE id = ? AND scope = ?', id, unit);
      if (!row) return null;
      const def = editableDef(ctx, unit, row.key);
      const today = bkkDay(ctx.now());
      const latest = await first<{ id: number }>(ctx,
        'SELECT id FROM settings WHERE scope = ? AND key = ? AND period IS NULL AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1', unit, row.key, today);
      if (latest?.id !== row.id) throw new UserError(`${def.label} has changed again since then, so this change can’t be undone. Set it in the admin panel, or ask again.`);
      const saved = await getState(ctx, undoKey(id));
      if (saved == null) throw new UserError(`This change to ${def.label} can’t be undone. Set it in the admin panel, or ask again.`);
      const old = parseJson<unknown>(saved, null);
      const current = parseJson<unknown>(row.value, null);
      let out: SettingChange;
      if (old == null) {
        // There was no value before: remove this one, so the default (or nothing) applies again.
        await new Tx(ctx)
          .run('DELETE FROM settings WHERE id = ?', id)
          .event('setting.changed', { scope: unit, key: row.key, label: def.label, old: current, new: def.default ?? null, effective_from: row.effective_from, reverted: true, by }, { unit })
          .commit();
        out = { id, key: row.key, label: def.label, old: current, new: def.default ?? null, effective_from: row.effective_from };
      } else {
        const r = await putSetting(ctx, { scope: unit, key: row.key, value: old, by });
        out = { id: r.id, key: row.key, label: def.label, old: current, new: old, effective_from: r.effective_from };
      }
      await run(ctx, 'DELETE FROM system_state WHERE key = ?', undoKey(id));
      await afterChange(ctx, unit, row.key);
      return out;
    },
  };
}
