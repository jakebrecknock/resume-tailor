-- Email sign-in with one-time codes, and one account reachable through several sign-in methods.

-- Every way into an account: ('email', address), ('google', sub), ('github', id).
-- Accounts are matched by verified email, so signing in with Google after signing up by email
-- lands in the same account.
CREATE TABLE IF NOT EXISTS identities (
  provider    TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_id)
);
CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
INSERT OR IGNORE INTO identities (provider, provider_id, user_id, created_at)
  SELECT provider, provider_id, id, created_at FROM users;
CREATE INDEX IF NOT EXISTS users_email ON users(lower(email));

-- One pending code per address. Only a hash of the code is stored.
CREATE TABLE IF NOT EXISTS email_codes (
  email        TEXT PRIMARY KEY,   -- lowercased
  code_hash    TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  sends        INTEGER NOT NULL DEFAULT 1,  -- codes sent in the current hour
  window_start INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
