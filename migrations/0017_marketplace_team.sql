-- Marketplace joins the teams /staff can set. SQLite can't change a CHECK, so the table is copied into a new one.
CREATE TABLE staff_teams_new (
  subject_type TEXT NOT NULL CHECK (subject_type IN ('role','user')),
  subject_id TEXT NOT NULL,
  team TEXT NOT NULL CHECK (team IN ('event','support','marketplace')),
  added_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (subject_type, subject_id, team)
);
INSERT INTO staff_teams_new (subject_type, subject_id, team, added_by, created_at) SELECT subject_type, subject_id, team, added_by, created_at FROM staff_teams;
DROP TABLE staff_teams;
ALTER TABLE staff_teams_new RENAME TO staff_teams;
