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
  emailId: z.string().min(1),
  threadId: z.string().nullable(),
  sender: z.string().min(1),
  subject: z.string(),
  receivedAt: z.string().min(1),
  textBody: z.string(),
  htmlBody: z.string().nullable(),
  attachmentCount: z.number().int().min(0),
});

export const NewEmailRecordSchema = z.object({
  emailId: z.string().min(1),
  threadId: z.string().nullable(),
  sender: z.string().min(1),
  subject: z.string(),
  receivedAt: z.string().min(1),
  status: EmailStatusSchema.default("fetched"),
});
