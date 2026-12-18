import { z } from "zod";

export const SecurityRiskLevelSchema = z.enum(["low", "medium", "high"]);

export const SecurityCheckSchema = z.object({
  is_suspicious: z.boolean(),
  risk_level: SecurityRiskLevelSchema,
  risk_reasons: z.array(z.string()),
  injection_detected: z.boolean(),
  safe_llm_input: z.string().min(1),
});