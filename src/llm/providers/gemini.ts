import { env } from "@config/env";
import { LLMProvider, LLMRequest, RateLimitError } from "@type/llm";

export const geminiProvider: LLMProvider = {
  name: "gemini",
  isConfigured: () => Boolean(env.GEMINI_API_KEY),
  async complete(req: LLMRequest) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY!,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts: [{ text: req.user }] }],
        generationConfig: {
          temperature: 0,
          ...(req.json && { responseMimeType: "application/json" }),
        },
      }),
      signal: AbortSignal.timeout(env.LLM_TIMEOUT_MS),
    });

    if (res.status === 429) throw new RateLimitError("gemini rate limited");
    if (!res.ok) throw new Error(`gemini ${res.status}: ${await res.text()}`);

    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  },
};