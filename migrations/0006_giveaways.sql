-- Giveaways run by the bot. Entries are deleted 30 days after a giveaway closes; the giveaway and its winners stay.
CREATE TABLE giveaways (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT,                                       -- set once the message is posted
  host_discord_id TEXT NOT NULL,
  prize TEXT NOT NULL,
  details TEXT,
  winner_count INTEGER NOT NULL CHECK (winner_count BETWEEN 1 AND 10),
  required_role_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','cancelled')),
  created_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  closed_at INTEGER,
  draw_id TEXT,                                          -- the one draw that counts, if two ever run at once
  announced_at INTEGER,
  announce_attempts INTEGER NOT NULL DEFAULT 0,
  stale INTEGER NOT NULL DEFAULT 0                       -- the message no longer matches and needs an update
);
CREATE INDEX giveaways_status ON giveaways (status, ends_at);
CREATE INDEX giveaways_message ON giveaways (message_id);
CREATE TABLE giveaway_entries (
  giveaway_id TEXT NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (giveaway_id, discord_id)
);
CREATE TABLE giveaway_winners (
  giveaway_id TEXT NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL,
  replaced_at INTEGER,                                   -- set when a reroll gave the prize to someone else
  created_at INTEGER NOT NULL,
  PRIMARY KEY (giveaway_id, discord_id)
);
