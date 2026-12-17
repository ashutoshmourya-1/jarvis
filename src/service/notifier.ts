import { env } from "@config/env";
import { InferZodType } from "@lib/infer_zod_schema";
import { logger } from "@lib/logger";
import { TriageResultSchema } from "@schema/triage";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function sendUrgentAlert(input: {
  sender: string;
  subject: string;
  triage: InferZodType<typeof TriageResultSchema>;
  suspicious: boolean;
  suspiciousReasons: string[];
  vipReason?: string;
}): Promise<boolean> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    logger.warn("Telegram not configured, skipping alert");
    return false;
  }

  const lines = [
    input.suspicious
      ? "⚠️ <b>[SUSPICIOUS]</b> " + esc(input.suspiciousReasons.join(", "))
      : "",
    input.vipReason
      ? `⭐ <b>VIP:</b> ${esc(input.vipReason)}`
      : "🚨 <b>URGENT</b>",
    `<b>From:</b> ${esc(input.sender)}`,
    `<b>Subject:</b> ${esc(input.subject)}`,
    "",
    `<b>TL;DR:</b> ${esc(input.triage.summary)}`,
    input.triage.needs_reply ? "↩️ Reply needed" : "",
  ].filter((l) => l !== "" || true);

  const res = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_CHAT_ID,
        parse_mode: "HTML",
        text: lines.join("\n"),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );

  if (!res.ok) {
    logger.error(`Telegram failed ${res.status}`, await res.text());
    return false;
  }
  return true;
}
