import { closeDB } from "@db/client";
import { runMigrations } from "./db/schema";
import { countProcessedEmails, saveTriagedEmail } from "@db/email_repo";
import { fetchNewUnreadEmails } from "@service/imap";
import { triageEmail } from "@service/triage";
import { applyLabels, deriveLabels, LabelJob } from "@service/labeler";
import { sendUrgentAlert } from "@service/notifier";
import { logger } from "@lib/logger";
import { TriageResultSchema } from "@schema/triage";
import { BypassDecisionSchema } from "@schema/rules";
import { InferZodType } from "@lib/infer_zod_schema";
import { clean_email } from "@lib/email_cleaner";
import { evaluate_bypass_rules } from "@lib/bypass_rules";
import { evaluate_email_security } from "@lib/security_guard";

type Triage = InferZodType<typeof TriageResultSchema>;
type Bypass = InferZodType<typeof BypassDecisionSchema>;

const VIP_RULES = new Set<Bypass["rule_type"]>(["vip_sender", "vip_domain"]);

// Deterministic rule matched -> build the triage result ourselves (AI skipped).
function triageFromRule(rule: Bypass): Triage {
  const matched = rule.matched_value ?? "";

  switch (rule.rule_type) {
    case "noise_sender":
      return TriageResultSchema.parse({
        is_noise: true,
        priority: rule.forced_priority ?? "low",
        category: "promo",
        needs_reply: false,
        summary: `Known noise sender (${matched}); AI skipped.`,
      });

    case "otp_alert":
      return TriageResultSchema.parse({
        is_noise: false,
        priority: rule.forced_priority ?? "urgent",
        category: "security",
        needs_reply: false,
        summary: `OTP / verification keyword matched (${matched}); AI skipped.`,
      });

    default:
      // vip_sender | vip_domain | urgent_keyword
      return TriageResultSchema.parse({
        is_noise: false,
        priority: rule.forced_priority ?? "urgent",
        category: "other",
        needs_reply: rule.needs_reply_possible,
        summary: `Rule matched: ${rule.rule_type} (${matched}); AI skipped.`,
      });
  }
}

async function main(): Promise<void> {
  logger.info("Starting Jarvis Email Agent...");
  runMigrations();

  const emails = await fetchNewUnreadEmails();
  if (emails.length === 0) {
    logger.info(`0 new emails. (Tracked: ${countProcessedEmails()})`);
    return;
  }

  logger.info(`Fetched ${emails.length} new email(s)`);

  const labelJobs: LabelJob[] = [];
  const toSave: Array<() => void> = [];

  for (const raw_email of emails) {
    try {
      // 1. Clean (HTML -> markdown, strip reply chain, cap length)
      const email = clean_email(raw_email);
      logger.debug(
        `Cleaned "${email.subject}": ${email.original_char_count} -> ${email.cleaned_char_count} chars (${email.saved_percent}% saved)`,
      );

      // 2. Security + deterministic rules (both run before any LLM call)
      const security = evaluate_email_security(email);
      const bypass = evaluate_bypass_rules(email);
      const is_vip = VIP_RULES.has(bypass.rule_type);

      if (security.is_suspicious) {
        logger.warn(
          `[SUSPICIOUS | ${security.risk_level.toUpperCase()}] ${email.subject}: ${security.risk_reasons.join("; ")}`,
        );
      }

      // 3. Triage: rule result or AI
      let triage: Triage;
      let provider: string;

      if (bypass.skip_ai_triage) {
        triage = triageFromRule(bypass);
        provider = `rule:${bypass.rule_type}`;
      } else {
        const out = await triageEmail({
          safeInput: security.safe_llm_input,
          suspicious: security.is_suspicious,
        });
        if (!out) {
          // Not saved on purpose -> retried on the next run
          logger.warn(
            `Triage unavailable for ${email.email_id}; will retry next run`,
          );
          continue;
        }
        triage = out.result;
        provider = out.provider;
      }

      // Noise is only archived if no rule/VIP bypass and nothing looks suspicious
      const is_noise =
        triage.is_noise && !bypass.bypass_noise_filter && !security.is_suspicious;

      // 4. Alert first, so a failed alert leaves the email untouched for retry
      const should_alert = triage.priority === "urgent";
      let alerted = false;

      if (should_alert) {
        alerted = await sendUrgentAlert({
          sender: email.sender,
          subject: email.subject,
          triage,
          suspicious: security.is_suspicious,
          suspiciousReasons: security.risk_reasons,
          vipReason: is_vip
            ? `${bypass.rule_type}: ${bypass.matched_value}`
            : undefined,
        });

        if (!alerted) {
          logger.warn(
            `Alert failed for ${email.email_id}; will retry next run`,
          );
          continue;
        }
      }

      // 5. Queue labels + DB save (applied after the loop)
      labelJobs.push({
        uid: email.uid,
        labels: deriveLabels(triage, {
          suspicious: security.is_suspicious,
          isVip: is_vip,
        }),
        archive: is_noise,
      });

      toSave.push(() =>
        saveTriagedEmail({
          emailId: email.email_id,
          threadId: email.thread_id,
          sender: email.sender,
          subject: email.subject,
          receivedAt: email.received_at,
          status: alerted ? "alerted" : is_noise ? "noise" : "triaged",
          triage,
          provider,
        }),
      );

      logger.info(
        `[${provider}] ${triage.priority.toUpperCase()} | noise=${is_noise} | risk=${security.risk_level} | ${email.subject}`,
      );
    } catch (err) {
      logger.error(
        `Failed on ${raw_email.email_id}`,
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