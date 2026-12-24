-- Raid mode. The helper detects raids and does the work; staff steer it with /raid and buttons.
CREATE TABLE raids (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  reason TEXT NOT NULL,
  started_by TEXT NOT NULL,                              -- a Discord ID, or 'system'
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  channel_id TEXT,
  message_id TEXT,
  undo_by TEXT, undo_done INTEGER NOT NULL DEFAULT 0,
  kick_by TEXT, kick_before INTEGER, kick_done INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX raids_one_active ON raids (status) WHERE status='active';
CREATE TABLE raid_members (
  raid_id TEXT NOT NULL REFERENCES raids(id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL,
  held_at INTEGER NOT NULL,
  held_until INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'held' CHECK (state IN ('held','released','kicked')),
  PRIMARY KEY (raid_id, discord_id)
);
