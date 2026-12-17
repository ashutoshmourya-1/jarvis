import { env } from "@config/env";
import { makeOpenAICompatProvider } from "./openai_compat";

export const openRouterProvider = makeOpenAICompatProvider({
  name: "openrouter",
  url: "https://openrouter.ai/api/v1/chat/completions",
  apiKey: () => env.OPENROUTER_API_KEY,
  model: () => env.OPENROUTER_MODEL,
});