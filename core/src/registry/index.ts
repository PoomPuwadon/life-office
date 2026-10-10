// Read access to the unit folders, through the generated registry only. The
// core never names a department: it asks the registry.

import type {
  ActionDef, BadgeDef, BoardDef, FormDef, InputHandler, JobHandler, SettingDef, StreakDef, ToolDef, TriggerHandler, UnitSummary,
} from '../contract';
import type { AgentDef, BucketDef, MailKindDef, PlaceDef, RegistryData, ServiceDef, UnitData } from './types';

export const HQ = 'hq';

/** The setting that overrides the urgency of one kind of mail a unit sends. */
export const urgencyKey = (kind: string): string => `mail.${kind}.urgency`;
const URGENCY_HELP = 'Low never notifies you. Normal waits in your tray, and is listed in the twice-daily summary if this kind is part of it. Urgent notifies your phone as soon as it arrives.';

/** Mail kinds I can set the urgency of: every named kind, except brief lines (they go to the chief, not me). */
function urgencySettings(u: UnitData): SettingDef[] {
  return Object.entries(u.mail_kinds ?? {})
    .filter(([k]) => k !== 'default' && k !== 'brief_line')
    .map(([k, v]) => ({
      key: urgencyKey(k), label: `Urgency: ${k.replace(/_/g, ' ')}`, type: 'select' as const, options: ['low', 'normal', 'urgent'],
      default: v.urgency, agentEditable: true, help: URGENCY_HELP,
    }));
}
export const MY_TRAY = 'hq:me';
export const CHIEF_TRAY = 'hq:chief';

/** Job types every unit understands. A unit may override them in handlers/. */
const DEFAULT_JOBS: JobHandler[] = [
  {
    type: 'handle_mail', usesModel: false, patience: 'now', label: 'Filing mail',
    async run(ctx) { await ctx.step('Filed the mail'); return null; },
  },
  {
    type: 'brief_line', usesModel: false, patience: 'can_wait', label: 'Writing a brief line',
    async run() { return 'Nothing to report.'; },
  },
  {
    // Only the demo scenario creates this, to show a failure.
    type: 'demo_fail', usesModel: false, patience: 'now', label: 'DEMO: a job that fails',
    async run(ctx) {
      await ctx.step('DEMO: trying something that will fail');
      throw new Error(ctx.source === 'demo' ? 'DEMO: a simulated failure.' : 'This job type only exists in demo mode.');
    },
  },
];

export class Registry {
  readonly data: RegistryData;
  readonly units: UnitData[];
  private byId = new Map<string, UnitData>();
  private agentsById = new Map<string, { agent: AgentDef; unit: UnitData }>();
  private settingsById = new Map<string, SettingDef[]>();

  constructor(data: RegistryData) {
    this.data = data;
    this.units = data.units;
    for (const u of data.units) {
      this.byId.set(u.id, u);
      for (const a of u.agents) this.agentsById.set(a.id, { agent: a, unit: u });
      // A unit's own settings, then one urgency per kind of mail it sends.
      this.settingsById.set(u.id, [...(u.modules.settings?.settings ?? []), ...urgencySettings(u)]);
    }
  }

  get hash(): string { return this.data.hash; }
  unit(id: string): UnitData | undefined { return this.byId.get(id); }
  hasTray(id: string): boolean { return (this.byId.get(id)?.agents.length ?? 0) > 0; }
  /** Units with an agent (and so a tray), HQ last. */
  trayUnits(): UnitData[] { return this.units.filter(u => u.agents.length > 0); }
  summaries(): UnitSummary[] {
    return this.units.map(u => ({ id: u.id, name: u.name, description: u.description, parent: u.parent, hasTray: u.agents.length > 0 }));
  }

  agents(): { agent: AgentDef; unit: UnitData }[] { return [...this.agentsById.values()]; }
  agent(id: string): { agent: AgentDef; unit: UnitData } | undefined { return this.agentsById.get(id); }
  mailAgentOf(unitId: string): AgentDef | undefined {
    const u = this.byId.get(unitId);
    if (!u || !u.mail_agent) return undefined;
    return u.agents.find(a => a.key === u.mail_agent);
  }

  /** Where an agent works. HQ's agents work at HQ. */
  homeOf(agentId: string): string {
    const unitId = agentId.split('.')[0];
    return unitId === HQ ? 'hq' : `unit:${unitId}`;
  }

  places(): PlaceDef[] {
    const homes: PlaceDef[] = this.units.filter(u => u.agents.length > 0 && u.id !== HQ)
      .map(u => ({ id: `unit:${u.id}`, label: u.name, kind: 'unit_home', unit: u.id }));
    return [...this.data.places, ...homes];
  }
  restPlaces(): PlaceDef[] { return this.data.places.filter(p => p.kind === 'rest'); }

  trayOfUnit(unitId: string): string { return unitId === HQ ? CHIEF_TRAY : `unit:${unitId}`; }
  unitOfTray(tray: string): string | null {
    if (tray === CHIEF_TRAY) return HQ;
    if (tray.startsWith('unit:')) return tray.slice(5);
    return null;
  }
  trayPlace(tray: string): string { return tray.startsWith('hq:') ? 'hq' : tray; }
  trays(): string[] { return [MY_TRAY, CHIEF_TRAY, ...this.trayUnits().filter(u => u.id !== HQ).map(u => `unit:${u.id}`)]; }

  jobHandler(unitId: string, type: string): JobHandler | undefined {
    const u = this.byId.get(unitId);
    const own = u?.modules.handlers.flatMap(h => h.jobs ?? []).find(j => j.type === type);
    return own ?? DEFAULT_JOBS.find(j => j.type === type);
  }
  inputHandlers(source: string): { unit: UnitData; handler: InputHandler }[] {
    return this.units.flatMap(u => u.modules.handlers.flatMap(h => h.inputs ?? [])
      .filter(i => i.source === source).map(handler => ({ unit: u, handler })));
  }
  /** Upload buckets that some unit declared as an input. */
  buckets(): BucketDef[] { return this.data.buckets ?? []; }
  bucket(input: string): BucketDef | undefined { return this.buckets().find(b => b.input === input); }
  bucketByName(name: string): BucketDef | undefined { return this.buckets().find(b => b.bucket_name === name); }
  triggers(): { unit: UnitData; trigger: TriggerHandler }[] {
    return this.units.flatMap(u => u.modules.handlers.flatMap(h => h.triggers ?? []).map(trigger => ({ unit: u, trigger })));
  }
  forms(unitId: string): FormDef[] { return this.byId.get(unitId)?.modules.forms?.forms ?? []; }
  action(unitId: string, id: string): ActionDef | undefined {
    return this.byId.get(unitId)?.modules.actions?.actions?.find(a => a.id === id);
  }
  settings(unitId: string): SettingDef[] { return this.settingsById.get(unitId) ?? []; }
  services(unitId: string): ServiceDef[] { return this.byId.get(unitId)?.services ?? []; }
  streaks(unitId: string): StreakDef[] { return this.byId.get(unitId)?.modules.streaks?.streaks ?? []; }
  badges(unitId: string): BadgeDef[] { return this.byId.get(unitId)?.modules.streaks?.badges ?? []; }
  board(unitId: string): BoardDef | undefined { return this.byId.get(unitId)?.modules.board?.board; }
  tools(unitId: string): ToolDef[] { return this.byId.get(unitId)?.modules.tools?.tools ?? []; }
  mailKind(unitId: string, name: string | undefined): MailKindDef {
    const kinds = this.byId.get(unitId)?.mail_kinds ?? {};
    return (name && kinds[name]) || kinds.default || { urgency: 'normal' };
  }
  /** Does a unit share a record type with others? */
  shares(owner: string, type: string): boolean { return this.byId.get(owner)?.shares.includes(type) ?? false; }
}
