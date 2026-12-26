-- Announcements a Department Head writes for their team in the staff portal. They can ping parts of the team in Discord too.
CREATE TABLE staff_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team TEXT NOT NULL CHECK (team IN ('moderator','event','support','marketplace')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pings TEXT NOT NULL DEFAULT '[]',         -- who to ping in Discord: ["TRIAL","BASE","SENIOR","TEAM"]
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  discord TEXT NOT NULL DEFAULT 'off' CHECK (discord IN ('off','sending','sent','failed')),
  message_url TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_announcements_team ON staff_announcements (team, id);
