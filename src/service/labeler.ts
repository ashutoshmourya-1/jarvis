import { ImapFlow } from "imapflow";
import { env } from "@config/env";
import { logger } from "@lib/logger";
import { TriageResultSchema } from "@schema/triage";
import { InferZodType } from "@lib/infer_zod_schema";

export type LabelJob = {
  uid: number;
  labels: string[]; // e.g. ["Urgent", "Finance"]
  archive: boolean; // noise -> inbox se hata + read mark
};

export function deriveLabels(
  t: InferZodType<typeof TriageResultSchema>,
  opts: { suspicious: boolean; isVip: boolean },
): LabelJob["labels"] {
  const labels = new Set<string>();

  if (t.is_noise) labels.add("Noise");
  if (t.priority === "urgent" || opts.isVip) labels.add("Urgent");
  if (t.needs_reply) labels.add("Needs Reply");
  if (t.category === "finance") labels.add("Finance");
  if (opts.suspicious || t.category === "security") labels.add("Suspicious");
  if (!t.is_noise && !t.needs_reply && t.priority !== "urgent")
    labels.add("FYI");

  return [...labels];
}

export async function applyLabels(jobs: LabelJob[]): Promise<void> {
  if (jobs.length === 0) return;

  const client = new ImapFlow({
    host: env.IMAP_HOST,
    port: env.IMAP_PORT,
    secure: true,
    auth: { user: env.IMAP_USER, pass: env.IMAP_PASS },
    logger: false,
  });

  await client.connect();

  try {
    const isGmail = client.capabilities.has("X-GM-EXT-1");
    const lock = await client.getMailboxLock("INBOX");

    try {
      for (const job of jobs) {
        try {
          if (isGmail) await labelGmail(client, job);
          else await labelGeneric(client, job);
        } catch (err) {
          logger.warn(
            `Labeling failed for uid ${job.uid}`,
            err instanceof Error ? err.message : err,
          );
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

async function labelGmail(client: ImapFlow, job: LabelJob): Promise<void> {
  const labels = job.labels.map((l) => `${env.LABEL_PREFIX}/${l}`);

  if (labels.length > 0) {
    await client.messageFlagsAdd({ uid: String(job.uid) }, labels, {
      uid: true,
      useLabels: true,
    });
  }

  if (job.archive) {
    await client.messageFlagsAdd({ uid: String(job.uid) }, ["\\Seen"], {
      uid: true,
    });
    // Gmail me INBOX label hatana = archive (delete nahi hota)
    await client.messageFlagsRemove({ uid: String(job.uid) }, ["\\Inbox"], {
      uid: true,
      useLabels: true,
    });
  }
}

async function labelGeneric(client: ImapFlow, job: LabelJob): Promise<void> {
  const targets = job.labels.map((l) => `${env.LABEL_PREFIX}/${l}`);

  for (const folder of targets) {
    await client.mailboxCreate(folder).catch(() => {}); // already exists ho sakta hai
  }

  // pehle sab folders me copy, phir noise ho to inbox se move
  const [first, ...rest] = targets;
  for (const folder of rest) {
    await client.messageCopy({ uid: String(job.uid) }, folder, { uid: true });
  }

  if (job.archive && first) {
    await client.messageFlagsAdd({ uid: String(job.uid) }, ["\\Seen"], {
      uid: true,
    });
    await client.messageMove({ uid: String(job.uid) }, first, { uid: true });
  } else if (first) {
    await client.messageCopy({ uid: String(job.uid) }, first, { uid: true });
  }
}
