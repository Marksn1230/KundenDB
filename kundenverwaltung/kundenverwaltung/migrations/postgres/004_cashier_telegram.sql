CREATE TABLE cashier_telegram_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL DEFAULT 1,
 enabled INTEGER NOT NULL DEFAULT 0, token_ciphertext TEXT NOT NULL DEFAULT '',
 daily_time TEXT NOT NULL DEFAULT '08:00'
);
INSERT INTO cashier_telegram_settings(id) VALUES(1);
CREATE TABLE cashier_telegram_recipients (
 subject TEXT PRIMARY KEY REFERENCES principals(subject) ON DELETE CASCADE,
 chat_id TEXT NOT NULL UNIQUE
);
ALTER TABLE deliveries ADD COLUMN recipient_subject TEXT;
ALTER TABLE deliveries ADD COLUMN notification_kind TEXT;
CREATE INDEX cashier_telegram_pending ON deliveries(channel,status);
