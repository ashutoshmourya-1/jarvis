import z from "zod";

export const EnvSchema = z.object({
  IMAP_HOST: z.string().min(1, "IMAP_HOST is required"),
  IMAP_PORT: z.coerce.number().int().positive().default(993),
  IMAP_USER: z.string().min(1, "IMAP_USER is required"),
  IMAP_PASS: z.string().min(1, "IMAP_PASS is required"),
  MAX_EMAILS_PER_RUN: z.coerce.number().int().min(1).max(100).default(10),
  DB_PATH: z.string().min(1).default("./data/agent.db"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});
