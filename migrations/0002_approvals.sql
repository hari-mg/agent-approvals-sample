-- The approval design: a person approves one exact change, and the database refuses every other write.
-- test/shared/approvals.test.ts tries to get round each rule.
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  desk TEXT NOT NULL,
  about TEXT NOT NULL,                    -- the ticket, or the record a person edits by hand
  scope TEXT NOT NULL,                    -- the one customer whose records this task may touch
  started_by TEXT NOT NULL CHECK (started_by IN ('page', 'app', 'person')),
  starter TEXT NOT NULL DEFAULT '',       -- the connection id, for an app
  source TEXT NOT NULL CHECK (source IN ('recorded', 'live', 'app', 'hand')),
  state TEXT NOT NULL DEFAULT 'working' CHECK (state IN ('working', 'paused', 'waiting', 'finished', 'stopped', 'left')),
  stop_reason TEXT NOT NULL DEFAULT '',
  round INTEGER NOT NULL DEFAULT 1,
  round_calls INTEGER NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  neurons REAL NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  model TEXT NOT NULL DEFAULT '',
  progress TEXT NOT NULL DEFAULT '{}',    -- where a recording is, or the conversation with the model
  created_at INTEGER NOT NULL,
  last_step INTEGER NOT NULL,
  busy_until INTEGER NOT NULL DEFAULT 0,  -- one step at a time, even with two tabs open
  ended_at INTEGER
);
CREATE INDEX tasks_desk ON tasks (desk);

CREATE TABLE changes (
  id TEXT PRIMARY KEY,
  desk TEXT NOT NULL,
  task TEXT NOT NULL,
  round INTEGER NOT NULL,
  tool TEXT NOT NULL,
  args TEXT NOT NULL,                     -- what was asked, so the rules can run again at approval
  shown TEXT NOT NULL,                    -- what the person sees: heading, reason, evidence, warnings
  approver TEXT NOT NULL CHECK (approver IN ('staff', 'customer')),
  approver_id TEXT,
  is_reply INTEGER NOT NULL DEFAULT 0,
  sealed INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'approved', 'done', 'sent_back', 'rejected', 'out_of_date', 'expired')),
  replaces TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  decided_by TEXT,
  decided_at INTEGER
);
CREATE INDEX changes_task ON changes (task);
CREATE INDEX changes_desk ON changes (desk);
CREATE TABLE change_writes (change_id TEXT NOT NULL, kind TEXT NOT NULL, rec TEXT NOT NULL, field TEXT NOT NULL, before TEXT, after TEXT NOT NULL, PRIMARY KEY (change_id, kind, rec, field));
CREATE TABLE change_checks (change_id TEXT NOT NULL, kind TEXT NOT NULL, rec TEXT NOT NULL, field TEXT NOT NULL, shipped TEXT, expected TEXT, PRIMARY KEY (change_id, kind, rec, field));

-- The business records: only fields that changed, each carrying the change that wrote it.
CREATE TABLE records (desk TEXT NOT NULL, kind TEXT NOT NULL, rec TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, change_id TEXT NOT NULL, PRIMARY KEY (desk, kind, rec, field));

-- A change starts waiting and unsealed, and an id is used once.
CREATE TRIGGER change_starts_waiting BEFORE INSERT ON changes
WHEN new.state <> 'waiting' OR new.sealed <> 0 OR new.decided_by IS NOT NULL OR EXISTS (SELECT 1 FROM changes WHERE id = new.id)
BEGIN SELECT RAISE(ABORT, 'a change starts waiting'); END;

-- After it is sealed only the decision moves, and only as src/shared/next-step.ts and approvals.ts say.
CREATE TRIGGER change_is_fixed BEFORE UPDATE ON changes
WHEN new.id <> old.id OR new.desk <> old.desk OR new.task <> old.task OR new.round <> old.round OR new.tool <> old.tool OR new.args <> old.args OR new.shown <> old.shown
  OR new.approver <> old.approver OR new.approver_id IS NOT old.approver_id OR new.is_reply <> old.is_reply OR new.replaces IS NOT old.replaces
  OR new.created_at <> old.created_at OR new.expires_at <> old.expires_at
  OR NOT (
    (old.sealed = 0 AND new.sealed = 1 AND new.state = old.state)
    OR (old.sealed = 1 AND new.sealed = 1 AND (
      (old.state = 'waiting' AND new.state IN ('approved', 'sent_back', 'rejected', 'expired', 'out_of_date'))
      OR (old.state = 'approved' AND new.state = 'done')))
  )
BEGIN SELECT RAISE(ABORT, 'a change is fixed once made'); END;

CREATE TRIGGER write_sealed BEFORE INSERT ON change_writes WHEN (SELECT sealed FROM changes WHERE id = new.change_id) IS NOT 0
BEGIN SELECT RAISE(ABORT, 'the change is sealed'); END;
CREATE TRIGGER check_sealed BEFORE INSERT ON change_checks WHEN (SELECT sealed FROM changes WHERE id = new.change_id) IS NOT 0
BEGIN SELECT RAISE(ABORT, 'the change is sealed'); END;
CREATE TRIGGER write_fixed BEFORE UPDATE ON change_writes BEGIN SELECT RAISE(ABORT, 'the change is sealed'); END;
CREATE TRIGGER check_fixed BEFORE UPDATE ON change_checks BEGIN SELECT RAISE(ABORT, 'the change is sealed'); END;

-- The reply never goes out ahead of the facts: when another change is lost, or a new one is prepared, a waiting reply is out of date.
CREATE TRIGGER reply_after_loss AFTER UPDATE ON changes WHEN new.is_reply = 0 AND new.state IN ('sent_back', 'rejected', 'expired', 'out_of_date') AND old.state = 'waiting'
BEGIN UPDATE changes SET state = 'out_of_date', decided_at = new.decided_at WHERE task = new.task AND desk = new.desk AND is_reply = 1 AND state = 'waiting' AND sealed = 1; END;
CREATE TRIGGER reply_after_new AFTER INSERT ON changes WHEN new.is_reply = 0
BEGIN UPDATE changes SET state = 'out_of_date', decided_at = new.created_at WHERE task = new.task AND desk = new.desk AND is_reply = 1 AND state = 'waiting' AND sealed = 1; END;

-- The last guard: no record is written without an approved change that says exactly this.
CREATE TRIGGER record_needs_approval_insert BEFORE INSERT ON records
WHEN NOT EXISTS (SELECT 1 FROM changes c JOIN change_writes w ON w.change_id = c.id WHERE c.id = new.change_id AND c.state = 'approved' AND c.desk = new.desk AND w.kind = new.kind AND w.rec = new.rec AND w.field = new.field AND w.after = new.value)
BEGIN SELECT RAISE(ABORT, 'no matching approval'); END;
CREATE TRIGGER record_needs_approval_update BEFORE UPDATE ON records
WHEN NOT EXISTS (SELECT 1 FROM changes c JOIN change_writes w ON w.change_id = c.id WHERE c.id = new.change_id AND c.state = 'approved' AND c.desk = new.desk AND w.kind = new.kind AND w.rec = new.rec AND w.field = new.field AND w.after = new.value)
BEGIN SELECT RAISE(ABORT, 'no matching approval'); END;

-- Nothing is deleted while the desk is live. A desk that no longer exists counts as closed.
CREATE TRIGGER record_kept BEFORE DELETE ON records WHEN (SELECT expires_at FROM desks WHERE id = old.desk) > unixepoch()
BEGIN SELECT RAISE(ABORT, 'the desk is live'); END;
CREATE TRIGGER change_kept BEFORE DELETE ON changes WHEN (SELECT expires_at FROM desks WHERE id = old.desk) > unixepoch()
BEGIN SELECT RAISE(ABORT, 'the desk is live'); END;
CREATE TRIGGER write_kept BEFORE DELETE ON change_writes WHEN (SELECT expires_at FROM desks WHERE id = (SELECT desk FROM changes WHERE id = old.change_id)) > unixepoch()
BEGIN SELECT RAISE(ABORT, 'the desk is live'); END;
CREATE TRIGGER check_kept BEFORE DELETE ON change_checks WHEN (SELECT expires_at FROM desks WHERE id = (SELECT desk FROM changes WHERE id = old.change_id)) > unixepoch()
BEGIN SELECT RAISE(ABORT, 'the desk is live'); END;
