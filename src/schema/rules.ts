import { z } from "zod";

export const BypassRuleSchema = z.enum([
  "vip_sender",
  "vip_domain",
  "otp_alert",
  "urgent_keyword",
  "noise_sender",
  "none",
]);

export const BypassRulesConfigSchema = z.object({
  vip_emails: z.array(z.string().min(1)),
  vip_domains: z.array(z.string().min(1)),
  urgent_keywords: z.array(z.string().min(1)),
  otp_keywords: z.array(z.string().min(1)),
  noise_senders: z.array(z.string().min(1)),
});

export const BypassDecisionSchema = z.object({
  matched: z.boolean(),
  rule_type: BypassRuleSchema,
  matched_value: z.string().nullable(),
  forced_priority: z.enum(["urgent", "low"]).nullable(),
  bypass_noise_filter: z.boolean(),
  skip_ai_triage: z.boolean(),
  needs_reply_possible: z.boolean(),
});