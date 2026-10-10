// The contract between the core and a unit folder (a department or HQ).
// A folder imports only types from here (as `@life/core`), never core code and
// never another folder. Everything a folder can do goes through the context
// objects the core passes in.

import type { z } from 'zod';

export type Patience = 'now' | 'can_wait';
export type Urgency = 'low' | 'normal' | 'urgent';
export type MailKind = 'message' | 'request' | 'report' | 'action_request';
export type Source = 'live' | 'demo';
export type Capability = 'images' | 'tools';

/** Where a unit's mail can go. `office` is the chief of staff's tray. */
export type MailTo = 'me' | 'office' | `unit:${string}`;

export interface FileRef {
  id: string;
  name: string | null;
  content_type: string | null;
  size: number | null;
}

export interface MailAction {
  key: string;
  use: string;
  label: string;
  args: Record<string, unknown> | null;
  input_schema: unknown;
}

export interface MailInfo {
  id: string;
  thread_id: string;
  reply_to: string | null;
  from_tray: string;
  to_tray: string;
  kind: MailKind;
  subject: string;
  body: string;
  meta: Record<string, unknown> | null;
  actions: MailAction[];
  answer: Record<string, unknown> | null;
  files: FileRef[];
  urgency: Urgency;
  status: 'waiting' | 'in_transit' | 'delivered' | 'handled';
  created_at: number;
  delivered_at: number | null;
}

export interface OutgoingMail {
  to: MailTo;
  kind: MailKind;
  /** The name of this kind of mail in the unit's `mail_kinds`, for its urgency. */
  name?: string;
  subject: string;
  body: string;
  /**
   * Actions from this unit's actions.ts, with per-mail arguments. Clients read
   * two of them: `defaults` ({field: value}) pre-fills the answer, and `choices`
   * ({field: [{id, name}]}) turns a text field into a list to pick from.
   */
  actions?: { use: string; label?: string; args?: Record<string, unknown> }[];
  files?: string[];
  meta?: Record<string, unknown>;
  thread?: string;
  replyTo?: string;
  /** Makes sending safe to repeat: the same key never sends a second mail. */
  key: string;
}

export interface RecordRow {
  id: string;
  unit_id: string;
  type: string;
  data: Record<string, unknown>;
  occurred_at: number;
  day: string;
  source: string | null;
  created_at: number;
  updated_at: number | null;
}

export interface RecordFilter {
  type?: string;
  from?: string; // Bangkok day, inclusive
  to?: string; // Bangkok day, inclusive
  limit?: number;
}

export interface NewRecord {
  type: string;
  data: Record<string, unknown>;
  /** When the fact happened (epoch ms). Defaults to now. */
  occurredAt?: number;
  source?: string;
  /** Makes adding safe to repeat: the same key never adds a second record. */
  key?: string;
}

export interface UnitRecords {
  add(r: NewRecord): Promise<string>;
  update(id: string, data: Record<string, unknown>): Promise<void>;
  remove(id: string): Promise<void>;
  get(id: string): Promise<RecordRow | null>;
  list(f?: RecordFilter): Promise<RecordRow[]>;
}

export interface MemoryEntry {
  id: string;
  unit_id: string | null;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  period: string | null;
  tags: string[];
  created_at: number;
}

export interface MemoryQuery {
  q?: string;
  unit?: string;
  kind?: string;
  period?: string;
  limit?: number;
}

export interface MemoryInput {
  kind: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  period?: string;
  tags?: string[];
  /** Write as shared knowledge rather than this unit's own. */
  shared?: boolean;
  key?: string;
}

export interface UnitSummary {
  id: string;
  name: string;
  description: string;
  parent: string | null;
  hasTray: boolean;
}

export interface AtRiskStreak {
  unit: string;
  streak: string;
  name: string;
  current: number;
}

/** How a service declared in department.yaml (`services:`) is doing. */
export interface ServiceStatus {
  /** Its key is set and this is live data (demo mode never calls out). */
  ready: boolean;
  /** When the last call started, and the last that succeeded (epoch ms). */
  last_call: number | null;
  last_ok: number | null;
  last_error: string | null;
  /** Calls today (Bangkok day) against the declared daily limit. */
  calls_today: number;
  per_day: number | null;
}

/**
 * Outside services. Only GET requests exist, so a unit can read from a service
 * but never change anything there. The core adds the key, which the unit never
 * sees, and keeps within the declared limits.
 */
export interface UnitServices {
  /** Calls `path` (e.g. '/api/v1/workouts') on the service and returns the parsed JSON. Throws an Error with a readable message on failure. */
  get<T = unknown>(service: string, path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  status(service: string): Promise<ServiceStatus>;
}

/** What every handler gets: reading and writing through the core. */
export interface BaseCtx {
  readonly unit: string;
  readonly source: Source;
  now(): Date;
  /** Today's date in Asia/Bangkok, YYYY-MM-DD. */
  today(): string;
  setting<T = unknown>(key: string, opts?: { day?: string; period?: string; global?: boolean }): Promise<T | null>;
  records: UnitRecords;
  /** Another unit's shared records. Empty if the owner is gone or does not share that type. */
  shared(owner: string, type: string, filter?: RecordFilter): Promise<RecordRow[]>;
  memory: { read(q: MemoryQuery): Promise<MemoryEntry[]>; write(e: MemoryInput): Promise<string> };
  files: { get(id: string): Promise<{ ref: FileRef; bytes: ArrayBuffer } | null> };
  units(): UnitSummary[];
  services: UnitServices;
}

/** One change to a setting, as made by a unit's agent. */
export interface SettingChange {
  /** The stored value's id: give it to `revert` to take the change back. */
  id: number;
  key: string;
  label: string;
  old: unknown;
  new: unknown;
  effective_from: string;
}

/**
 * The settings of this unit that its agents may change when I ask (each marked
 * `agentEditable`). A change applies from today, is an event like any other, and
 * can be taken back.
 */
export interface UnitSettings {
  editable(): Promise<{ def: SettingDef; value: unknown }[]>;
  /** Throws an Error with a readable message if the setting is not editable or the value is not valid. */
  set(key: string, value: unknown): Promise<SettingChange>;
  /** Restores the value from before a change. Null if that change is gone already. */
  revert(id: number): Promise<SettingChange | null>;
}

export interface ModelText {
  system?: string;
  prompt: string;
  /** File ids of images to show the model. */
  images?: string[];
  /** Names of tools from the agent's list that this call may use. */
  tools?: string[];
  maxSteps?: number;
  /** Canned answer, used only by the fake provider (tests and demo). */
  fake: () => string;
}

export interface ModelObject<S extends z.ZodType> {
  system?: string;
  prompt: string;
  images?: string[];
  schema: S;
  fake: () => z.infer<S>;
}

export interface JobCtx extends BaseCtx {
  readonly agent: string;
  settings: UnitSettings;
  readonly job: { id: string; type: string; input: unknown; patience: Patience };
  /** The mail that started this job, if any. */
  readonly mail: MailInfo | null;
  send(m: OutgoingMail): Promise<string>;
  thread(threadId: string): Promise<MailInfo[]>;
  /** Report a step for the activity log. */
  step(label: string, tool?: string): Promise<void>;
  progress(p: number): Promise<void>;
  model: {
    text(o: ModelText): Promise<string>;
    object<S extends z.ZodType>(o: ModelObject<S>): Promise<z.infer<S>>;
  };
  streaksAtRisk(): Promise<AtRiskStreak[]>;
  /** Create a job for this unit, now or later. */
  createJob(j: NewJob): Promise<string | null>;
  /** An idempotency key scoped to this job. */
  key(suffix: string): string;
}

export interface NewJob {
  type: string;
  input?: unknown;
  /** Agent id within this unit; defaults to the unit's mail agent. */
  agent?: string;
  /** Do not start before this instant (epoch ms). */
  notBefore?: number;
  key: string;
}

export interface InputCtx extends BaseCtx {
  settings: UnitSettings;
  createJob(j: NewJob): Promise<string | null>;
  send(m: OutgoingMail): Promise<string>;
}

export interface JobHandler {
  type: string;
  /** Which of the unit's agents does it. Defaults to the mail agent. */
  agent?: string;
  usesModel: boolean;
  patience: Patience;
  /** Short label for the activity log, e.g. "Reading a slip". */
  label: string;
  run(ctx: JobCtx, input: unknown): Promise<unknown>;
}

/**
 * What an input handler for an upload bucket ('bucket:<name>') receives: one
 * new object, already copied into the core's files, so `file.id` works with
 * ctx.files.get and model images. The same object is never handed over twice.
 */
export interface BucketItem {
  /** The bucket's input name, e.g. 'slips'. */
  bucket: string;
  /** The object's key in that bucket, e.g. 'KPlus/2026-10-10_143201.jpg'. */
  key: string;
  size: number;
  etag: string;
  /** When the object reached the bucket (epoch ms). */
  uploaded_at: number;
  file: FileRef;
  sha256: string;
}

export interface InputHandler {
  /** e.g. 'health' for POST /ingest/health, or 'bucket:slips' for uploads to a declared bucket (items are BucketItem). */
  source: string;
  handle(ctx: InputCtx, item: unknown): Promise<{ accepted: boolean; duplicate?: boolean }>;
}

export interface TriggerHandler {
  id: string;
  everyMinutes: number;
  run(ctx: InputCtx): Promise<void>;
}

export interface HandlerModule {
  jobs?: JobHandler[];
  inputs?: InputHandler[];
  triggers?: TriggerHandler[];
}

export interface FormDef {
  id: string;
  title: string;
  schema: z.ZodObject;
  save(ctx: InputCtx, values: Record<string, unknown>): Promise<string>;
}

export interface ActionDef {
  id: string;
  label: string;
  input: z.ZodType;
  apply(ctx: InputCtx, mail: MailInfo, input: unknown, args: Record<string, unknown> | null): Promise<void>;
}

export type SettingType = 'number' | 'money' | 'text' | 'select' | 'time' | 'time_range' | 'toggle' | 'list' | 'table';

export interface SettingDef {
  key: string;
  label: string;
  help?: string;
  type: SettingType;
  unit?: string;
  columns?: { key: string; label: string; type: 'text' | 'number'; unit?: string }[];
  options?: string[];
  min?: number;
  max?: number;
  /** Listed on the admin panel's setup checklist. */
  setup?: boolean;
  /** Values apply to one period only and never carry over. */
  perPeriod?: 'month';
  /** System defaults only. Personal values never have one. */
  default?: unknown;
  /** The unit's agents may change it when I ask them to (ctx.settings). */
  agentEditable?: boolean;
}

export interface PeriodView {
  /** 'YYYY-MM-DD' for a day, the Monday's date for a week, 'YYYY-MM' for a month. */
  period: string;
  start: string;
  end: string;
  records: RecordRow[];
  shared: Record<string, RecordRow[]>;
  setting<T = unknown>(key: string): T | null;
  /** True while the period has not ended yet. */
  current: boolean;
}

export interface StreakDef {
  id: string;
  name: string;
  period: 'day' | 'week' | 'month';
  inputs: { records?: string[]; shared?: { owner: string; type: string }[]; settings?: string[] };
  /** true kept, false missed, null skipped (no goal set). */
  kept(p: PeriodView): boolean | null;
  atRisk?(p: PeriodView): boolean;
  xp?: number;
}

export interface BadgeDef {
  id: string;
  name: string;
  streak: string;
  run: number;
}

export type Widget =
  | { kind: 'number'; title: string; value: string; sub?: string }
  | { kind: 'progress'; title: string; value: number; max: number; label?: string }
  | { kind: 'bars'; title: string; bars: { label: string; value: number; max?: number }[] }
  | { kind: 'line'; title: string; points: { x: string; y: number }[] }
  | { kind: 'list'; title: string; items: { text: string; sub?: string }[] }
  | { kind: 'note'; title: string; text: string };

export type BoardDef = (ctx: BaseCtx) => Promise<Widget[] | { panel: { url: string } }>;

export interface ToolDef {
  name: string;
  description: string;
  input: z.ZodType;
  run(ctx: JobCtx, input: unknown): Promise<unknown>;
}
