-- Tailored resumes a signed-in person has made, so they can open them again on any device.
-- Each row holds the tailored resume, the gap report summary and what changed. Job postings are not stored.
CREATE TABLE IF NOT EXISTS saved_resumes (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  data       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS saved_resumes_user ON saved_resumes(user_id, updated_at);
