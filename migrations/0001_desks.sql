-- A desk is one visitor's private copy of the shop. The shop's own data ships with the code; only what changed is stored (see 0002).
CREATE TABLE desks (
  id TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL UNIQUE,      -- fingerprint of the browser's cookie; the cookie itself is never stored
  created_at INTEGER NOT NULL,
  last_used INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  opened_by TEXT NOT NULL DEFAULT ''       -- the visitor's fingerprint for that day, so what an app writes here counts towards that visitor's share
);

-- An app or key a visitor connected. Every call reads this row, so Disconnect works on the next call.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  desk TEXT NOT NULL,
  way TEXT NOT NULL CHECK (way IN ('sign_in', 'key')),
  name TEXT NOT NULL,                     -- what the app calls itself
  key_hash TEXT UNIQUE,                   -- backup key only, as a fingerprint
  created_at INTEGER NOT NULL,
  last_used INTEGER,
  last_did TEXT,
  removed_at INTEGER
);
CREATE INDEX connections_desk ON connections (desk);

-- A ticket a visitor wrote.
CREATE TABLE own_tickets (desk TEXT NOT NULL, id TEXT NOT NULL, customer TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (desk, id));

-- Counters for the daily limits. `who` is 'all', a visitor's daily fingerprint, or a desk.
CREATE TABLE counters (period TEXT NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, PRIMARY KEY (period, who, what));
