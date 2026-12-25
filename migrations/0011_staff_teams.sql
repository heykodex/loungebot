-- Staff who aren't moderators. Someone can be in a team and have a rank in staff_permissions too.
CREATE TABLE staff_teams (
  subject_type TEXT NOT NULL CHECK (subject_type IN ('role','user')),
  subject_id TEXT NOT NULL,
  team TEXT NOT NULL CHECK (team IN ('event','support')),
  added_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (subject_type, subject_id, team)
);
