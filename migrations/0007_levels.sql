-- Levels. Only how much someone chatted is kept, never what they said.
CREATE TABLE member_levels (
  discord_id TEXT PRIMARY KEY,
  xp INTEGER NOT NULL DEFAULT 0,
  last_xp_at INTEGER NOT NULL,
  left_at INTEGER                                        -- set while they aren't in the server; deleted after 90 days
);
CREATE INDEX member_levels_xp ON member_levels (xp DESC);
