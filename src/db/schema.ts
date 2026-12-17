import { getDB } from "@db/client";

export function runMigrations(): void {
  const db = getDB();

  db.exec(`
    CREATE TABLE IF NOT EXISTS processed_emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email_id TEXT UNIQUE NOT NULL,
      thread_id TEXT,
      sender TEXT NOT NULL,
      subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'fetched',
      slack_ts TEXT,
      received_at TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_processed_email_id
      ON processed_emails(email_id);

    CREATE INDEX IF NOT EXISTS idx_processed_status
      ON processed_emails(status);
  `);
}
