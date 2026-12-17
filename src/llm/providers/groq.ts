import { env } from "@config/env";
import { makeOpenAICompatProvider } from "./openai_compat";

export const groqProvider = makeOpenAICompatProvider({
  name: "groq",
  url: "https://api.groq.com/openai/v1/chat/completions",
  apiKey: () => env.GROQ_API_KEY,
  model: () => env.GROQ_MODEL,
});