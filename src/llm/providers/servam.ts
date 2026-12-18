import { env } from "@config/env";
import { makeOpenAICompatProvider } from "./openai_compat";


export const sarvamProvider = makeOpenAICompatProvider({
  name: "sarvam",
  url: "https://api.sarvam.ai/v1/chat/completions",
  apiKey: () => env.SARVAM_API_KEY,
  model: () => env.SARVAM_MODEL,
  extraHeaders: { "api-subscription-key": env.SARVAM_API_KEY ?? "" },
});