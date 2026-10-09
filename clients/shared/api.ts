// The data client every client shares: requests to the API and the event
// stream (polling GET /events). A client is in live mode or demo mode, never
// both; demo mode talks only to /demo/api.

export type Mode = 'live' | 'demo';

export class ApiError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The Access session has ended: the page must be reloaded to sign in again. */
export class SignInNeeded extends ApiError {
  constructor() { super('Your sign-in has ended. Reload the page to sign in again.', 401, 'signin'); }
}

const MODE_KEY = 'life-office-mode';

export function savedMode(): Mode {
  try { return localStorage.getItem(MODE_KEY) === 'demo' ? 'demo' : 'live'; } catch { return 'live'; }
}
export function saveMode(m: Mode): void {
  try { localStorage.setItem(MODE_KEY, m); } catch { /* storage may be blocked */ }
}

export class Api {
  readonly mode: Mode;
  readonly base: string;

  constructor(mode: Mode) {
    this.mode = mode;
    this.base = mode === 'demo' ? '/demo/api' : '/api';
  }

  async request<T = any>(method: string, path: string, body?: unknown, raw?: { body: BodyInit; headers: Record<string, string> }): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.base + path, {
        method,
        credentials: 'same-origin',
        redirect: 'manual',
        headers: raw ? raw.headers : body !== undefined ? { 'content-type': 'application/json' } : {},
        body: raw ? raw.body : body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError('Could not reach Life Office. Check your connection.', 0);
    }
    // Access answers an expired session with a redirect to its login page.
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) throw new SignInNeeded();
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (res.status === 401 && data?.code === 'signin') throw new SignInNeeded();
    if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status}).`, res.status, data?.code ?? null);
    return data as T;
  }

  get<T = any>(path: string): Promise<T> { return this.request<T>('GET', path); }
  post<T = any>(path: string, body: unknown = {}): Promise<T> { return this.request<T>('POST', path, body); }
  put<T = any>(path: string, body: unknown): Promise<T> { return this.request<T>('PUT', path, body); }
  patch<T = any>(path: string, body: unknown): Promise<T> { return this.request<T>('PATCH', path, body); }
  del<T = any>(path: string): Promise<T> { return this.request<T>('DELETE', path); }

  upload(file: File): Promise<{ id: string; name: string; size: number }> {
    return this.request('POST', '/files', undefined, {
      body: file,
      headers: { 'content-type': file.type || 'application/octet-stream', 'x-filename': encodeURIComponent(file.name) },
    });
  }

  fileUrl(id: string): string { return `${this.base}/files/${encodeURIComponent(id)}`; }
}

export interface LifeEvent {
  id: number;
  at: string;
  type: string;
  source: Mode;
  unit: string | null;
  agent: string | null;
  subject: string | null;
  data: Record<string, any>;
}

/** Polls GET /events. Slows down while the page is hidden. */
export class EventStream {
  private api: Api;
  private cursor: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  onEvents: (events: LifeEvent[]) => void;
  onError: (e: unknown) => void;

  constructor(api: Api, cursor: number, onEvents: (e: LifeEvent[]) => void, onError: (e: unknown) => void = () => {}) {
    this.api = api;
    this.cursor = cursor;
    this.onEvents = onEvents;
    this.onError = onError;
  }

  start(): void { this.stopped = false; void this.poll(); }
  stop(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer); }

  private async poll(): Promise<void> {
    if (this.stopped) return;
    let delay = document.hidden ? 15_000 : 1500;
    try {
      const r = await this.api.get<{ events: LifeEvent[]; cursor: number }>(`/events?since=${this.cursor}&limit=500`);
      this.cursor = r.cursor;
      if (r.events.length) {
        this.onEvents(r.events);
        if (r.events.length === 500) delay = 0;
      }
    } catch (e) {
      this.onError(e);
      if (e instanceof SignInNeeded) return;
      delay = 5000;
    }
    this.timer = setTimeout(() => void this.poll(), delay);
  }
}

/** Seconds left on a trip, from the scheduled arrival every client shows. */
export function secondsLeft(arrival: string | null | undefined, now = Date.now()): number {
  if (!arrival) return 0;
  return Math.max(0, Math.ceil((Date.parse(arrival) - now) / 1000));
}
