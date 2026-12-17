-- LoungeBot schema. Timestamps are unix seconds. Public ids are 128-bit random hex.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  discord_id TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  avatar TEXT,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);

CREATE TABLE oauth_accounts (
  provider TEXT NOT NULL CHECK (provider = 'discord'),
  provider_account_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_account_id),
  UNIQUE (user_id, provider)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE staff_permissions (
  subject_type TEXT NOT NULL CHECK (subject_type IN ('role','user')),
  subject_id TEXT NOT NULL,
  rank TEXT NOT NULL CHECK (rank IN ('moderator','senior','head','management')),
  added_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (subject_type, subject_id)
);

CREATE TABLE moderation_records (
  id TEXT PRIMARY KEY CHECK (length(id) = 32),
  guild_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('warn','mute','ban')),
  target_discord_id TEXT NOT NULL,
  target_username TEXT NOT NULL,
  target_avatar TEXT,
  moderator_discord_id TEXT NOT NULL,
  moderator_username TEXT NOT NULL,
  moderator_rank INTEGER NOT NULL,
  reason TEXT NOT NULL,
  duration_seconds INTEGER,              -- NULL: warning, or permanent ban
  issued_at INTEGER NOT NULL,
  expires_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','active','expired','revoked','failed')),
  version INTEGER NOT NULL DEFAULT 1,
  expiry_attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  edited_at INTEGER,
  CHECK (action <> 'mute' OR duration_seconds IS NOT NULL),
  CHECK ((duration_seconds IS NULL) = (expires_at IS NULL))
);
CREATE INDEX idx_records_target ON moderation_records (target_discord_id, issued_at DESC);
CREATE INDEX idx_records_due ON moderation_records (status, expires_at);
-- At most one live mute and one live ban per member, even under concurrent commands.
CREATE UNIQUE INDEX idx_records_one_live ON moderation_records (guild_id, target_discord_id, action)
  WHERE status IN ('pending','active') AND action IN ('mute','ban');

CREATE TABLE moderation_evidence (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES moderation_records(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image','link')),
  url TEXT,
  filename TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  sha256 TEXT,
  data BLOB,
  uploaded_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER,
  removed_by TEXT,
  CHECK ((kind = 'image' AND data IS NOT NULL AND mime_type IS NOT NULL) OR (kind = 'link' AND url IS NOT NULL))
);
CREATE INDEX idx_evidence_record ON moderation_evidence (record_id, created_at);

CREATE TABLE moderation_notes (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  target_discord_id TEXT NOT NULL,
  record_id TEXT REFERENCES moderation_records(id) ON DELETE CASCADE,
  author_discord_id TEXT NOT NULL,
  author_username TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_notes_target ON moderation_notes (target_discord_id, created_at DESC);

CREATE TABLE moderation_edits (
  id TEXT PRIMARY KEY,
  record_id TEXT REFERENCES moderation_records(id) ON DELETE CASCADE,
  note_id TEXT REFERENCES moderation_notes(id) ON DELETE CASCADE,
  editor_discord_id TEXT NOT NULL,
  editor_username TEXT NOT NULL,
  changes TEXT NOT NULL,                 -- JSON: { field: { from, to } }
  edit_reason TEXT,
  created_at INTEGER NOT NULL,
  CHECK ((record_id IS NULL) <> (note_id IS NULL))
);
CREATE INDEX idx_edits_record ON moderation_edits (record_id, created_at);

CREATE TABLE notification_logs (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES moderation_records(id) ON DELETE CASCADE,
  recipient_discord_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('issued','edited','retraction')),
  status TEXT NOT NULL CHECK (status IN ('sent','failed')),
  error TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_discord_id TEXT NOT NULL,
  action TEXT NOT NULL,
  subject_id TEXT,
  detail TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE interactions (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE pending_notes (
  id TEXT PRIMARY KEY, author_discord_id TEXT NOT NULL, body TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, hits INTEGER NOT NULL);
