-- The every-minute check that gives XP, welcomes people and notices raids.
CREATE TABLE watch_state (
  id INTEGER PRIMARY KEY CHECK (id=1),
  data TEXT NOT NULL DEFAULT '{}',                       -- where it stopped reading, and what is still waiting. Never what anyone wrote
  busy_until INTEGER NOT NULL DEFAULT 0                  -- so two checks never run at once
);
INSERT INTO watch_state (id) VALUES (1);
ALTER TABLE member_levels ADD COLUMN role_level INTEGER NOT NULL DEFAULT 0;   -- the level role they were last given; -1: give it back quietly
ALTER TABLE member_levels ADD COLUMN checked_at INTEGER NOT NULL DEFAULT 0;   -- when the bot last looked if they are still in the server
ALTER TABLE raid_members ADD COLUMN applied INTEGER NOT NULL DEFAULT 0;       -- 1 once they are timed out
