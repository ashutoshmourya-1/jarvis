import { z } from "zod";

export const EmailStatusSchema = z.enum([
  "fetched",
  "triaged",
  "noise",
  "alerted",
  "digest_queued",
  "drafted",
  "sent",
]);

export const FetchedEmailSchema = z.object({
  uid: z.number().int().positive(),
  email_id: z.string().min(1),
  thread_id: z.string().nullable(),
  sender: z.string().min(1),
  subject: z.string(),
  received_at: z.string().min(1),
  text_body: z.string(),
  html_body: z.string().nullable(),
  attachment_count: z.number().int().min(0),
});

export const NewEmailRecordSchema = z.object({
  email_id: z.string().min(1),
  thread_id: z.string().nullable(),
  sender: z.string().min(1),
  subject: z.string(),
  received_at: z.string().min(1),
  status: EmailStatusSchema.default("fetched"),
});

export const CleanedEmailSchema = FetchedEmailSchema.extend({
  clean_body: z.string(),
  unsubscribe_url: z.string().nullable(),
  original_char_count: z.number().int().min(0),
  cleaned_char_count: z.number().int().min(0),
  saved_percent: z.number().min(0).max(100),
  was_truncated: z.boolean(),
});
