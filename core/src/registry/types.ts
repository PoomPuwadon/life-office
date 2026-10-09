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

export interface RegistryData {
  hash: string;
  places: PlaceDef[];
  startingModels: ModelSeed[];
  units: UnitData[];
}
