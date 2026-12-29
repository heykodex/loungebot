-- Stronger verification: Roblox accounts found through Bloxlink, browsers and networks seen, and a decision staff can change.
-- One row per account that went through verification. "passed" can still carry signals, which staff see as worth a look.
CREATE TABLE verify_checks (
  discord_id TEXT PRIMARY KEY, username TEXT, status TEXT NOT NULL CHECK (status IN ('passed','held','cleared','denied')),
  signals TEXT NOT NULL DEFAULT '[]', cleared TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  decided_by TEXT, decided_by_name TEXT, decided_at INTEGER
);
CREATE INDEX verify_checks_status ON verify_checks (status, updated_at);
-- Networks and browsers are kept only as keyed hashes, and only for accounts that passed.
CREATE TABLE seen_networks (
  network_hash TEXT NOT NULL, discord_id TEXT NOT NULL, first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, PRIMARY KEY (network_hash, discord_id)
);
CREATE TABLE seen_browsers (
  browser_hash TEXT NOT NULL, discord_id TEXT NOT NULL, first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, PRIMARY KEY (browser_hash, discord_id)
);
-- Every Roblox account a member has been linked to. Only one is current; the old ones still show who used them.
CREATE TABLE roblox_links (
  discord_id TEXT NOT NULL, roblox_id TEXT NOT NULL, username TEXT, roblox_created_at INTEGER, current INTEGER NOT NULL DEFAULT 1,
  first_seen_at INTEGER NOT NULL, checked_at INTEGER NOT NULL, PRIMARY KEY (discord_id, roblox_id)
);
CREATE INDEX roblox_links_roblox ON roblox_links (roblox_id);
CREATE UNIQUE INDEX roblox_links_current ON roblox_links (discord_id) WHERE current=1;
-- Accounts the old check had already blocked, so staff can now review those too.
INSERT INTO verify_checks (discord_id, username, status, signals, created_at, updated_at)
  SELECT l.alt_discord_id, u.username, 'held', json_array(json_object('kind', 'network', 'other', l.main_discord_id)), l.detected_at, l.detected_at
  FROM alt_links l LEFT JOIN users u ON u.discord_id=l.alt_discord_id;
