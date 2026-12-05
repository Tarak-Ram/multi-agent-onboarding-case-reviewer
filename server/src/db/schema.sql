-- Timestamps are ISO 8601 UTC so they pass z.iso.datetime().
-- Agent names are not listed here: they are defined once, in packages/shared/src/names.ts.

CREATE TABLE IF NOT EXISTS cases (
  id            TEXT PRIMARY KEY,
  customer_type TEXT NOT NULL CHECK (customer_type IN ('INDIVIDUAL','COMPANY')),
  display_name  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'PENDING_REVIEW'
                CHECK (status IN ('PENDING_REVIEW','APPROVED','REJECTED','IN_MANUAL_REVIEW')),
  payload_json  TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS review_runs (
  id                  TEXT PRIMARY KEY,
  case_id             TEXT NOT NULL REFERENCES cases(id),
  mode                TEXT NOT NULL CHECK (mode IN ('HUMAN_APPROVAL_REQUIRED','REVIEW_ON_EXCEPTION')),
  status              TEXT NOT NULL CHECK (status IN ('RUNNING','AWAITING_HUMAN','COMPLETED','FAILED')),
  recommendation_json TEXT,
  final_decision      TEXT CHECK (final_decision IN ('APPROVE','REJECT','REFER')),
  decided_by          TEXT CHECK (decided_by IN ('SYSTEM','HUMAN')),
  override_reason     TEXT,
  started_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at         TEXT
);

CREATE TABLE IF NOT EXISTS run_steps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id      TEXT NOT NULL REFERENCES review_runs(id),
  seq         INTEGER NOT NULL,
  agent       TEXT NOT NULL,
  attempt     INTEGER NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('STARTED','SUCCEEDED','FAILED','SKIPPED')),
  input_json  TEXT,
  output_json TEXT,
  error       TEXT,
  duration_ms INTEGER,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS case_actions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id      TEXT NOT NULL REFERENCES cases(id),
  run_id       TEXT NOT NULL REFERENCES review_runs(id),
  decision     TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT','REFER')),
  actor        TEXT NOT NULL CHECK (actor IN ('SYSTEM','HUMAN')),
  policy_level INTEGER NOT NULL,
  reason       TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_review_runs_case ON review_runs (case_id, started_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_run_steps_run ON run_steps (run_id, seq);
CREATE INDEX IF NOT EXISTS idx_case_actions_case ON case_actions (case_id, created_at);
