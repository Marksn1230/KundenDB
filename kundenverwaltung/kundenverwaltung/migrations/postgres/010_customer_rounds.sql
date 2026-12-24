CREATE TABLE IF NOT EXISTS customer_rounds (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES principals(subject) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS round_maps (
  id INTEGER PRIMARY KEY CHECK(id=1),
  request_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_rounds_owner ON customer_rounds(owner, updated_at);
