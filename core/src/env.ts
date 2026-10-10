import type { Source } from './contract';
import type { Engine } from './engine-do';

export type EngineBody =
  | { t: 'dispatch' }
  | { t: 'arrive'; trip: string }
  | { t: 'wake'; agent: string }
  | { t: 'job_done'; job: string }
  | { t: 'job_paused'; job: string }
  | { t: 'reeval' }
  | { t: 'push'; kind: 'urgent' | 'routine' | 'notice'; ref: string }
  | { t: 'demo'; step: number };

export type EngineMsg = EngineBody & { source: Source };
export type WorkMsg = { job: string; source: Source };

/** An R2 event notification (or one the bucket scan makes up): always live data. */
export interface BucketEvent {
  account?: string;
  action: string;
  bucket: string;
  object: { key: string; size?: number; eTag?: string };
  eventTime?: string;
  /** Set when the scan queued it rather than R2. */
  scan?: boolean;
}

export interface Env {
  DB: D1Database;
  DEMO_DB?: D1Database;
  FILES: R2Bucket;
  ASSETS?: Fetcher;
  ENGINE_Q: Queue<EngineMsg>;
  WORK_Q: Queue<WorkMsg>;
  /** The engine's single writer, one instance per source; its alarms time trips and walks. */
  ENGINE?: DurableObjectNamespace<Engine>;
  /** Upload events from R2 buckets that units declared as inputs (bound as BUCKET_<NAME>). */
  UPLOADS_Q?: Queue<BucketEvent>;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  DEV_NO_AUTH?: string;
  MACHINE_URL?: string;
  /** Tests only: every model call goes to the fake provider. */
  FAKE_PROVIDER?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  FILE_LINK_SECRET?: string;
}

/** Secret names the admin panel reports as set or not set. Values are never read out. Keys for a unit's outside services come from its department.yaml. */
export const SECRET_NAMES = [
  'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENROUTER_API_KEY',
  'VAPID_PRIVATE_KEY', 'VAPID_PUBLIC_KEY', 'FILE_LINK_SECRET',
] as const;
