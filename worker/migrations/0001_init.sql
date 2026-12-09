-- Accounts, sessions and usage for Resume Tailor. Times are Unix milliseconds.

CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  provider    TEXT NOT NULL,          -- google | github
  provider_id TEXT NOT NULL,
  email       TEXT NOT NULL DEFAULT '',
  name        TEXT NOT NULL DEFAULT '',
  plan        TEXT NOT NULL DEFAULT 'free',   -- free | unlimited (paid plans later)
  cloud_save  INTEGER NOT NULL DEFAULT 1,     -- 1 = remember the user's profile (resume, skills, experience) on the server
  site_until  INTEGER NOT NULL DEFAULT 0,     -- personal-site subscription active until this time (0 = never)
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  UNIQUE (provider, provider_id)
);

-- Only SHA-256 hashes of tokens are stored, never the tokens themselves.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS oauth_states (
  state      TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  verifier   TEXT NOT NULL,
  return_to  TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_codes (
  code_hash  TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- One row per Claude call: which task, when. No resume or job text.
CREATE TABLE IF NOT EXISTS usage (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_user_time ON usage(user_id, created_at);

-- The remembered profile. Deleted when the user turns off "Remember my profile" or deletes the account.
CREATE TABLE IF NOT EXISTS user_data (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  verified   TEXT NOT NULL DEFAULT '[]',    -- [{skill, where}]
  resume     TEXT NOT NULL DEFAULT 'null',  -- base resume JSON
  bank       TEXT NOT NULL DEFAULT '[]',    -- experience not on the resume: [{kind, heading, subheading, date, location, tools, bullets}]
  facts      TEXT NOT NULL DEFAULT '[]',    -- confirmed details: [{about, fact}]
  updated_at INTEGER NOT NULL
);

-- A user's personal website. Live sites render from user_data on every visit, so they
-- update whenever the record changes. frozen_html is the last version, served if the
-- subscription lapses.
CREATE TABLE IF NOT EXISTS sites (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL UNIQUE,
  theme       TEXT NOT NULL DEFAULT 'transit',
  palette     TEXT NOT NULL DEFAULT '',
  copy        TEXT NOT NULL DEFAULT '{}',   -- headline, about, highlights, skills written by Claude
  show        TEXT NOT NULL DEFAULT '{}',   -- which contact kinds are public
  published   INTEGER NOT NULL DEFAULT 0,
  frozen_html TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);
