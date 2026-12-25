-- The log: added to, never changed. Append-only for the app; an owner with database access could remove these rules.
CREATE TABLE log (
  seq INTEGER PRIMARY KEY,
  desk TEXT NOT NULL,
  time_utc INTEGER NOT NULL,
  task TEXT NOT NULL DEFAULT '',
  who TEXT NOT NULL CHECK (who IN ('agent', 'app', 'customer', 'staff', 'system')),
  who_detail TEXT NOT NULL DEFAULT '',
  what TEXT NOT NULL,
  sentence TEXT NOT NULL,
  record TEXT NOT NULL DEFAULT '',
  change_id TEXT,
  detail TEXT NOT NULL DEFAULT '{}',
  neurons REAL NOT NULL DEFAULT 0
);
CREATE INDEX log_desk ON log (desk, seq);
CREATE UNIQUE INDEX one_done_per_change ON log (change_id) WHERE what = 'change_done';
CREATE UNIQUE INDEX one_decision_per_change ON log (change_id) WHERE what IN ('change_done', 'change_rejected', 'change_sent_back', 'change_expired');

CREATE TRIGGER log_no_replace BEFORE INSERT ON log WHEN EXISTS (SELECT 1 FROM log WHERE seq = new.seq) BEGIN SELECT RAISE(ABORT, 'the log is append-only'); END;
CREATE TRIGGER log_no_edit BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT, 'the log is append-only'); END;
CREATE TRIGGER log_no_delete BEFORE DELETE ON log WHEN (SELECT expires_at FROM desks WHERE id = old.desk) > unixepoch() BEGIN SELECT RAISE(ABORT, 'the log is append-only'); END;
CREATE TRIGGER log_done_is_done BEFORE INSERT ON log WHEN new.what = 'change_done' AND (SELECT state FROM changes WHERE id = new.change_id) IS NOT 'done' BEGIN SELECT RAISE(ABORT, 'that change is not done'); END;
