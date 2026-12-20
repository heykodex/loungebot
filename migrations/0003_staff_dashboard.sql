-- Staff dashboard. Nothing here is ever deleted: records change status, and the history tables
-- (audit log, payment history) refuse updates and deletes at the database level.

-- Staff directory, welcome-screen timing. Used for pickers and the welcome screen only, never for access.
CREATE TABLE staff_activity (
  user_id TEXT PRIMARY KEY,                 -- Discord user ID
  name TEXT NOT NULL,
  avatar TEXT,
  departments TEXT NOT NULL DEFAULT '[]',   -- JSON list, refreshed on each visit; access is always re-checked live
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  last_welcome_at INTEGER
);

-- Tasks -----------------------------------------------------------------------------------------------
CREATE TABLE staff_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,     -- shown as "Task #id"
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL CHECK (department IN ('moderator','event')),
  status TEXT NOT NULL DEFAULT 'incomplete' CHECK (status IN ('incomplete','complete','archived')),
  due_at INTEGER,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','qotd')),
  source_ref TEXT,
  created_by TEXT NOT NULL,                 -- Discord ID, or 'system'
  created_by_name TEXT NOT NULL,
  created_by_senior INTEGER NOT NULL DEFAULT 1,  -- assigned by senior staff: ordinary staff can't edit it
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE task_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES staff_tasks(id),
  assignee_id TEXT NOT NULL,
  assignee_name TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  assigned_by_name TEXT NOT NULL,
  assigned_at INTEGER NOT NULL
);
CREATE TABLE task_completions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL UNIQUE REFERENCES staff_tasks(id),
  completed_by TEXT NOT NULL,
  completed_by_name TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_task_assignee ON task_assignments (assignee_id, task_id);
CREATE INDEX idx_task_by ON task_assignments (assigned_by);
CREATE INDEX idx_tasks_status_due ON staff_tasks (status, due_at);
CREATE UNIQUE INDEX idx_tasks_source ON staff_tasks (source, source_ref) WHERE source_ref IS NOT NULL;

-- Events ----------------------------------------------------------------------------------------------
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  organizer_id TEXT NOT NULL,
  organizer_name TEXT NOT NULL,
  proposed_date TEXT NOT NULL,              -- YYYY-MM-DD, what the proposer asked for
  opens_at TEXT,                            -- YYYY-MM-DD, set at execution
  concludes_at TEXT,
  thread_url TEXT NOT NULL,                 -- the Event Ideas thread
  context TEXT NOT NULL DEFAULT '',
  execution_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied','under_execution','concluded')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE event_submissions (            -- every review of a proposal
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id),
  submitted_by TEXT NOT NULL,
  submitted_by_name TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  decision TEXT CHECK (decision IN ('approved','denied')),
  reviewed_by TEXT,
  reviewed_by_name TEXT,
  reviewed_at INTEGER,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE TABLE event_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id),
  staff_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  responsibility TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  assigned_by_name TEXT NOT NULL,
  assigned_at INTEGER NOT NULL
);
CREATE TABLE event_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL UNIQUE REFERENCES events(id),
  concluded_by TEXT NOT NULL,
  concluded_by_name TEXT NOT NULL,
  concluded_at INTEGER NOT NULL,
  summary TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_events_status ON events (status, proposed_date);
CREATE INDEX idx_event_assignments ON event_assignments (event_id);
CREATE INDEX idx_event_assign_staff ON event_assignments (staff_id);

-- QOTDs -----------------------------------------------------------------------------------------------
CREATE TABLE qotds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT '',
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  -- 'submitted' is the same thing as "awaiting approval"
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','denied','scheduled','completed')),
  scheduled_for TEXT,                       -- YYYY-MM-DD
  scheduled_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_qotd_one_per_day ON qotds (scheduled_for) WHERE status IN ('scheduled','completed') AND scheduled_for IS NOT NULL;
CREATE TABLE qotd_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  qotd_id INTEGER NOT NULL REFERENCES qotds(id),
  action TEXT NOT NULL CHECK (action IN ('submitted','approved','denied')),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX idx_qotds_status ON qotds (status);

-- Blog ------------------------------------------------------------------------------------------------
CREATE TABLE blog_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE,                         -- set when published
  title TEXT NOT NULL,
  cover_url TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','denied','published','archived')),
  submitted_at INTEGER,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE blog_approvals (               -- the whole draft/review history
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES blog_posts(id),
  action TEXT NOT NULL CHECK (action IN ('submitted','approved','denied','unpublished')),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,                      -- what the post looked like at that moment
  content TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_blog_status ON blog_posts (status, published_at);

-- Winner log ------------------------------------------------------------------------------------------
CREATE TABLE event_winners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id),
  winner_id TEXT NOT NULL,                  -- Discord user ID
  winner_name TEXT NOT NULL,                -- name at the time it was logged
  prize_type TEXT NOT NULL CHECK (prize_type IN ('Robux','Cash','Gifts')),
  prize_amount TEXT NOT NULL,
  payment_info TEXT NOT NULL,               -- only Administrators can read this
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','paid')),
  logged_by TEXT NOT NULL,
  logged_by_name TEXT NOT NULL,
  logged_at INTEGER NOT NULL,
  paid_by TEXT,
  paid_by_name TEXT,
  paid_at INTEGER
);
CREATE INDEX idx_winners_event ON event_winners (event_id);
CREATE INDEX idx_winners_status ON event_winners (payment_status, logged_at);
CREATE TRIGGER winners_max_five BEFORE INSERT ON event_winners
WHEN (SELECT COUNT(*) FROM event_winners WHERE event_id = NEW.event_id) >= 5
BEGIN SELECT RAISE(ABORT, 'An event can have at most 5 winners.'); END;
CREATE TRIGGER winners_no_delete BEFORE DELETE ON event_winners BEGIN SELECT RAISE(ABORT, 'Winners are never deleted.'); END;
CREATE TRIGGER winners_paid_once BEFORE UPDATE OF payment_status ON event_winners
WHEN OLD.payment_status = 'paid' BEGIN SELECT RAISE(ABORT, 'This payment is already marked as paid.'); END;
CREATE TABLE winner_payments (              -- immutable history
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  winner_row INTEGER NOT NULL REFERENCES event_winners(id),
  action TEXT NOT NULL CHECK (action IN ('logged','marked_paid')),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TRIGGER winner_payments_no_update BEFORE UPDATE ON winner_payments BEGIN SELECT RAISE(ABORT, 'Payment history cannot be changed.'); END;
CREATE TRIGGER winner_payments_no_delete BEFORE DELETE ON winner_payments BEGIN SELECT RAISE(ABORT, 'Payment history cannot be deleted.'); END;

-- Audit log and notifications --------------------------------------------------------------------------
CREATE TABLE staff_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  previous TEXT,                            -- JSON
  new TEXT,                                 -- JSON
  at INTEGER NOT NULL
);
CREATE INDEX idx_audit_target ON staff_audit_logs (target_type, target_id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON staff_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit log cannot be changed.'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON staff_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit log cannot be deleted.'); END;

CREATE TABLE staff_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,                    -- recipient's Discord ID
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT NOT NULL UNIQUE,          -- the same event never notifies the same person twice
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  delivered_discord_at INTEGER              -- reserved for LoungeBot DM delivery
);
CREATE INDEX idx_notifications_user ON staff_notifications (user_id, read_at, created_at);
