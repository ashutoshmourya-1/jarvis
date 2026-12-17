import { closeDB } from "@db/client";
import { runMigrations } from "./db/schema";
import { countProcessedEmails, saveFetchedEmail } from "@db/email_repo";
import { fetchNewUnreadEmails } from "@service/imap";
import { logger } from "@lib/logger";

async function main(): Promise<void> {
  logger.info("Starting Email Agent (Step 1: Connector + Deduplication)...");
  runMigrations();

  const newEmails = await fetchNewUnreadEmails();

  if (newEmails.length === 0) {
    logger.info(
      `0 new emails to process. (Total tracked in DB: ${countProcessedEmails()})`,
    );
    return;
  }

  logger.info(`Fetched ${newEmails.length} new email(s):`);

  for (const email of newEmails) {
    console.log("--------------------------------------------------");
    console.log(`From:        ${email.sender}`);
    console.log(`Subject:     ${email.subject}`);
    console.log(`Email ID:    ${email.emailId}`);
    console.log(`Attachments: ${email.attachmentCount}`);
    console.log(
      `Preview:     ${email.textBody.replace(/\s+/g, " ").slice(0, 100)}...`,
    );

    saveFetchedEmail({
      emailId: email.emailId,
      threadId: email.threadId,
      sender: email.sender,
      subject: email.subject,
      receivedAt: email.receivedAt,
      status: "fetched",
    });
  }

  console.log("--------------------------------------------------");
  logger.info(
    `Saved ${newEmails.length} email(s). Total tracked in DB: ${countProcessedEmails()}`,
  );
}

main()
  .catch((err) => {
    logger.error("Agent failed:", err);
    process.exitCode = 1;
  })
  .finally(() => {
    closeDB();
  });
