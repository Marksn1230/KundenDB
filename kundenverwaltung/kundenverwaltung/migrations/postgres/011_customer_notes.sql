-- Leave earlier unstructured comments intact. They have no reliable author or date.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS notes_json TEXT NOT NULL DEFAULT '[]';
