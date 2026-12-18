import { closeDB } from "@db/client";
import { runMigrations } from "./db/schema";
import { countProcessedEmails, saveFetchedEmail } from "@db/email_repo";
import { fetchNewUnreadEmails } from "@service/imap";
import { logger } from "@lib/logger";
import { clean_email } from "@lib/email_cleaner";
import { evaluate_bypass_rules } from "@lib/bypass_rules";

async function main(): Promise<void> {
  logger.info("Starting Jarvis Email Agent...");
  runMigrations();

  const newEmails = await fetchNewUnreadEmails();

  if (newEmails.length === 0) {
    logger.info(
      `0 new emails to process. (Total tracked in DB: ${countProcessedEmails()})`,
    );
    return;
  }

  logger.info(`Fetched ${newEmails.length} new email(s):`);

  for (const raw_email of newEmails) {
    const email = clean_email(raw_email);

    console.log("--------------------------------------------------");
    console.log(`From:        ${email.sender}`);
    console.log(`Subject:     ${email.subject}`);
    console.log(`Attachments: ${email.attachment_count}`);
    console.log(
      `Size:        ${email.original_char_count} -> ${email.cleaned_char_count} chars (${email.saved_percent}% saved${email.was_truncated ? ", truncated" : ""})`,
    );
    if (email.unsubscribe_url) {
      console.log(`Unsubscribe: ${email.unsubscribe_url}`);
    }
    console.log(
      `Clean Body:\n${email.clean_body.slice(0, 300)}${email.clean_body.length > 300 ? "..." : ""}`,
    );

    saveFetchedEmail({
      email_id: email.email_id,
      thread_id: email.thread_id,
      sender: email.sender,
      subject: email.subject,
      received_at: email.received_at,
      status: "fetched",
    });
    const cleaned_email = clean_email(raw_email);
    const bypass_decision = evaluate_bypass_rules(cleaned_email);

    console.log(
      `Bypass Rule: ${bypass_decision.rule_type}` +
        (bypass_decision.matched_value
          ? ` ("${bypass_decision.matched_value}")`
          : "") +
        ` | Priority: ${bypass_decision.forced_priority ?? "ai_decide"}` +
        ` | Skip AI Triage: ${bypass_decision.skip_ai_triage}`,
    );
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
