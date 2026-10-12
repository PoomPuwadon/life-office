// The shape of `generated/registry.ts`, written by scripts/gen-registry.ts from
// the folder list. The core reads unit folders only through this.

import type {
  ActionDef, BadgeDef, BoardDef, Capability, FormDef, HandlerModule, SettingDef, StreakDef, ToolDef, Urgency,
} from '../contract';

export type PlaceKind = 'unit_home' | 'hq' | 'rest' | 'archive';

export interface PlaceDef {
  id: string;
  label: string;
  kind: PlaceKind;
  unit?: string;
}

export interface ModelSeed {
  provider: string;
  model: string;
  name: string;
  images: boolean;
  tools: boolean;
  input?: number;
  output?: number;
  long_prompt_tokens?: number;
  long_input?: number;
  long_output?: number;
  note?: string;
}

export interface AgentDef {
  /** '<unit>.<agent>' */
  id: string;
  key: string;
  name: string;
  kind: 'llm' | 'script';
  /** Provider order to try; models are chosen in the admin panel. */
  providers: string[];
  needs: Capability[];
  tools: string[];
  /** Default for the agent's "Rests when idle" setting (`rests_when_idle` in its file; true unless set false). */
  rests: boolean;
  prompt: string;
  file: string;
}

export interface ScheduleDef {
  job: string;
  /** 'HH:MM' Bangkok time, or read from a setting of this unit. */
  at?: string;
  at_setting?: string;
  /** daily (default), or a weekday like 'mon', or a day of the month like 1. */
  on?: string | number;
  /** Or read `on` from a setting of this unit (e.g. a weekday the agent may change). */
  on_setting?: string;
}

/** An outside service a unit reads from (`services:` in department.yaml). GET only. */
export interface ServiceDef {
  id: string;
  /** https origin, e.g. 'https://my.lyfta.app'. Paths are resolved against it and may not leave it. */
  base: string;
  /** The Worker secret sent as a Bearer token. */
  secret: string;
  per_minute?: number;
  per_day?: number;
}

export interface MailKindDef {
  urgency: Urgency;
  push?: 'routine' | 'none';
}

export interface UnitData {
  id: string;
  name: string;
  color: string;
  description: string;
  parent: string | null;
  mail_agent: string | null;
  shares: string[];
  inputs: string[];
  schedule: ScheduleDef[];
  mail_kinds: Record<string, MailKindDef>;
  services: ServiceDef[];
  folder: string;
  isHq: boolean;
  agents: AgentDef[];
  migrations: string[];
  modules: {
    handlers: HandlerModule[];
    forms?: { forms?: FormDef[] };
    actions?: { actions?: ActionDef[] };
    settings?: { settings?: SettingDef[] };
    streaks?: { streaks?: StreakDef[]; badges?: BadgeDef[] };
    board?: { board?: BoardDef };
    tools?: { tools?: ToolDef[] };
  };
}

/** An upload bucket a unit declared as an input (`inputs: [{bucket: <input>}]`), and where it is bound. */
export interface BucketDef {
  /** The name units use, e.g. 'slips' for the source 'bucket:slips'. */
  input: string;
  /** The Worker binding, by convention BUCKET_<INPUT>. */
  binding: string;
  /** The R2 bucket's own name, as its events carry it. */
  bucket_name: string;
}

export interface RegistryData {
  hash: string;
  places: PlaceDef[];
  startingModels: ModelSeed[];
  buckets: BucketDef[];
  units: UnitData[];
}
