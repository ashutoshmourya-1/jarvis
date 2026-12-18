import { env } from "@config/env";
import { closeDB } from "@db/client";
import { runMigrations } from "./db/schema";
import { getEmailByShortId, markEmailDrafted } from "@db/email_repo";
import { generateEmailDraft } from "@service/drafter";
import { saveEmailToImapDrafts } from "@service/imap";
import { logger } from "@lib/logger";
import dns from "node:dns";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

dns.setDefaultResultOrder("ipv4first");

interface CallbackQuery {
  id: string;
  data?: string;
  message?: {
    message_id: number;
    chat: { id: number };
  };
}

interface TelegramUpdate {
  update_id: number;
  callback_query?: CallbackQuery;
}

async function tgCall<T>(
  method: string,
  body: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(40_000),
    },
  );
  const data = (await res.json()) as {
    ok: boolean;
    result: T;
    description?: string;
  };
  if (!data.ok) {
    throw new Error(
      `Telegram ${method} failed: ${data.description ?? res.status}`,
    );
  }
  return data.result;
}

async function setButtons(
  chatId: number,
  messageId: number,
  buttons: Array<Array<{ text: string; callback_data: string }>>,
): Promise<void> {
  await tgCall("editMessageReplyMarkup", {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: { inline_keyboard: buttons },
  });
}

const inFlight = new Set<string>();

async function safeAnswerCallback(
  callbackQueryId: string,
  opts?: { text?: string; show_alert?: boolean },
): Promise<void> {
  try {
    await tgCall("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...opts,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("query is too old")) {
      logger.warn("answerCallbackQuery warning:", msg);
    }
  }
}

async function handleCallback(cq: CallbackQuery): Promise<void> {
  const chatId = cq.message?.chat.id;
  const messageId = cq.message?.message_id;
  const data = cq.data ?? "";

  if (
    !chatId ||
    !messageId ||
    String(chatId) !== String(env.TELEGRAM_CHAT_ID)
  ) {
    await safeAnswerCallback(cq.id, { text: "Unauthorized", show_alert: true });
    return;
  }

  if (data === "noop") {
    await safeAnswerCallback(cq.id);
    return;
  }

  if (data.startsWith("dismiss:")) {
    await safeAnswerCallback(cq.id, { text: "Dismissed" });
    await setButtons(chatId, messageId, []).catch(() => {});
    return;
  }

  if (!data.startsWith("draft:")) return;

  const shortId = data.slice("draft:".length);

  if (inFlight.has(shortId)) {
    await safeAnswerCallback(cq.id, { text: "Already drafting this email…" });
    return;
  }

  const email = getEmailByShortId(shortId);
  if (!email) {
    await safeAnswerCallback(cq.id, {
      text: "Email not found in DB.",
      show_alert: true,
    });
    return;
  }

  inFlight.add(shortId);
  await safeAnswerCallback(cq.id, { text: "Generating draft…" });
  await setButtons(chatId, messageId, [
    [{ text: "⏳ Generating Draft…", callback_data: "noop" }],
  ]).catch(() => {});

  try {
    const { draftText, provider } = await generateEmailDraft({
      sender: email.sender,
      subject: email.subject,
      summary: email.summary,
      cleanBody: email.clean_body ?? email.summary ?? "",
    });

    const draftsBox = await saveEmailToImapDrafts({
      to: email.sender,
      subject: email.subject,
      body: draftText,
      inReplyTo: email.email_id,
      threadId: email.thread_id,
    });

    markEmailDrafted(shortId, draftText, provider);

    await tgCall("sendMessage", {
      chat_id: chatId,
      parse_mode: "HTML",
      reply_to_message_id: messageId,
      text: [
        `📝 <b>Draft saved to ${esc(draftsBox)}</b> <i>(${esc(provider)})</i>`,
        `<b>To:</b> ${esc(email.sender)}`,
        `<b>Re:</b> ${esc(email.subject)}`,
        "",
        `<pre>${esc(draftText.slice(0, 3200))}</pre>`,
      ].join("\n"),
    });

    await setButtons(chatId, messageId, [
      [
        { text: "✅ Draft Saved", callback_data: "noop" },
        { text: "🔄 Redraft", callback_data: `draft:${shortId}` },
      ],
    ]);
  } catch (err) {
    logger.error("Failed to create draft", err);
    await setButtons(chatId, messageId, [
      [{ text: "❌ Failed — Retry Draft", callback_data: `draft:${shortId}` }],
    ]).catch(() => {});
  } finally {
    inFlight.delete(shortId);
  }
}

async function pollLoop(): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required");
  }

  runMigrations();
  logger.info("Telegram Draft Bot listening (long-polling)...");

  let offset = 0;
  let running = true;

  const stop = () => {
    running = false;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (running) {
    try {
      const updates = await tgCall<TelegramUpdate[]>("getUpdates", {
        offset,
        timeout: 30,
        allowed_updates: ["callback_query"],
      });

      for (const update of updates) {
        offset = update.update_id + 1;
        if (update.callback_query) {
          void handleCallback(update.callback_query).catch((err) =>
            logger.error("Callback handler error:", err),
          );
        }
      }
    } catch (err) {
      if (!running) break;
      const cause =
        err instanceof Error && "cause" in err && err.cause
          ? ` (${String((err.cause as { code?: string }).code ?? err.cause)})`
          : "";
      logger.warn(
        `Polling error, retrying in 3s: ${err instanceof Error ? err.message : err}${cause}`,
      );
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  closeDB();
}

pollLoop().catch((err) => {
  logger.error("Bot crashed:", err);
  closeDB();
  process.exit(1);
});
