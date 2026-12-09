-- Anonymous daily counts of what happened (no user, no content): e.g. ("2026-12-08", "error", "compile_failed").
CREATE TABLE IF NOT EXISTS events (
  day  TEXT NOT NULL,
  kind TEXT NOT NULL,   -- use | error | client
  code TEXT NOT NULL,
  n    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, code)
);
