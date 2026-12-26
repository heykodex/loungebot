-- Announcements and chats in the staff portal. A room is a team ('event'), a team's trials ('event-trial'), or 'training' for every trial.
CREATE TABLE staff_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pings TEXT NOT NULL DEFAULT '[]',         -- who to ping in Discord: ["BASE","SENIOR","TRIAL","TEAM","INTERN"]
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  discord TEXT NOT NULL DEFAULT 'off' CHECK (discord IN ('off','sending','sent','failed')),
  message_url TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_announcements_room ON staff_announcements (room, id);
CREATE TABLE staff_chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_chat_room ON staff_chat_messages (room, id);
CREATE INDEX idx_chat_author ON staff_chat_messages (author_id, created_at);
