import { getDB } from "@db/client";
import { InferZodType } from "@lib/infer_zod_schema";
import { EmailStatusSchema, NewEmailRecordSchema } from "@schema/email";
import { TriageResultSchema } from "@schema/triage";
import crypto from "node:crypto";

export function makeShortId(emailId: string): string {
  return crypto.createHash("sha256").update(emailId).digest("hex").slice(0, 12);
}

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
  shortId?: string;
  threadId: string | null;
  sender: string;
  subject: string;
  receivedAt: string;
  status: InferZodType<typeof EmailStatusSchema>;
  triage: InferZodType<typeof TriageResultSchema>;
  provider: string;
  cleanBody?: string;
}): void {
  const shortId = input.shortId ?? makeShortId(input.emailId);

  getDB()
    .prepare(
      `
      INSERT INTO processed_emails (
        email_id, short_id, thread_id, sender, subject, status, received_at,
        priority, category, needs_reply, summary, llm_provider, clean_body
      ) VALUES (
        @emailId, @shortId, @threadId, @sender, @subject, @status, @receivedAt,
        @priority, @category, @needsReply, @summary, @provider, @cleanBody
      )
      ON CONFLICT(email_id) DO UPDATE SET
        short_id = excluded.short_id,
        thread_id = excluded.thread_id,
        status = excluded.status,
        priority = excluded.priority,
        category = excluded.category,
        needs_reply = excluded.needs_reply,
        summary = excluded.summary,
        llm_provider = excluded.llm_provider,
        clean_body = COALESCE(excluded.clean_body, processed_emails.clean_body)
    `,
    )
    .run({
      emailId: input.emailId,
      shortId,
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
      cleanBody: input.cleanBody ?? null,
    });
}

export function deleteProcessedEmail(emailId: string): void {
  getDB()
    .prepare<[string]>("DELETE FROM processed_emails WHERE email_id = ?")
    .run(emailId);
}

export function getEmailByShortId(shortId: string):
  | {
      email_id: string;
      short_id: string | null;
      thread_id: string | null;
      sender: string;
      subject: string;
      status: string;
      summary: string | null;
      clean_body: string | null;
      draft_text: string | null;
    }
  | undefined {
  return getDB()
    .prepare<
      [string],
      {
        email_id: string;
        short_id: string | null;
        thread_id: string | null;
        sender: string;
        subject: string;
        status: string;
        summary: string | null;
        clean_body: string | null;
        draft_text: string | null;
      }
    >(
      `
      SELECT email_id, short_id, thread_id, sender, subject, status,
             summary, clean_body, draft_text
      FROM processed_emails
      WHERE short_id = ?
      LIMIT 1
    `,
    )
    .get(shortId);
}

export function markEmailDrafted(
  shortId: string,
  draftText: string,
  draftProvider: string,
): void {
  getDB()
    .prepare<[string, string, string]>(
      `
      UPDATE processed_emails
      SET status = 'drafted',
          draft_text = ?,
          draft_provider = ?
      WHERE short_id = ?
    `,
    )
    .run(draftText, draftProvider, shortId);
}
