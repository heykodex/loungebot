-- Staff portal sessions are separate from website sessions, so a website login can never open the portal.
-- Rank and job title are deliberately NOT stored: they are recomputed from Discord roles on every visit.
CREATE TABLE staff_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_verified_at INTEGER NOT NULL
);
CREATE INDEX idx_staff_sessions_user ON staff_sessions (user_id);

ALTER TABLE oauth_states ADD COLUMN audience TEXT NOT NULL DEFAULT 'site' CHECK (audience IN ('site','staff'));
