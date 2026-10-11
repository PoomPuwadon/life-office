-- Phase 5: model calls that run on my PC through the local runner.
-- A job's model call is saved here; the runner claims it, runs it and sends
-- the answer back; the job then runs again and the call returns that answer.

CREATE TABLE local_calls (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  model TEXT NOT NULL,
  request TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting','claimed','done','failed','expired','released')),
  runner_id TEXT,
  claimed_at INTEGER,
  lease_until INTEGER,
  result TEXT,
  error TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE (job_id, seq, model)
);
CREATE INDEX local_calls_status ON local_calls(status, created_at);

-- The runner's last report of my plan's usage (5-hour and 7-day windows).
ALTER TABLE runners ADD COLUMN limits TEXT;
