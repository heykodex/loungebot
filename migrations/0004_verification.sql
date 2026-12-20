-- Verification, alt detection, the launch spin and member inventory.
-- Only the real account of a person keeps an IP address; alts are linked to it and their IP is not kept.
CREATE TABLE member_ips (
  discord_id TEXT PRIMARY KEY, ip TEXT NOT NULL, first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL
);
CREATE INDEX member_ips_ip ON member_ips (ip);
CREATE TABLE alt_links (
  alt_discord_id TEXT PRIMARY KEY, main_discord_id TEXT NOT NULL, detected_at INTEGER NOT NULL
);
CREATE INDEX alt_links_main ON alt_links (main_discord_id);
CREATE TABLE admin_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, discord_id TEXT, other_discord_id TEXT, detail TEXT, created_at INTEGER NOT NULL
);
-- The first 100 members to sign in get one spin. The unique slot makes the cap hold under concurrent logins.
CREATE TABLE spin_slots (
  discord_id TEXT PRIMARY KEY, slot INTEGER NOT NULL UNIQUE CHECK (slot BETWEEN 1 AND 100),
  granted_at INTEGER NOT NULL, spun_at INTEGER, prize TEXT
);
CREATE TABLE inventory (
  id TEXT PRIMARY KEY, discord_id TEXT NOT NULL, prize TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX inventory_owner ON inventory (discord_id, created_at);
CREATE TRIGGER admin_logs_no_update BEFORE UPDATE ON admin_logs BEGIN SELECT RAISE(ABORT, 'logs are append-only'); END;
CREATE TRIGGER admin_logs_no_delete BEFORE DELETE ON admin_logs BEGIN SELECT RAISE(ABORT, 'logs are append-only'); END;
CREATE TRIGGER inventory_no_delete BEFORE DELETE ON inventory BEGIN SELECT RAISE(ABORT, 'inventory is permanent'); END;
