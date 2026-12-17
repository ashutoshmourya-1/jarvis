import type { InferZodType } from "@lib/infer_zod_schema";
import type { FetchedEmailSchema } from "@schema/email";

type Email = InferZodType<typeof FetchedEmailSchema>;

// TODO: Step 2 (dost) — HTML -> Markdown + reply-chain strip
export function cleanEmail(email: Email): string {
  return email.textBody.trim();
}

// TODO: Step 3 (dost)
export function checkVip(email: Email): { isVip: boolean; reason?: string } {
  return { isVip: false };
}

// TODO: Step 4 (dost)
export function runGuardrail(
  email: Email,
  clean: string,
): { suspicious: boolean; reasons: string[]; wrapped: string } {
  return {
    suspicious: false,
    reasons: [],
    wrapped: `<untrusted_email>\n${clean}\n</untrusted_email>`,
  };
}