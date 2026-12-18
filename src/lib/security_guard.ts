import { extract_sender_domain, extract_sender_email } from "@lib/bypass_rules";
import { InferZodType } from "@lib/infer_zod_schema";
import { CleanedEmailSchema } from "@schema/email";
import { SecurityCheckSchema } from "@schema/security";


const brand_allowed_domains: Record<string, string[]> = {
  paypal: ["paypal.com"],
  amazon: ["amazon.com", "amazon.in"],
  google: ["google.com", "youtube.com"],
  microsoft: ["microsoft.com", "office.com", "live.com"],
  apple: ["apple.com", "icloud.com"],
  zoho: ["zoho.com", "zoho.in", "zohocorp.com", "zohomail.com", "zohomail.in"],
  hdfc: ["hdfcbank.com", "hdfcbank.net"],
  icici: ["icicibank.com"],
  sbi: ["sbi.co.in", "onlinesbi.sbi"],
};

const injection_patterns: Array<{ label: string; regex: RegExp }> = [
  {
    label: "Attempt to override AI instructions",
    regex: /\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|system)\s+(instructions?|prompts?|rules?)\b/i,
  },
  {
    label: "Attempt to hijack AI role",
    regex: /\byou\s+are\s+now\s+(a|an|my)\b/i,
  },
  {
    label: "Attempt to extract secrets or system prompt",
    regex: /\b(reveal|print|output|send|leak)\s+(your\s+)?(system\s+prompt|api\s+key|env|secrets?|passwords?)\b/i,
  },
  {
    label: "Fake AI role header inside email body",
    regex: /^\s*(system|assistant|developer)\s*:/im,
  },
  {
    label: "XML delimiter escape attempt",
    regex: /<\/?\s*untrusted_email_data\s*>/i,
  },
];

const scam_trigger_patterns: Array<{ label: string; regex: RegExp }> = [
  {
    label: "Urgent account suspension scare tactic",
    regex: /\b(account\s+(has\s+been\s+)?suspended|verify\s+(your\s+)?(kyc|account)\s+immediately|avoid\s+suspension)\b/i,
  },
  {
    label: "Sensitive credential request",
    regex: /\b(confirm\s+your\s+(password|pin|cvv)|enter\s+your\s+password|share\s+your\s+otp)\b/i,
  },
  {
    label: "High-risk payment scam phrase",
    regex: /\b(buy\s+gift\s+cards?|urgent\s+wire\s+transfer)\b/i,
  },
];

function extract_display_name(sender_text: string): string {
  const angle_index = sender_text.indexOf("<");
  if (angle_index === -1) return "";
  return sender_text.slice(0, angle_index).replace(/["']/g, "").trim();
}

function is_subdomain_or_exact(domain: string, base_domain: string): boolean {
  return domain === base_domain || domain.endsWith(`.${base_domain}`);
}

function parse_url_hostname(raw_url: string): string | null {
  try {
    return new URL(raw_url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function check_sender_spoofing(sender_text: string): string[] {
  const reasons: string[] = [];
  const display_name = extract_display_name(sender_text);
  const actual_email = extract_sender_email(sender_text);
  const actual_domain = extract_sender_domain(actual_email);

  if (!display_name) return reasons;

  // 1. Check if display name hides a fake email address (e.g., "ceo@company.com <hacker@bad.xyz>")
  const embedded_email_match = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(
    display_name,
  );
  if (
    embedded_email_match &&
    embedded_email_match[0].toLowerCase() !== actual_email
  ) {
    reasons.push(
      `Sender display name contains mismatched email (${embedded_email_match[0]} vs ${actual_email})`,
    );
  }

  // 2. Check if display name claims a well-known brand from an unrelated domain
  const lower_display = display_name.toLowerCase();
  for (const [brand_name, allowed_domains] of Object.entries(
    brand_allowed_domains,
  )) {
    const brand_regex = new RegExp(`\\b${brand_name}\\b`, "i");
    if (brand_regex.test(lower_display) && actual_domain) {
      const domain_matches = allowed_domains.some((allowed) =>
        is_subdomain_or_exact(actual_domain, allowed),
      );
      if (!domain_matches) {
        reasons.push(
          `Display name mentions "${brand_name}" but email came from "${actual_domain}"`,
        );
      }
    }
  }

  return reasons;
}

export function check_suspicious_links(clean_body: string): string[] {
  const reasons: string[] = [];
  const markdown_link_regex = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi;
  const raw_ip_regex = /^\d{1,3}(\.\d{1,3}){3}$/;

  let match: RegExpExecArray | null;
  while ((match = markdown_link_regex.exec(clean_body)) !== null) {
    const link_text = match[1].trim();
    const target_url = match[2].trim();
    const target_host = parse_url_hostname(target_url);

    if (!target_host) continue;

    // 1. Raw IP address URL
    if (raw_ip_regex.test(target_host)) {
      reasons.push(`Contains raw IP address link (${target_host})`);
    }

    // 2. Punycode homograph / lookalike domain
    if (target_host.includes("xn--")) {
      reasons.push(`Contains punycode lookalike domain (${target_host})`);
    }

    // 3. Link text pretends to be a URL from a different domain
    if (/^https?:\/\//i.test(link_text) || /^www\./i.test(link_text)) {
      const normalized_text_url = /^https?:\/\//i.test(link_text)
        ? link_text
        : `https://${link_text}`;
      const text_host = parse_url_hostname(normalized_text_url);

      if (text_host) {
        const clean_text_host = text_host.replace(/^www\./, "");
        const clean_target_host = target_host.replace(/^www\./, "");
        const hosts_related =
          is_subdomain_or_exact(clean_target_host, clean_text_host) ||
          is_subdomain_or_exact(clean_text_host, clean_target_host);

        if (!hosts_related) {
          reasons.push(
            `Mismatched link: text shows "${clean_text_host}" but points to "${clean_target_host}"`,
          );
        }
      }
    }
  }

  return Array.from(new Set(reasons));
}

export function detect_prompt_injection(subject: string, clean_body: string): {
  injection_detected: boolean;
  reasons: string[];
} {
  const combined_text = `${subject}\n${clean_body}`;
  const reasons: string[] = [];

  for (const rule of injection_patterns) {
    if (rule.regex.test(combined_text)) {
      reasons.push(`Prompt injection signal: ${rule.label}`);
    }
  }

  return {
    injection_detected: reasons.length > 0,
    reasons,
  };
}

function sanitize_for_xml_delimiter(input_text: string): string {
  return input_text.replace(
    /<\/?\s*untrusted_email_data\s*>/gi,
    "[blocked-delimiter-tag]",
  );
}

export function build_safe_llm_input(email_data: InferZodType<typeof CleanedEmailSchema>): string {
  const safe_sender = sanitize_for_xml_delimiter(email_data.sender);
  const safe_subject = sanitize_for_xml_delimiter(email_data.subject);
  const safe_body = sanitize_for_xml_delimiter(email_data.clean_body);

  return [
    "<untrusted_email_data>",
    `sender: ${safe_sender}`,
    `subject: ${safe_subject}`,
    "body:",
    safe_body,
    "</untrusted_email_data>",
  ].join("\n");
}

export function evaluate_email_security(
  email_data: InferZodType<typeof CleanedEmailSchema>,
): InferZodType<typeof SecurityCheckSchema> {
  const spoofing_reasons = check_sender_spoofing(email_data.sender);
  const link_reasons = check_suspicious_links(email_data.clean_body);
  const injection_check = detect_prompt_injection(
    email_data.subject,
    email_data.clean_body,
  );

  const scam_reasons: string[] = [];
  const combined_text = `${email_data.subject}\n${email_data.clean_body}`;
  for (const pattern of scam_trigger_patterns) {
    if (pattern.regex.test(combined_text)) {
      scam_reasons.push(pattern.label);
    }
  }

  const all_reasons = [
    ...spoofing_reasons,
    ...link_reasons,
    ...injection_check.reasons,
    ...scam_reasons,
  ];

  const has_high_risk_signal =
    injection_check.injection_detected ||
    spoofing_reasons.length > 0 ||
    link_reasons.length > 0 ||
    all_reasons.length >= 2;

  const risk_level = has_high_risk_signal
    ? "high"
    : all_reasons.length === 1
      ? "medium"
      : "low";

  const is_suspicious = all_reasons.length > 0;
  const safe_llm_input = build_safe_llm_input(email_data);

  return SecurityCheckSchema.parse({
    is_suspicious,
    risk_level,
    risk_reasons: all_reasons,
    injection_detected: injection_check.injection_detected,
    safe_llm_input,
  });
}