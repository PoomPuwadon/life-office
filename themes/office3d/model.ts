// The shapes this theme reads from the API (GET /api/state and friends).
// Types only: the data client fills them, the scene and panels read them.

export type Trip = {
  id: string; from: string; to: string; start: string; arrival: string;
  turned_back?: { from_trip: string; at_fraction: number };
};
export type Location = { place: string } | { trip: Trip };

export type Unit = {
  id: string; name: string; color: string; description: string; parent: string | null;
  has_tray: boolean; agents: string[]; board: string; is_hq: boolean; forms: string[];
};
export type Place = { id: string; label: string; kind: string; unit?: string };
export type Agent = {
  id: string; unit: string; name: string; kind: 'llm' | 'script';
  state: 'working' | 'resting'; location: Location; attention: 'none' | 'needs_you' | 'error';
  home: string; needs: string[];
  job: { id: string; type: string; label: string; progress: number | null } | null;
  waiting: number;
};
export type Carrier = {
  id: string; state: 'idle' | 'collecting' | 'carrying'; location: Location; active: boolean;
  target: { from_tray: string; to_tray: string } | null;
  load: { from_tray: string; to_tray: string; mail: string[] } | null;
};
export type Tray = { id: string; place: string; incoming: number; outgoing: number };
export type Notice = { id: string; kind: string; message: string; created_at: string };

export type World = {
  now: string;
  source: 'live' | 'demo';
  cursor: number;
  units: Unit[];
  places: Place[];
  agents: Agent[];
  carriers: Carrier[];
  trays: Tray[];
  notices: Notice[];
  problems_open: number;
  spend: { today_usd: number; cap_usd: number | null; capped: boolean };
};

export type StreakSummary = {
  units: { unit: string; xp: number; level: number; badges: unknown[];
    streaks: { id: string; name: string; period: string; current: number; best: number; at_risk: boolean }[] }[];
  overall: { xp: number; level: number };
};

export const MY_TRAY = 'hq:me';
export const CHIEF_TRAY = 'hq:chief';

/**
 * A moment the scene acts out, taken from an event by main.ts (the scene never
 * sees raw events): an agent called over the announcement, a job starting,
 * finishing or failing, an agent setting off on a trip. `at` is server time in ms.
 */
export type Cue = {
  kind: 'called' | 'started' | 'finished' | 'failed' | 'moved'; agent: string; place: string | null; at: number;
  /** For `moved`: the trip, and the state it walks towards. */
  trip?: Trip; state?: Agent['state'];
};

/* ---------- step (d): what the panels and HQ's screens show ---------- */

export type JobView = {
  id: string; type: string; label: string | null; status: string; progress: number | null;
  provider: string | null; model: string | null; error: string | null;
  created_at: string | null; started_at: string | null; finished_at: string | null;
  steps?: { at: string; tool: string | null; label: string }[]; tools?: string[];
};
/** GET /agents/:id */
export type AgentDetail = {
  agent: Pick<Agent, 'id' | 'unit' | 'name' | 'kind' | 'state' | 'attention' | 'location' | 'home'>;
  job: JobView | null; queue: JobView[]; history: JobView[];
  providers: { provider: string; model: string; name: string; available: boolean }[];
};
/** Something I can do about a mail (approve, pick a category); `input_schema` is a small form when it needs input. */
export type MailAction = { key: string; use: string; label: string; args: Record<string, unknown> | null; input_schema: unknown };
export type MailItem = {
  id: string; thread_id: string; from_tray: string; to_tray: string; kind: string; subject: string; body: string;
  actions: MailAction[]; answer: Record<string, unknown> | null; urgency: string; status: string;
  created_at: string; delivered_at: string | null;
};
/** A mail I write (POST /mail): to "office" (the chief of staff) or "unit:<id>". */
export type Draft = { to: string; subject: string; body: string; kind: 'message' | 'request'; urgency: 'low' | 'normal' | 'urgent'; reply_to?: string };
/** One step an agent took (GET /activity). */
export type ActivityStep = { id: number; at: string; tool: string | null; label: string; job_id: string; agent_id: string; unit_id: string; type: string; job_label: string | null };
export type ActivityQuery = { unit: string; agent: string };
/** GET /trays/:id */
export type TrayView = { id: string; incoming: MailItem[]; outgoing: MailItem[] };
/** One widget of a unit's board (GET /units/:id/board). */
export type Widget =
  | { kind: 'number'; title: string; value: string; sub?: string }
  | { kind: 'progress'; title: string; value: number; max: number; label?: string }
  | { kind: 'bars'; title: string; bars: { label: string; value: number; max?: number }[] }
  | { kind: 'line'; title: string; points: { x: string; y: number }[] }
  | { kind: 'list'; title: string; items: { text: string; sub?: string }[] }
  | { kind: 'note'; title: string; text: string };
/** A unit's form (GET /forms), e.g. Finance's "Log spending"; `schema` is JSON Schema. */
export type UnitForm = { unit: string; id: string; title: string; schema: unknown };
/** GET /memory */
export type MemoryEntry = {
  id: string; unit_id: string | null; kind: string; title: string; body: string;
  period: string | null; tags: string[]; created_at: string;
};
export type MemoryQuery = { q: string; unit: string; kind: string; period: string };
/** GET /brief/today */
export type Brief = { day: string; status: string; time: string; lines: { unit: string; name: string; text: string | null }[] };
/** What HQ's screens show: my tray, every department's board, today's brief. */
export type HqData = { mail: MailItem[]; boards: Record<string, Widget[]>; brief: Brief | null };
