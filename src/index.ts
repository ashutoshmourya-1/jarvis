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
import { CleanedEmailSchema } from "@schema/email";
import { InferZodType } from "@lib/infer_zod_schema";
import { clean_email } from "@lib/email_cleaner";
import { evaluate_bypass_rules } from "@lib/bypass_rules";
import { evaluate_email_security } from "@lib/security_guard";

type Triage = InferZodType<typeof TriageResultSchema>;
type Bypass = InferZodType<typeof BypassDecisionSchema>;
type CleanEmail = InferZodType<typeof CleanedEmailSchema>;

const VIP_RULES = new Set<Bypass["rule_type"]>(["vip_sender", "vip_domain"]);
const REPLY_HINT =
  /\?|\b(please|kindly|reply|respond|confirm|approve|let me know)\b/i;

function snippet(body: string, max = 200): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
}

function triageFromRule(rule: Bypass, email: CleanEmail): Triage {
  const matched = rule.matched_value ?? "";

  switch (rule.rule_type) {
    case "noise_sender":
      return TriageResultSchema.parse({
        is_noise: true,
        priority: "low",
        category: "promo",
        needs_reply: false,
        summary: `Known noise sender (${matched}).`,
      });

    case "otp_alert":
      return TriageResultSchema.parse({
        is_noise: false,
        priority: "urgent",
        category: "security",
        needs_reply: false,
        summary: "Verification email received. Please check your inbox for your password reset link or OTP.",
      });

    case "vip_sender":
    case "vip_domain":
      return TriageResultSchema.parse({
        is_noise: false,
        priority: "urgent",
        category: "other",
        needs_reply: true,
        summary: `${snippet(email.clean_body)}`.slice(0, 300),
      });

    default:
      return TriageResultSchema.parse({
        is_noise: false,
        priority: "urgent",
        category: "other",
        needs_reply: REPLY_HINT.test(email.clean_body),
        summary: `Matched "${matched}": ${snippet(email.clean_body)}`.slice(
          0,
          300,
        ),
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
      const email = clean_email(raw_email);
      console.log(email)
      logger.debug(
        `Cleaned "${email.subject}": ${email.original_char_count} -> ${email.cleaned_char_count} chars (${email.saved_percent}% saved)`,
      );

      const security = evaluate_email_security(email);
      const bypass = evaluate_bypass_rules(email);
      const is_vip = VIP_RULES.has(bypass.rule_type);

      if (security.is_suspicious) {
        logger.warn(
          `[SUSPICIOUS | ${security.risk_level.toUpperCase()}] ${email.subject}: ${security.risk_reasons.join("; ")}`,
        );
      }

      let triage: Triage;
      let provider: string;

      if (bypass.skip_ai_triage) {
        triage = triageFromRule(bypass, email);
        provider = `rule:${bypass.rule_type}`;
      } else {
        const out = await triageEmail({
          safeInput: security.safe_llm_input,
          suspicious: security.is_suspicious,
        });

        if (out) {
          triage = out.result;
          provider = out.provider;

          if (bypass.matched && bypass.forced_priority === "urgent") {
            triage = { ...triage, priority: "urgent", is_noise: false };
            provider = `${out.provider}+rule:${bypass.rule_type}`;
          }
        } else if (bypass.matched) {
          triage = triageFromRule(bypass, email);
          provider = `rule:${bypass.rule_type}(ai-down)`;
        } else {
          logger.warn(
            `Triage unavailable for ${email.email_id}; will retry next run`,
          );
          continue;
        }
      }

      const is_noise =
        triage.is_noise && !bypass.bypass_noise_filter && !security.is_suspicious;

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