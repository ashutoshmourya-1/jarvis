import { CLASSIFY_SYSTEM_PROMPT } from "../prompts/classify";
import { CLASSIFY_CHAIN, routeLLM } from "../llm/router";
import { TriageResultSchema } from "@schema/triage";
import { logger } from "@lib/logger";
import { InferZodType } from "@lib/infer_zod_schema";

const MAX_BODY_CHARS = 3000;

const SAFE_DEFAULT: InferZodType<typeof TriageResultSchema> = {
  is_noise: false,
  priority: "medium",
  category: "other",
  needs_reply: false,
  summary: "Auto-triage failed; please review manually.",
};

function extractJson(raw: string): unknown {
  const cleaned = raw.replace(/```json|```/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("no JSON object found");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function escapeForDelimiter(s: string): string {
  // attacker closing tag na laga sake
  return s.replace(/<\/?untrusted_email>/gi, "");
}

export async function triageEmail(input: {
  sender: string;
  subject: string;
  wrappedBody: string; // Step 4 ka output (already <untrusted_email> me wrapped)
  suspicious: boolean;
}): Promise<{ result: InferZodType<typeof TriageResultSchema>; provider: string }> {
  const body = input.wrappedBody.slice(0, MAX_BODY_CHARS);

  const user = [
    `Sender: ${input.sender}`,
    `Subject: ${input.subject}`,
    input.suspicious ? "Note: sender flagged as possibly spoofed." : "",
    body,
  ]
    .filter(Boolean)
    .join("\n");

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { text, provider } = await routeLLM(CLASSIFY_CHAIN, {
        system: CLASSIFY_SYSTEM_PROMPT,
        user,
        json: true,
      });

      const parsed = TriageResultSchema.safeParse(extractJson(text));
      if (parsed.success) return { result: parsed.data, provider };

      logger.warn(`Triage schema mismatch (attempt ${attempt})`, parsed.error.message);
    } catch (err) {
      logger.warn(`Triage attempt ${attempt} failed`, err instanceof Error ? err.message : err);
    }
  }

  // kabhi bhi fail pe noise mark nahi karna
  return { result: SAFE_DEFAULT, provider: "fallback-default" };
}