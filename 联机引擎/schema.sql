CREATE TABLE IF NOT EXISTS sgs_club (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  rev INTEGER NOT NULL,
  selected TEXT NOT NULL,
  catalog TEXT NOT NULL,
  tx TEXT NOT NULL DEFAULT '',
  editor_minute INTEGER NOT NULL DEFAULT 0,
  editor_count INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sgs_terms (
  id TEXT NOT NULL PRIMARY KEY,
  payload TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sgs_receipts (
  req TEXT NOT NULL PRIMARY KEY,
  proof TEXT NOT NULL,
  tid TEXT NOT NULL,
  rev INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sgs_invites (
  scope TEXT NOT NULL PRIMARY KEY CHECK (scope IN ('editor','viewer')),
  digest TEXT,
  updated TEXT NOT NULL
);
