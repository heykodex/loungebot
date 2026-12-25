-- A giveaway can ask people to join another server first. All three are set, or none.
ALTER TABLE giveaways ADD COLUMN server_id TEXT;
ALTER TABLE giveaways ADD COLUMN server_name TEXT;
ALTER TABLE giveaways ADD COLUMN server_invite TEXT;
