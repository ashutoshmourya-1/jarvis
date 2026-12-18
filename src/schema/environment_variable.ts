import z from "zod";

export const EnvSchema = z.object({
  IMAP_HOST: z.string().min(1, "IMAP_HOST is required"),
  IMAP_PORT: z.coerce.number().int().positive().default(993),
  IMAP_USER: z.string().min(1, "IMAP_USER is required"),
  IMAP_PASS: z.string().min(1, "IMAP_PASS is required"),
  MAX_EMAILS_PER_RUN: z.coerce.number().int().min(1).max(100).default(10),
  DB_PATH: z.string().min(1).default("./data/agent.db"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  GROQ_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default("llama-3.1-8b-instant"),
  GEMINI_MODEL: z.string().default("gemini-3.8-flash"),
  OPENROUTER_MODEL: z.string().default("nvidia/nemotron-3.5-lightning:free"),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  SARVAM_API_KEY: z.string().optional(),
  SARVAM_MODEL: z.string().default("sarvam-105b-conversations"),

  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),

  LABEL_PREFIX: z.string().default("Agent"),
});
