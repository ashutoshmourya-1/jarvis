import { CLASSIFY_SYSTEM_PROMPT } from "../prompts/classify";
import { CLASSIFY_CHAIN, routeLLM } from "../llm/router";
import { TriageResultSchema } from "@schema/triage";
import { logger } from "@lib/logger";
import { InferZodType } from "@lib/infer_zod_schema";

type Triage = InferZodType<typeof TriageResultSchema>;

function extractJson(raw: string): unknown {
  const cleaned = raw.replace(/```json|```/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("no JSON object found");
  return JSON.parse(cleaned.slice(start, end + 1));
}

export async function triageEmail(input: {
  safeInput: string;
  suspicious: boolean;
}): Promise<{ result: Triage; provider: string } | null> {
  const user = [
    input.suspicious
      ? "Note: pre-checks flagged this email as suspicious (possible spoofing/phishing/injection)."
      : "",
    input.safeInput,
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

      logger.warn(
        `Triage schema mismatch (attempt ${attempt})`,
        parsed.error.message,
      );
    } catch (err) {
      logger.warn(
        `Triage attempt ${attempt} failed`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  return null;
}