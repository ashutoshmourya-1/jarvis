import { EnvSchema } from "@schema/environment_variable";
import z from "zod";
import "dotenv/config";

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(" Invalid environment configuration:\n");
  console.error(z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
