-- Staff documents in the staff portal: guides a Department Head writes for their team, and ones for all staff.
CREATE TABLE staff_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audience TEXT NOT NULL,                   -- who can read it: 'all', or a team such as 'moderator'
  title TEXT NOT NULL,
  body TEXT NOT NULL,                       -- Markdown
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  version INTEGER NOT NULL DEFAULT 1,       -- goes up with every save, so two people can't overwrite each other
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  updated_by_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_documents_audience ON staff_documents (audience, title);
