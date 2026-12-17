import { getDB } from "@db/client";
import { InferZodType } from "@lib/infer_zod_schema";
import { NewEmailRecordSchema } from "@schema/email";

export function isEmailProcessed(emailId: string): boolean {
  const row = getDB()
    .prepare<
      [string],
      { found: number }
    >("SELECT 1 AS found FROM processed_emails WHERE email_id = ? LIMIT 1")
    .get(emailId);

  return Boolean(row);
}

export function saveFetchedEmail(
  input: InferZodType<typeof NewEmailRecordSchema>,
): void {
  const record = NewEmailRecordSchema.parse(input);

  getDB()
    .prepare(
      `
      INSERT OR IGNORE INTO processed_emails (
        email_id, thread_id, sender, subject, status, received_at
      ) VALUES (
        @email_id, @thread_id, @sender, @subject, @status, @received_at
      )
    `,
    )
    .run(record);
}

export function countProcessedEmails(): number {
  const row = getDB()
    .prepare<
      [],
      { total: number }
    >("SELECT COUNT(*) AS total FROM processed_emails")
    .get();

  return row?.total ?? 0;
}
