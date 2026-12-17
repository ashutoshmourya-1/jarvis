import { z } from "zod";

export const TriageResultSchema = z.object({
  is_noise: z.boolean(),
  priority: z.enum(["urgent", "medium", "low"]),
  category: z.enum([
    "finance",
    "work",
    "personal",
    "security",
    "newsletter",
    "promo",
    "cold_outreach",
    "other",
  ]),
  needs_reply: z.boolean(),
  summary: z.string().max(300),
});
