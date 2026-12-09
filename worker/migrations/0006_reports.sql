-- Problem reports from the "Report a problem" form. Read on the admin page; also emailed to the developer.
CREATE TABLE IF NOT EXISTS reports (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  user_id    TEXT,                       -- the reporter's account, if signed in
  message    TEXT NOT NULL,              -- what they wrote
  details    TEXT NOT NULL DEFAULT '',   -- technical details they chose to include (step, browser, last error code)
  reply_to   TEXT NOT NULL DEFAULT '',   -- an address to answer, only if they gave one
  status     TEXT NOT NULL DEFAULT 'new' -- new | done
);
CREATE INDEX IF NOT EXISTS reports_created ON reports(created_at);
