import { closeDB } from "@db/client";
import { runMigrations } from "./db/schema";
import { countProcessedEmails, saveTriagedEmail } from "@db/email_repo";
import { fetchNewUnreadEmails } from "@service/imap";
import { cleanEmail, checkVip, runGuardrail } from "@service/preprocess";
import { triageEmail } from "@service/triage";
import { applyLabels, deriveLabels, LabelJob } from "@service/labeler";
import { sendUrgentAlert } from "@service/notifier";
import { logger } from "@lib/logger";
import { TriageResultSchema } from "@schema/triage";
import { InferZodType } from "@lib/infer_zod_schema";

const VIP_RESULT = TriageResultSchema.parse({
  is_noise: false,
  priority: "urgent",
  category: "other",
  needs_reply: true,
  summary: "VIP / critical-keyword rule matched (AI skipped).",
});

async function main(): Promise<void> {
  logger.info("Starting Email Agent (Milestone 2: Triage)...");
  runMigrations();

  const emails = await fetchNewUnreadEmails();
  if (emails.length === 0) {
    logger.info(`0 new emails. (Tracked: ${countProcessedEmails()})`);
    return;
  }

  const labelJobs: LabelJob[] = [];
  const toSave: Array<() => void> = [];

  for (const email of emails) {
    try {
      const vip = checkVip(email);
      const clean = cleanEmail(email);
      const guard = runGuardrail(email, clean);

      let triage: InferZodType<typeof TriageResultSchema>;
      let provider: string;

      if (vip.isVip) {
        triage = VIP_RESULT;
        provider = "vip-rule";
      } else {
        const out = await triageEmail({
          sender: email.sender,
          subject: email.subject,
          wrappedBody: guard.wrapped,
          suspicious: guard.suspicious,
        });
        if (!out) {
          logger.warn(
            `Triage unavailable for ${email.emailId}; will retry next run`,
          );
          continue;
        }
        triage = out.result;
        provider = out.provider;
      }

      // VIP ko kabhi noise mat banne do
      const isNoise = triage.is_noise && !vip.isVip && !guard.suspicious;

      labelJobs.push({
        uid: email.uid,
        labels: deriveLabels(triage, {
          suspicious: guard.suspicious,
          isVip: vip.isVip,
        }),
        archive: isNoise,
      });

      const shouldAlert = triage.priority === "urgent" || vip.isVip;
      let alerted = false;
      if (shouldAlert) {
        alerted = await sendUrgentAlert({
          sender: email.sender,
          subject: email.subject,
          triage,
          suspicious: guard.suspicious,
          suspiciousReasons: guard.reasons,
          vipReason: vip.reason,
        });
        if (!alerted) {
          // alert fail hua -> DB me save mat kar, next run me retry hoga
          logger.warn(`Alert failed for ${email.emailId}; will retry next run`);
          continue;
        }
      }

      toSave.push(() =>
        saveTriagedEmail({
          emailId: email.emailId,
          threadId: email.threadId,
          sender: email.sender,
          subject: email.subject,
          receivedAt: email.receivedAt,
          status: alerted ? "alerted" : isNoise ? "noise" : "triaged",
          triage,
          provider,
        }),
      );

      logger.info(
        `[${provider}] ${triage.priority.toUpperCase()} | noise=${isNoise} | ${email.subject}`,
      );
    } catch (err) {
      logger.error(
        `Failed on ${email.emailId}`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  await applyLabels(labelJobs);
  toSave.forEach((fn) => fn());

  logger.info(`Done. Total tracked in DB: ${countProcessedEmails()}`);
}

main()
  .catch((err) => {
    logger.error("Agent failed:", err);
    process.exitCode = 1;
  })
  .finally(() => closeDB());
