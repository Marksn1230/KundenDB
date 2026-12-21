CREATE TABLE google_contacts (
  subject TEXT PRIMARY KEY REFERENCES principals(subject) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '',
  pending TEXT NOT NULL DEFAULT '',
  preview_hash TEXT NOT NULL DEFAULT '',
  preview_until BIGINT NOT NULL DEFAULT 0,
  busy_until BIGINT NOT NULL DEFAULT 0
);
