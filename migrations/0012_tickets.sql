-- Support tickets: a private chat between a member and staff at /tickets. Opened on the website or from Clover's form in Discord.
CREATE TABLE support_tickets (
  id TEXT PRIMARY KEY,                                   -- TK-XXXXXXXX
  category TEXT NOT NULL CHECK (category IN ('help','scam','report','market','partner','staff')),
  user_discord_id TEXT NOT NULL,
  user_username TEXT NOT NULL,
  subject TEXT NOT NULL,
  answers_json TEXT NOT NULL,                            -- the form as it was sent: [[label, answer], ...]
  answers_hash TEXT NOT NULL,                            -- spots the same form sent twice
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','awaiting_user','awaiting_staff','closed')),
  assigned_to TEXT,
  assigned_name TEXT,
  closed_by_name TEXT, closed_at INTEGER,
  user_seen_at INTEGER,                                  -- no Discord message while the member has the chat open
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_support_tickets_user ON support_tickets (user_discord_id, created_at);
CREATE INDEX idx_support_tickets_list ON support_tickets (category, status, updated_at);

CREATE TABLE support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE,                              -- what images point at
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_type TEXT NOT NULL CHECK (author_type IN ('user','staff','system')),
  author_id TEXT,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_support_messages_ticket ON support_messages (ticket_id, id);

CREATE TABLE support_images (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  message_ref TEXT NOT NULL DEFAULT '',                  -- empty: sent with the form
  mime_type TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_support_images_ticket ON support_images (ticket_id);

CREATE TABLE support_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_discord_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  dm_attempts INTEGER NOT NULL DEFAULT 0,
  dm_delivered_at INTEGER
);
CREATE INDEX idx_support_notifications_ticket ON support_notifications (ticket_id, read_at);
CREATE INDEX idx_support_notifications_dm ON support_notifications (dm_delivered_at, dm_attempts, created_at);

CREATE TABLE support_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX idx_support_audit_ticket ON support_audit_logs (ticket_id, id);

-- Nobody can rewrite a conversation. Deleting a whole ticket stays possible, for people who ask for their data to be removed.
CREATE TRIGGER support_messages_no_update BEFORE UPDATE ON support_messages BEGIN SELECT RAISE(ABORT, 'Ticket messages cannot be edited.'); END;
CREATE TRIGGER support_audit_no_update BEFORE UPDATE ON support_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit trail cannot be changed.'); END;
CREATE TRIGGER support_audit_no_delete BEFORE DELETE ON support_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit trail cannot be deleted.'); END;
CREATE TRIGGER support_tickets_fixed BEFORE UPDATE OF id, category, user_discord_id, subject, answers_json, created_at ON support_tickets BEGIN SELECT RAISE(ABORT, 'The original ticket cannot be changed.'); END;
