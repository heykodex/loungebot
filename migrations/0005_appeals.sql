-- Appeals portal (appeal.devlounge.cc). Appeals point at the existing moderation_records; nothing about a record is copied.

-- Sign-in attempts for the appeal host. SQLite can't change a CHECK in place, so the table is rebuilt.
CREATE TABLE oauth_states_v2 (
  state_hash TEXT PRIMARY KEY,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  audience TEXT NOT NULL DEFAULT 'site' CHECK (audience IN ('site','staff','appeal'))
);
INSERT INTO oauth_states_v2 (state_hash, return_to, expires_at, audience) SELECT state_hash, return_to, expires_at, audience FROM oauth_states;
DROP TABLE oauth_states;
ALTER TABLE oauth_states_v2 RENAME TO oauth_states;

-- Appeal sessions are separate from website and staff sessions, so one login can never open another site.
CREATE TABLE appeal_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_appeal_sessions_user ON appeal_sessions (user_id);

CREATE TABLE appeal_tickets (
  id TEXT PRIMARY KEY,                                   -- AP-XXXXXXXX
  record_id TEXT NOT NULL UNIQUE,                        -- one appeal per moderation action; a Senior Moderator can reopen it
  category TEXT NOT NULL CHECK (category IN ('warn','mute','ban')),
  user_discord_id TEXT NOT NULL,
  user_username TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','claimed','awaiting_user','awaiting_staff','closed')),
  reason TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  assigned_to TEXT,                                      -- the moderator's Discord ID while the ticket is claimed
  assigned_name TEXT,
  claimed_at INTEGER,
  closed_by TEXT, closed_by_name TEXT, closed_at INTEGER, close_message TEXT,
  reopened_by TEXT, reopened_by_name TEXT, reopened_at INTEGER, reopen_count INTEGER NOT NULL DEFAULT 0,
  decision TEXT CHECK (decision IN ('accepted','rejected')),   -- for the current open period; the full history is in appeal_decisions
  decided_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_appeal_tickets_user ON appeal_tickets (user_discord_id, created_at);
CREATE INDEX idx_appeal_tickets_list ON appeal_tickets (category, status, updated_at);
CREATE INDEX idx_appeal_tickets_assignee ON appeal_tickets (assigned_to);

CREATE TABLE appeal_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL REFERENCES appeal_tickets(id),
  author_type TEXT NOT NULL CHECK (author_type IN ('user','staff','system')),
  author_id TEXT,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_appeal_messages_ticket ON appeal_messages (ticket_id, id);

-- Evidence is stored here, never as a Discord attachment link (those expire).
CREATE TABLE appeal_evidence (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES appeal_tickets(id),
  kind TEXT NOT NULL CHECK (kind IN ('link','image')),
  url TEXT,
  filename TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  data BLOB,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_appeal_evidence_ticket ON appeal_evidence (ticket_id);

CREATE TABLE appeal_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL REFERENCES appeal_tickets(id),
  kind TEXT NOT NULL CHECK (kind IN ('claim','reassign','release')),
  assigned_to TEXT,
  assigned_name TEXT,
  by_id TEXT NOT NULL,
  by_name TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_appeal_assignments_ticket ON appeal_assignments (ticket_id, id);

CREATE TABLE appeal_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL REFERENCES appeal_tickets(id),
  decision TEXT NOT NULL CHECK (decision IN ('accepted','rejected')),
  outcome TEXT NOT NULL CHECK (outcome IN ('removed','none')),   -- removed = LoungeBot lifted the original action
  explanation TEXT NOT NULL DEFAULT '',
  decided_by TEXT NOT NULL,
  decided_by_name TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_appeal_decisions_ticket ON appeal_decisions (ticket_id, id);

-- What the member sees in the portal. The Discord DM is tracked here too, so a failed one can be retried.
CREATE TABLE appeal_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_discord_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL REFERENCES appeal_tickets(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  dm_attempts INTEGER NOT NULL DEFAULT 0,
  dm_delivered_at INTEGER
);
CREATE INDEX idx_appeal_notifications_user ON appeal_notifications (user_discord_id, read_at);
CREATE INDEX idx_appeal_notifications_dm ON appeal_notifications (dm_delivered_at, dm_attempts, created_at);

CREATE TABLE appeal_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL REFERENCES appeal_tickets(id),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','staff','system')),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX idx_appeal_audit_ticket ON appeal_audit_logs (ticket_id, id);

-- History is never rewritten: messages, evidence, assignments, decisions and the audit trail can be added to and nothing else.
CREATE TRIGGER appeal_messages_no_update BEFORE UPDATE ON appeal_messages BEGIN SELECT RAISE(ABORT, 'Appeal messages cannot be edited.'); END;
CREATE TRIGGER appeal_messages_no_delete BEFORE DELETE ON appeal_messages BEGIN SELECT RAISE(ABORT, 'Appeal messages cannot be deleted.'); END;
CREATE TRIGGER appeal_evidence_no_update BEFORE UPDATE ON appeal_evidence BEGIN SELECT RAISE(ABORT, 'Appeal evidence cannot be changed.'); END;
CREATE TRIGGER appeal_evidence_no_delete BEFORE DELETE ON appeal_evidence BEGIN SELECT RAISE(ABORT, 'Appeal evidence cannot be deleted.'); END;
CREATE TRIGGER appeal_assignments_no_update BEFORE UPDATE ON appeal_assignments BEGIN SELECT RAISE(ABORT, 'Assignment history cannot be changed.'); END;
CREATE TRIGGER appeal_assignments_no_delete BEFORE DELETE ON appeal_assignments BEGIN SELECT RAISE(ABORT, 'Assignment history cannot be deleted.'); END;
CREATE TRIGGER appeal_decisions_no_update BEFORE UPDATE ON appeal_decisions BEGIN SELECT RAISE(ABORT, 'Decisions cannot be changed.'); END;
CREATE TRIGGER appeal_decisions_no_delete BEFORE DELETE ON appeal_decisions BEGIN SELECT RAISE(ABORT, 'Decisions cannot be deleted.'); END;
CREATE TRIGGER appeal_audit_no_update BEFORE UPDATE ON appeal_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit trail cannot be changed.'); END;
CREATE TRIGGER appeal_audit_no_delete BEFORE DELETE ON appeal_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit trail cannot be deleted.'); END;
-- Tickets are never deleted, and the record they appeal never changes.
CREATE TRIGGER appeal_tickets_no_delete BEFORE DELETE ON appeal_tickets BEGIN SELECT RAISE(ABORT, 'Tickets cannot be deleted.'); END;
CREATE TRIGGER appeal_tickets_fixed BEFORE UPDATE OF id, record_id, category, user_discord_id, reason, context, created_at ON appeal_tickets BEGIN SELECT RAISE(ABORT, 'The original appeal cannot be changed.'); END;
