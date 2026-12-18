import { BypassRulesConfigSchema } from "@schema/rules";

export const bypass_rules_config = BypassRulesConfigSchema.parse({
  vip_emails: ["neelotpal.santra@novumlogic.com"],

  vip_domains: ["importantclient.com"],

  urgent_keywords: [
    "server down",
    "production error",
    "payment failed",
    "overdue",
    "invoice due",
    "offer letter",
    "security alert",
  ],

  otp_keywords: [
    "otp",
    "one-time password",
    "one time password",
    "verification code",
    "2fa code",
    "security code",
    "reset your password",
    "forget password",
    "password",
  ],

  noise_senders: ["promotions@", "marketing-blast@"],
});
