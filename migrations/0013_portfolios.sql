-- Portfolios: a member's page with their projects, and matchmaking, which compares what people do with what they look for.
-- A portfolio is public once staff have approved at least one of its projects, and as long as staff haven't hidden it.

CREATE TABLE portfolios (
  id TEXT PRIMARY KEY,                                    -- PF-XXXXXXXX, used in the address instead of the Discord ID
  user_discord_id TEXT NOT NULL UNIQUE,
  user_username TEXT NOT NULL,
  headline TEXT NOT NULL,
  about TEXT NOT NULL,
  skills_json TEXT NOT NULL,                              -- what they do, their own choice
  wants_json TEXT NOT NULL DEFAULT '[]',                  -- who they look for
  roles_json TEXT NOT NULL DEFAULT '[]',                  -- verified skill roles, read from Discord when saved
  project TEXT NOT NULL CHECK (project IN ('any','paid','share','fun')),
  matching INTEGER NOT NULL DEFAULT 1,                    -- 0: a portfolio, but not in matchmaking
  hidden_at INTEGER, hidden_by TEXT, hidden_by_name TEXT, hidden_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_pf_recent ON portfolios (hidden_at, updated_at);

CREATE TABLE portfolio_projects (
  id TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  url TEXT,
  mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, data BLOB NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','approved','rejected')),
  reviewer_id TEXT, reviewer_name TEXT, reviewed_at INTEGER, reject_reason TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_pp_portfolio ON portfolio_projects (portfolio_id, status, created_at);
CREATE INDEX idx_pp_queue ON portfolio_projects (status, created_at);

-- "I'd like to team up". One per pair and direction, so nobody can be asked twice by the same person.
CREATE TABLE portfolio_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','accepted','declined')),
  created_at INTEGER NOT NULL,
  answered_at INTEGER,
  UNIQUE (from_id, to_id)
);
CREATE INDEX idx_pr_to ON portfolio_requests (to_id, status);

CREATE TABLE portfolio_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  reporter_discord_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','actioned')),
  handled_by TEXT, handled_by_name TEXT, handled_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (portfolio_id, reporter_discord_id)
);
