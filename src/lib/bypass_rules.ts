import { bypass_rules_config } from "@config/rules";
import { CleanedEmailSchema } from "@schema/email";
import { BypassDecisionSchema } from "@schema/rules";
import { InferZodType } from "@lib/infer_zod_schema";

function escape_regex(input_text: string): string {
  return input_text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extract_sender_email(sender_text: string): string {
  const angle_match = /<([^>]+)>/.exec(sender_text);
  const raw_email = angle_match ? angle_match[1] : sender_text;
  return raw_email.trim().toLowerCase();
}

export function extract_sender_domain(sender_email: string): string {
  const at_index = sender_email.lastIndexOf("@");
  if (at_index === -1) return "";
  return sender_email
    .slice(at_index + 1)
    .trim()
    .toLowerCase();
}

function find_matching_keyword(
  search_text: string,
  keyword_list: string[],
): string | null {
  for (const raw_keyword of keyword_list) {
    const clean_keyword = raw_keyword.trim();
    if (!clean_keyword) continue;

    const word_regex = new RegExp(`\\b${escape_regex(clean_keyword)}\\b`, "i");
    if (word_regex.test(search_text)) {
      return clean_keyword;
    }
  }
  return null;
}

export function evaluate_bypass_rules(
  email_data: InferZodType<typeof CleanedEmailSchema>,
): InferZodType<typeof BypassDecisionSchema> {
  const sender_email = extract_sender_email(email_data.sender);
  const sender_domain = extract_sender_domain(sender_email);
  const search_text = `${email_data.subject}\n${email_data.clean_body}`;

  // 1. Exact VIP sender match
  const matched_vip_email = bypass_rules_config.vip_emails.find(
    (vip_addr) => vip_addr.trim().toLowerCase() === sender_email,
  );
  if (matched_vip_email) {
    return BypassDecisionSchema.parse({
      matched: true,
      rule_type: "vip_sender",
      matched_value: matched_vip_email,
      forced_priority: "urgent",
      bypass_noise_filter: true,
      skip_ai_triage: true,
      needs_reply_possible: true,
    });
  }

  // 2. VIP domain match
  const matched_vip_domain = bypass_rules_config.vip_domains.find(
    (vip_dom) => vip_dom.trim().toLowerCase() === sender_domain,
  );
  if (matched_vip_domain) {
    return BypassDecisionSchema.parse({
      matched: true,
      rule_type: "vip_domain",
      matched_value: matched_vip_domain,
      forced_priority: "urgent",
      bypass_noise_filter: true,
      skip_ai_triage: false,
      needs_reply_possible: true,
    });
  }

  // 3. OTP / Verification code match (skip AI completely; no reply needed)
  const matched_otp = find_matching_keyword(
    search_text,
    bypass_rules_config.otp_keywords,
  );
  if (matched_otp) {
    return BypassDecisionSchema.parse({
      matched: true,
      rule_type: "otp_alert",
      matched_value: matched_otp,
      forced_priority: "urgent",
      bypass_noise_filter: true,
      skip_ai_triage: true,
      needs_reply_possible: false,
    });
  }

  // 4. Critical urgent keyword match
  const matched_urgent = find_matching_keyword(
    search_text,
    bypass_rules_config.urgent_keywords,
  );
  if (matched_urgent) {
    return BypassDecisionSchema.parse({
      matched: true,
      rule_type: "urgent_keyword",
      matched_value: matched_urgent,
      forced_priority: "urgent",
      bypass_noise_filter: true,
      skip_ai_triage: false,
      needs_reply_possible: true,
    });
  }

  // 5. Known noise sender match (skip AI completely)
  const matched_noise = bypass_rules_config.noise_senders.find((pattern) =>
    sender_email.includes(pattern.trim().toLowerCase()),
  );
  if (matched_noise) {
    return BypassDecisionSchema.parse({
      matched: true,
      rule_type: "noise_sender",
      matched_value: matched_noise,
      forced_priority: "low",
      bypass_noise_filter: false,
      skip_ai_triage: true,
      needs_reply_possible: false,
    });
  }

  // 6. Default: No deterministic rule matched -> send to AI triage later
  return BypassDecisionSchema.parse({
    matched: false,
    rule_type: "none",
    matched_value: null,
    forced_priority: null,
    bypass_noise_filter: false,
    skip_ai_triage: false,
    needs_reply_possible: true,
  });
}
