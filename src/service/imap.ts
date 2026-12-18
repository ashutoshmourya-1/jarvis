import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { env } from "@config/env";
import { isEmailProcessed } from "@db/email_repo";
import { FetchedEmailSchema } from "@schema/email";
import { logger } from "@lib/logger";
import { InferZodType } from "@lib/infer_zod_schema";
import MailComposer from "nodemailer/lib/mail-composer";

function createImapClient(): ImapFlow {
  return new ImapFlow({
    host: env.IMAP_HOST,
    port: env.IMAP_PORT,
    secure: true,
    auth: {
      user: env.IMAP_USER,
      pass: env.IMAP_PASS,
    },
    logger: false,
  });
}

export async function fetchNewUnreadEmails(): Promise<
  InferZodType<typeof FetchedEmailSchema>[]
> {
  const client = createImapClient();

  const results: InferZodType<typeof FetchedEmailSchema>[] = [];

  await client.connect();

  try {
    const lock = await client.getMailboxLock("INBOX");

    try {
      const uid_validity =
        typeof client.mailbox === "object" && client.mailbox
          ? String(client.mailbox.uidValidity)
          : "0";

      const unread_uids = await client.search({ seen: false }, { uid: true });
      if (!unread_uids || unread_uids.length === 0) {
        return [];
      }

      const recent_uids = unread_uids.slice(-env.MAX_EMAILS_PER_RUN);
      logger.debug(
        `Found ${unread_uids.length} unread; checking latest ${recent_uids.length}`,
      );

      const uids_to_download: number[] = [];

      for await (const msg of client.fetch(
        recent_uids,
        { uid: true, envelope: true },
        { uid: true },
      )) {
        const messageId =
          msg.envelope?.messageId?.trim() ||
          `${env.IMAP_HOST}:${uid_validity}:${msg.uid}`;

        if (!isEmailProcessed(messageId)) {
          uids_to_download.push(msg.uid);
        }
      }

      if (uids_to_download.length === 0) {
        return [];
      }

      logger.debug(
        `Downloading full body for ${uids_to_download.length} unseen email(s)`,
      );

      const raw_messages: Array<{
        uid: number;
        source: Buffer;
        fallback_id: string;
      }> = [];

      for await (const msg of client.fetch(
        uids_to_download,
        { uid: true, envelope: true, source: true },
        { uid: true },
      )) {
        if (!msg.source) continue;

        const fallback_id =
          msg.envelope?.messageId?.trim() ||
          `${env.IMAP_HOST}:${uid_validity}:${msg.uid}`;

        raw_messages.push({
          uid: msg.uid,
          source: msg.source,
          fallback_id,
        });
      }

      for (const item of raw_messages) {
        const parsed = await simpleParser(item.source);
        const email_id = parsed.messageId?.trim() || item.fallback_id;

        const first_ref = Array.isArray(parsed.references)
          ? parsed.references[0]
          : parsed.references;
        const threadId = first_ref || parsed.inReplyTo || email_id;

        const validated = FetchedEmailSchema.parse({
          uid: item.uid,
          email_id: email_id,
          thread_id: threadId,
          sender: parsed.from?.text || "Unknown Sender",
          subject: parsed.subject || "(No Subject)",
          received_at: (parsed.date ?? new Date()).toISOString(),
          text_body: parsed.text || "",
          html_body: typeof parsed.html === "string" ? parsed.html : null,
          attachment_count: parsed.attachments.length,
        });

        results.push(validated);
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  return results;
}

export async function saveEmailToImapDrafts(input: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  threadId?: string | null;
}): Promise<string> {
  const client = createImapClient();
  await client.connect();

  try {
    const mailboxes = await client.list();
    const draftsBox =
      mailboxes.find((b) => b.specialUse === "\\Drafts")?.path ??
      mailboxes.find((b) => /drafts$/i.test(b.path))?.path ??
      "[Gmail]/Drafts";

    const replySubject = /^re:/i.test(input.subject)
      ? input.subject
      : `Re: ${input.subject}`;

    const validMsgId = (id?: string | null) =>
      id && id.startsWith("<") && id.endsWith(">") ? id : undefined;

    const inReplyTo = validMsgId(input.inReplyTo);
    const rootRef = validMsgId(input.threadId);
    const references = Array.from(
      new Set([rootRef, inReplyTo].filter((v): v is string => Boolean(v))),
    );

    const mail = new MailComposer({
      from: env.IMAP_USER,
      to: input.to,
      subject: replySubject,
      text: input.body,
      inReplyTo,
      references: references.length > 0 ? references : undefined,
    });

    const rawBuffer = await mail.compile().build();
    await client.append(draftsBox, rawBuffer, ["\\Draft", "\\Seen"]);

    return draftsBox;
  } finally {
    await client.logout().catch(() => {});
  }
}
