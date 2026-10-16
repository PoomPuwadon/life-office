// The theme's data client: the only part of the theme that talks to the API.
// It loads GET /state and GET /streaks, follows the event stream, and tells
// whoever listens what changed. The scene and panels get plain data from
// main.ts and never import this file.

import { Api, EventStream, type LifeEvent, type Mode } from '../../../clients/shared/api';
import type { ActivityQuery, ActivityStep, AgentDetail, Brief, Draft, UnitForm, MailItem, MemoryEntry, MemoryQuery, StreakSummary, TrayView, Widget, World } from '../model.ts';
import { Clock } from './clock.ts';

export type Change = { world?: boolean; streaks?: boolean; events?: LifeEvent[]; error?: unknown };

const STREAK_EVENTS = /^(streak|badge|level)\./;

export class Store {
  readonly api: Api;
  readonly clock = new Clock();
  world: World | null = null;
  streaks: StreakSummary | null = null;
  private stream: EventStream | null = null;
  private listeners: ((c: Change) => void)[] = [];
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private loading = false;
  private again = false;

  constructor(mode: Mode) {
    this.api = new Api(mode);
  }

  get mode(): Mode { return this.api.mode; }

  on(cb: (c: Change) => void): void { this.listeners.push(cb); }

  async start(): Promise<void> {
    await Promise.all([this.loadWorld(), this.loadStreaks()]);
    this.stream = new EventStream(this.api, this.world?.cursor ?? 0, ev => this.onEvents(ev), e => this.emit({ error: e }));
    this.stream.start();
  }

  stop(): void { this.stream?.stop(); }

  /** Server time now, in ms. */
  now(): number { return this.clock.now(); }

  /* ---------- reads for the panels and HQ's screens (step d) ---------- */

  agent(id: string): Promise<AgentDetail> { return this.api.get<AgentDetail>(`/agents/${encodeURIComponent(id)}`); }

  tray(id: string): Promise<TrayView> { return this.api.get<TrayView>(`/trays/${encodeURIComponent(id)}`); }

  async board(unit: string): Promise<Widget[]> {
    return (await this.api.get<{ widgets: Widget[] }>(`/units/${encodeURIComponent(unit)}/board`)).widgets;
  }

  async memory(q: MemoryQuery, limit = 60): Promise<MemoryEntry[]> {
    const p = new URLSearchParams({ limit: String(limit) });
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    return (await this.api.get<{ memory: MemoryEntry[] }>(`/memory?${p}`)).memory;
  }

  brief(): Promise<Brief> { return this.api.get<Brief>('/brief/today'); }

  /** One unit's forms. */
  async forms(unit: string): Promise<UnitForm[]> {
    return (await this.api.get<{ forms: UnitForm[] }>('/forms')).forms.filter(f => f.unit === unit);
  }

  /** Fill in a unit's form: it saves at once (no carrier). */
  submitForm(unit: string, form: string, values: Record<string, unknown>): Promise<{ record: string }> {
    return this.api.post(`/forms/${encodeURIComponent(unit)}/${encodeURIComponent(form)}`, values);
  }

  /* ---------- writes and reads for step (e) ---------- */

  /** Write a mail: it waits in my tray's outgoing pile until a carrier collects it. */
  send(d: Draft): Promise<MailItem> { return this.api.post<MailItem>('/mail', d); }

  /** Answer one of a mail's actions (with its form's input), or dismiss the mail. */
  answer(id: string, a: { action?: string; input?: unknown; dismiss?: boolean }): Promise<MailItem> {
    return this.api.post<MailItem>(`/mail/${encodeURIComponent(id)}/actions`, a);
  }

  /** Steps agents took, newest first; `before` (a step id) pages back. */
  async activity(q: ActivityQuery, before?: number, limit = 60): Promise<{ steps: ActivityStep[]; cursor: number | null }> {
    const p = new URLSearchParams({ limit: String(limit) });
    if (q.unit) p.set('unit', q.unit);
    if (q.agent) p.set('agent', q.agent);
    if (before) p.set('before', String(before));
    return this.api.get(`/activity?${p}`);
  }

  private async loadWorld(): Promise<void> {
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    try {
      const sent = Date.now();
      const w = await this.api.get<World>('/state');
      this.clock.sample(w.now, sent, Date.now());
      this.world = w;
      this.emit({ world: true });
    } catch (e) {
      this.emit({ error: e });
    } finally {
      this.loading = false;
      if (this.again) { this.again = false; void this.loadWorld(); }
    }
  }

  private async loadStreaks(): Promise<void> {
    try {
      this.streaks = await this.api.get<StreakSummary>('/streaks');
      this.emit({ streaks: true });
    } catch (e) {
      this.emit({ error: e });
    }
  }

  private onEvents(events: LifeEvent[]): void {
    this.emit({ events });
    // Every change emits an event, so any event means the state may have moved on.
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.loadWorld(), 300);
    if (events.some(e => STREAK_EVENTS.test(e.type))) void this.loadStreaks();
  }

  private emit(c: Change): void { for (const cb of this.listeners) cb(c); }
}
