import { logger } from "@lib/logger";
import { geminiProvider } from "./providers/gemini";
import { groqProvider } from "./providers/groq";
import { openRouterProvider } from "./providers/openrouter";
import { LLMProvider, LLMRequest, RateLimitError } from "@type/llm";
import { sarvamProvider } from "./providers/servam";

export const CLASSIFY_CHAIN: LLMProvider[] = [
  groqProvider,
  sarvamProvider,
  geminiProvider,
  openRouterProvider,
];
export const DRAFT_CHAIN: LLMProvider[] = [
  geminiProvider,
  sarvamProvider,
  openRouterProvider,
  groqProvider,
];

const cooldownUntil = new Map<string, number>();

export async function routeLLM(
  chain: LLMProvider[],
  req: LLMRequest,
): Promise<{ text: string; provider: string }> {
  const errors: string[] = [];

  for (const p of chain) {
    if (!p.isConfigured()) continue;
    if ((cooldownUntil.get(p.name) ?? 0) > Date.now()) continue;

    try {
      const text = await p.complete(req);
      if (!text.trim()) throw new Error("empty response");
      return { text, provider: p.name };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${p.name}: ${msg}`);
      const ms =
        err instanceof RateLimitError || (err as Error)?.name === "TimeoutError"
          ? 30_000
          : 5 * 60_000;
      cooldownUntil.set(p.name, Date.now() + ms);
      logger.warn(`LLM provider ${p.name} failed, trying next`, msg);
    }
  }

  throw new Error(`All LLM providers failed: ${errors.join(" | ")}`);
}
