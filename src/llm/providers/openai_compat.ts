import { env } from "@config/env";
import { LLMProvider, LLMRequest, RateLimitError } from "@type/llm";

export function makeOpenAICompatProvider(cfg: {
  name: string;
  url: string;
  apiKey: () => string | undefined;
  model: () => string;
  extraHeaders?: Record<string, string>;
}): LLMProvider {
  return {
    name: cfg.name,
    isConfigured: () => Boolean(cfg.apiKey()),
    async complete(req: LLMRequest) {
      const res = await fetch(cfg.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey()}`,
          ...cfg.extraHeaders,
        },
        body: JSON.stringify({
          model: cfg.model(),
          temperature: 0,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
          ...(req.json && { response_format: { type: "json_object" } }),
        }),
        signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
      });

      if (res.status === 429) throw new RateLimitError(`${cfg.name} rate limited`);
      if (!res.ok) throw new Error(`${cfg.name} ${res.status}: ${await res.text()}`);

      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      return data.choices?.[0]?.message?.content ?? "";
    },
  };
}