import { closeDB } from "@db/client";
import { runMigrations } from "./db/schema";
import {
  countProcessedEmails,
  deleteProcessedEmail,
  makeShortId,
  saveTriagedEmail,
} from "@db/email_repo";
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

const POLL_INTERVAL_MS =
  Math.max(10, Number(process.env.POLL_INTERVAL_SECONDS) || 60) * 1000;
const RUN_ONCE = process.argv.includes("--once");

let is_shutting_down = false;
let sleep_timer: NodeJS.Timeout | null = null;
let wake_sleep: (() => void) | null = null;

function sleep_interruptible(ms: number): Promise<void> {
  return new Promise((resolve) => {
    wake_sleep = () => {
      if (sleep_timer) clearTimeout(sleep_timer);
      sleep_timer = null;
      wake_sleep = null;
      resolve();
    };
    sleep_timer = setTimeout(() => {
      sleep_timer = null;
      wake_sleep = null;
      resolve();
    }, ms);
  });
}

function handle_shutdown(signal: string): void {
  if (is_shutting_down) return;
  is_shutting_down = true;
  logger.info(`Received ${signal}. Stopping Jarvis cleanly...`);
  wake_sleep?.();
}

process.on("SIGINT", () => handle_shutdown("SIGINT"));
process.on("SIGTERM", () => handle_shutdown("SIGTERM"));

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
        summary:
          "Verification email received. Please check your inbox for your password reset link or OTP.",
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
        summary: `"${matched}": ${snippet(email.clean_body)}`.slice(0, 300),
      });
  }
}

async function runOnce(): Promise<void> {
  const emails = await fetchNewUnreadEmails();
  if (emails.length === 0) {
    logger.debug(`0 new emails. (Tracked: ${countProcessedEmails()})`);
    return;
  }

  logger.info(`Fetched ${emails.length} new email(s)`);

  const labelJobs: LabelJob[] = [];
  const toSave: Array<() => void> = [];

  for (const raw_email of emails) {
    try {
      const email = clean_email(raw_email);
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
        triage.is_noise &&
        !bypass.bypass_noise_filter &&
        !security.is_suspicious;

      const should_alert = triage.priority === "urgent";
      let alerted = false;
      const shortId = makeShortId(email.email_id);
      if (should_alert) {
        saveTriagedEmail({
          emailId: email.email_id,
          shortId,
          threadId: email.thread_id,
          sender: email.sender,
          subject: email.subject,
          receivedAt: email.received_at,
          status: "alerted",
          triage,
          provider,
          cleanBody: email.clean_body,
        });

        alerted = await sendUrgentAlert({
          shortId,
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
          deleteProcessedEmail(email.email_id);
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

      if (!should_alert) {
        toSave.push(() =>
          saveTriagedEmail({
            emailId: email.email_id,
            shortId,
            threadId: email.thread_id,
            sender: email.sender,
            subject: email.subject,
            receivedAt: email.received_at,
            status: is_noise ? "noise" : "triaged",
            triage,
            provider,
            cleanBody: email.clean_body,
          }),
        );
      }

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

  logger.info(`Cycle done. Total tracked in DB: ${countProcessedEmails()}`);
}

async function main(): Promise<void> {
  logger.info(
    RUN_ONCE
      ? "Starting Jarvis Email Agent (single-run mode)..."
      : `Starting Jarvis Email Agent (continuous mode, polling every ${POLL_INTERVAL_MS / 1000}s)...`,
  );

  runMigrations();

  while (!is_shutting_down) {
    try {
      await runOnce();
    } catch (err) {
      logger.error(
        "Cycle failed (will retry next interval):",
        err instanceof Error ? err.message : err,
      );
    }

    if (RUN_ONCE || is_shutting_down) break;
    await sleep_interruptible(POLL_INTERVAL_MS);
  }
}

main()
  .catch((err) => {
    logger.error("Fatal agent error:", err);
    process.exitCode = 1;
  })
  .finally(() => {
    closeDB();
    logger.info("Database closed. Bye!");
  });
