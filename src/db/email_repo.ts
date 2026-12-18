import { getDB } from "@db/client";
import { InferZodType } from "@lib/infer_zod_schema";
import { EmailStatusSchema, NewEmailRecordSchema } from "@schema/email";
import { TriageResultSchema } from "@schema/triage";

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

export function saveTriagedEmail(input: {
  emailId: string;
  threadId: string | null;
  sender: string;
  subject: string;
  receivedAt: string;
  status: InferZodType<typeof EmailStatusSchema>;
  triage: InferZodType<typeof TriageResultSchema>;
  provider: string;
}): void {
  getDB()
    .prepare(
      `
      INSERT OR REPLACE INTO processed_emails (
        email_id, thread_id, sender, subject, status, received_at,
        priority, category, needs_reply, summary, llm_provider
      ) VALUES (
        @emailId, @threadId, @sender, @subject, @status, @receivedAt,
        @priority, @category, @needsReply, @summary, @provider
      )
    `,
    )
    .run({
      emailId: input.emailId,
      threadId: input.threadId,
      sender: input.sender,
      subject: input.subject,
      receivedAt: input.receivedAt,
      status: input.status,
      priority: input.triage.priority,
      category: input.triage.category,
      needsReply: input.triage.needs_reply ? 1 : 0,
      summary: input.triage.summary,
      provider: input.provider,
    });
}
