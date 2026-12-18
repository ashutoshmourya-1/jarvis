import { BypassRulesConfigSchema } from "@schema/rules";

export const bypass_rules_config = BypassRulesConfigSchema.parse({
  // Exact email addresses that must NEVER be filtered as noise
  vip_emails: [
    "boss@company.com",
    "founder@company.com",
  ],

  // Entire company/client domains treated as VIP
  vip_domains: [
    "importantclient.com",
  ],

  // Whole-word / phrase matches in Subject or Body that force an urgent flag
  urgent_keywords: [
    "server down",
    "production error",
    "payment failed",
    "overdue",
    "invoice due",
    "offer letter",
    "security alert",
  ],

  // Time-sensitive login codes (skip AI drafting & noise queue)
  otp_keywords: [
    "otp",
    "one-time password",
    "one time password",
    "verification code",
    "2fa code",
    "security code",
  ],

  // Senders or substrings to auto-skip with 0 AI tokens
  noise_senders: [
    "promotions@",
    "marketing-blast@",
  ],
});