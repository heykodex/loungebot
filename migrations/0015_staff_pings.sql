-- Pings, replies and reactions in the staff chats, push notifications, and what each person wants to hear about.
ALTER TABLE staff_chat_messages ADD COLUMN reply_to INTEGER;                      -- the message it answers, in the same room
ALTER TABLE staff_chat_messages ADD COLUMN mentions TEXT NOT NULL DEFAULT '[]';   -- [[Discord ID, name as written], ...]
ALTER TABLE staff_chat_messages ADD COLUMN gif TEXT;                              -- a picture on Tenor, Giphy or Klipy
ALTER TABLE staff_chat_messages ADD COLUMN color TEXT;                            -- the color of their name in Discord at that moment
CREATE TABLE staff_chat_reactions (
  message_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE TABLE staff_chat_rooms (             -- goes up with every change, so an open chat only reloads when there is something new
  room TEXT PRIMARY KEY,
  version INTEGER NOT NULL
);
CREATE TABLE staff_notify_prefs (           -- no row: important, with DMs
  user_id TEXT PRIMARY KEY,
  push TEXT NOT NULL CHECK (push IN ('all','important','off')),
  dm_chat INTEGER NOT NULL
);
CREATE TABLE staff_push_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,            -- the browser's own address for push messages
  pushed_id INTEGER NOT NULL,               -- the newest notification this device was woken up for
  shown_id INTEGER NOT NULL,                -- the newest one it has shown
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_push_user ON staff_push_devices (user_id);
CREATE TABLE app_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL);   -- keys the website makes for itself, such as the one that signs push messages
CREATE INDEX idx_notifications_unsent ON staff_notifications (id) WHERE kind IN ('announcement-dm','chat-dm') AND delivered_discord_at IS NULL;
