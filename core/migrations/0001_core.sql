-- Life Office core schema. The live and demo databases both use it.
-- Times are epoch milliseconds. A `day` column is an Asia/Bangkok date (YYYY-MM-DD).

-- Mirrors of the registry, synced on deploy. Runtime state lives here.
CREATE TABLE units (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT,
  description TEXT,
  parent_id TEXT,
  has_tray INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('llm','script')),
  state TEXT NOT NULL CHECK (state IN ('working','resting')),
  place_id TEXT,
  trip_id TEXT,
  attention TEXT NOT NULL DEFAULT 'none' CHECK (attention IN ('none','needs_you','error')),
  current_job_id TEXT,
  last_rest_place TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE carriers (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('idle','collecting','carrying')),
  place_id TEXT,
  trip_id TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('agent','carrier')),
  subject_id TEXT NOT NULL,
  from_place TEXT NOT NULL,
  to_place TEXT NOT NULL,
  start_at INTEGER NOT NULL,
  arrive_at INTEGER NOT NULL,
  arrived_at INTEGER,
  purpose TEXT NOT NULL,
  meta TEXT,
  turned_from TEXT,
  turned_at REAL,
  status TEXT NOT NULL CHECK (status IN ('active','arrived','cancelled'))
);
CREATE INDEX trips_active ON trips(status, arrive_at);
CREATE INDEX trips_subject ON trips(subject_kind, subject_id, status);

CREATE TABLE mail (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  reply_to TEXT,
  from_tray TEXT NOT NULL,
  to_tray TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('message','request','report','action_request')),
  name TEXT,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  actions TEXT,
  urgency TEXT NOT NULL CHECK (urgency IN ('low','normal','urgent')),
  push TEXT NOT NULL DEFAULT 'none',
  meta TEXT,
  status TEXT NOT NULL CHECK (status IN ('waiting','in_transit','delivered','handled')),
  carrier_id TEXT,
  trip_id TEXT,
  answer TEXT,
  created_by_job TEXT,
  idem_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  picked_up_at INTEGER,
  delivered_at INTEGER,
  handled_at INTEGER
);
CREATE INDEX mail_out ON mail(from_tray, status, created_at);
CREATE INDEX mail_in ON mail(to_tray, status, delivered_at);
CREATE INDEX mail_thread ON mail(thread_id, created_at);
CREATE INDEX mail_trip ON mail(trip_id);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  name TEXT,
  content_type TEXT,
  size INTEGER,
  sha256 TEXT,
  source TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX files_hash ON files(sha256);

CREATE TABLE mail_files (
  mail_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  PRIMARY KEY (mail_id, file_id)
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  type TEXT NOT NULL,
  label TEXT,
  uses_model INTEGER NOT NULL,
  patience TEXT NOT NULL CHECK (patience IN ('now','can_wait')),
  deadline_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','deferred','ready','running','done','failed')),
  wait_reason TEXT,
  input TEXT,
  outcome TEXT,
  result TEXT,
  error TEXT,
  progress REAL,
  origin_mail_id TEXT,
  provider TEXT,
  model TEXT,
  provider_state TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER,
  idem_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  ready_at INTEGER,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX jobs_agent ON jobs(agent_id, status, created_at);
CREATE INDEX jobs_status ON jobs(status, deadline_at);

CREATE TABLE job_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  tool TEXT,
  label TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX job_steps_job ON job_steps(job_id, id);

CREATE TABLE usage (
  id TEXT PRIMARY KEY,
  job_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cost_usd REAL NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX usage_day ON usage(day);

CREATE TABLE records (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  day TEXT NOT NULL,
  source TEXT,
  idem_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  deleted_at INTEGER
);
CREATE INDEX records_q ON records(unit_id, type, day);

CREATE TABLE settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  period TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX settings_unique ON settings(scope, key, effective_from, IFNULL(period, ''));
CREATE INDEX settings_q ON settings(scope, key);

CREATE TABLE memory (
  id TEXT PRIMARY KEY,
  unit_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data TEXT,
  period TEXT,
  tags TEXT,
  ref_kind TEXT,
  ref_id TEXT,
  idem_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER
);
CREATE INDEX memory_q ON memory(kind, unit_id, created_at);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  type TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live','demo')),
  unit_id TEXT,
  agent_id TEXT,
  subject_id TEXT,
  data TEXT NOT NULL
);
CREATE INDEX events_type ON events(type, id);

-- Streaks: all of this is rebuilt from records and settings, never counted up.
CREATE TABLE streak_periods (
  unit_id TEXT NOT NULL,
  streak_id TEXT NOT NULL,
  period TEXT NOT NULL,
  kept INTEGER,
  evaluated_at INTEGER NOT NULL,
  PRIMARY KEY (unit_id, streak_id, period)
);
CREATE TABLE streak_runs (
  unit_id TEXT NOT NULL,
  streak_id TEXT NOT NULL,
  current_run INTEGER NOT NULL,
  best_run INTEGER NOT NULL,
  PRIMARY KEY (unit_id, streak_id)
);
CREATE TABLE xp_awards (
  unit_id TEXT NOT NULL,
  streak_id TEXT NOT NULL,
  period TEXT NOT NULL,
  xp INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (unit_id, streak_id, period)
);
CREATE TABLE badges (
  unit_id TEXT NOT NULL,
  badge_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (unit_id, badge_id)
);
CREATE TABLE levels (
  scope TEXT PRIMARY KEY,
  level INTEGER NOT NULL
);

CREATE TABLE problems (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  ref_kind TEXT,
  ref_id TEXT,
  unit_id TEXT,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX problems_open ON problems(resolved_at, created_at);

CREATE TABLE notices (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  data TEXT,
  created_at INTEGER NOT NULL,
  cleared_at INTEGER
);

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  name TEXT,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_ok_at INTEGER,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE push_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE runners (
  id TEXT PRIMARY KEY,
  last_heartbeat_at INTEGER,
  limited_until INTEGER,
  version TEXT
);

CREATE TABLE briefs (
  day TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  requested_at INTEGER,
  compiled_at INTEGER,
  mail_id TEXT
);

CREATE TABLE once (
  key TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

CREATE TABLE models (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  name TEXT NOT NULL,
  images INTEGER NOT NULL,
  tools INTEGER NOT NULL,
  input_usd_per_m REAL,
  output_usd_per_m REAL,
  long_prompt_tokens INTEGER,
  long_input_usd_per_m REAL,
  long_output_usd_per_m REAL,
  note TEXT,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  retired_at INTEGER,
  UNIQUE (provider, model)
);

CREATE TABLE machine_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('runner','bridge','mcp')),
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE system_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
