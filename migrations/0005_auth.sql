-- 0004 までの学習記録には触れない。招待の発行と新規登録は 11.3。
CREATE TABLE invitations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL CHECK (expires_at > created_at),
  revoked_at  TEXT
);

CREATE TABLE google_accounts (
  user_id       INTEGER PRIMARY KEY REFERENCES users (id),
  sub           TEXT NOT NULL UNIQUE CHECK (length(sub) BETWEEN 1 AND 255),
  invitation_id INTEGER UNIQUE REFERENCES invitations (id),
  linked_at     TEXT NOT NULL,
  disabled_at   TEXT,
  CHECK ((user_id = 1) = (invitation_id IS NULL))
);

CREATE TABLE auth_flows (
  flow_hash     TEXT PRIMARY KEY NOT NULL,
  nonce_hash    TEXT,
  invitation_id INTEGER REFERENCES invitations (id),
  google_sub    TEXT,
  expires_at    TEXT NOT NULL,
  -- Google 認証前、または招待の登録確認待ち。
  CHECK ((nonce_hash IS NOT NULL AND invitation_id IS NULL AND google_sub IS NULL)
      OR (nonce_hash IS NULL AND invitation_id IS NOT NULL AND google_sub IS NOT NULL))
);
CREATE INDEX auth_flows_expiry ON auth_flows (expires_at);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES google_accounts (user_id),
  context_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX auth_sessions_user ON auth_sessions (user_id);
CREATE INDEX auth_sessions_expiry ON auth_sessions (expires_at);
