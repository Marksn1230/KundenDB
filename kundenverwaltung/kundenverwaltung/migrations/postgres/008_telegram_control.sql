CREATE TABLE telegram_control (
  id INTEGER PRIMARY KEY CHECK(id=1),
  version BIGINT NOT NULL,
  owner TEXT NOT NULL REFERENCES principals(subject) ON DELETE CASCADE,
  binding TEXT NOT NULL,
  origin TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','active')),
  permissions TEXT NOT NULL,
  started BIGINT NOT NULL,
  write_until BIGINT NOT NULL DEFAULT 0,
  next_update BIGINT NOT NULL DEFAULT 0,
  last_update BIGINT NOT NULL DEFAULT 0,
  last_poll BIGINT NOT NULL DEFAULT 0,
  problem TEXT NOT NULL DEFAULT ''
);
CREATE TABLE telegram_actions (
  token TEXT PRIMARY KEY,
  expires BIGINT NOT NULL,
  dialog INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL
);
CREATE INDEX telegram_actions_expiry ON telegram_actions(expires);
