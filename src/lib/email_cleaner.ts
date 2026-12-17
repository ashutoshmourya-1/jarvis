import * as cheerio from "cheerio";
import { NodeHtmlMarkdown } from "node-html-markdown";
import EmailReplyParser from "email-reply-parser";
import { CleanedEmailSchema, FetchedEmailSchema } from "@schema/email";
import { InferZodType } from "@lib/infer_zod_schema";


const MAX_CLEAN_CHARS = 4000; // ~1,000 tokens safety cap for $0 free LLM tiers
const nhm = new NodeHtmlMarkdown();
const reply_parser = new EmailReplyParser();

function extract_unsubscribe_url($: cheerio.CheerioAPI): string | null {
  let found: string | null = null;

  $("a").each((_, el) => {
    if (found) return;
    const href = ($(el).attr("href") || "").trim();
    const text = $(el).text().trim().toLowerCase();

    const looks_like_unsubscribe =
      text.includes("unsubscribe") ||
      text.includes("opt out") ||
      text.includes("opt-out") ||
      href.toLowerCase().includes("unsubscribe");

    const is_safe_url =
      href.startsWith("https://") ||
      href.startsWith("http://") ||
      href.startsWith("mailto:");

    if (looks_like_unsubscribe && is_safe_url) {
      found = href;
    }
  });

  return found;
}

function html_to_clean_markdown(html: string): {
  markdown: string;
  unsubscribe_url: string | null;
} {
  const $ = cheerio.load(html);
  const unsubscribe_url = extract_unsubscribe_url($);

  $("script, style, head, noscript, title, meta, link, svg, iframe").remove();
  $('[style*="display:none"], [style*="display: none"], [hidden]').remove();
  $(
    'img[width="1"], img[height="1"], img[width="0"], img[height="0"]',
  ).remove();

  const html_without_invisible = $("body").html() || $.html();

  $(
    ".gmail_quote, blockquote.gmail_quote, .gmail_extra, #divRplyFwdMsg, #appendonsend, .yahoo_quoted, .OutlookMessageHeader",
  ).remove();

  const stripped_html = $("body").html() || $.html();
  const text_remaining = $("body").text().trim();

  const target_html =
    text_remaining.length > 0 ? stripped_html : html_without_invisible;
  const markdown = nhm.translate(target_html);

  return { markdown, unsubscribe_url };
}

function normalize_whitespace(text: string): string {
  return text
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "") // strip hidden zero-width chars
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function clean_email(
  email: InferZodType<typeof FetchedEmailSchema>,
): InferZodType<typeof CleanedEmailSchema> {
  const raw_source = email.html_body ?? email.text_body;
  const original_char_count = raw_source.length;

  let working_text = email.text_body;
  let unsubscribe_url: string | null = null;

  if (email.html_body && email.html_body.trim().length > 0) {
    const converted = html_to_clean_markdown(email.html_body);
    working_text = converted.markdown;
    unsubscribe_url = converted.unsubscribe_url;
  }

  const visible_only = reply_parser.read(working_text).getVisibleText().trim();
  const after_reply_strip =
    visible_only.length > 0 ? visible_only : working_text.trim();

  let clean_body = normalize_whitespace(after_reply_strip);

  if (clean_body.length === 0 && email.text_body.trim().length > 0) {
    const fallback_visible = reply_parser
      .read(email.text_body)
      .getVisibleText()
      .trim();
    clean_body = normalize_whitespace(
      fallback_visible.length > 0 ? fallback_visible : email.text_body,
    );
  }

  let was_truncated = false;
  if (clean_body.length > MAX_CLEAN_CHARS) {
    clean_body = `${clean_body.slice(0, MAX_CLEAN_CHARS).trim()}\n\n...[truncated]`;
    was_truncated = true;
  }

  const cleaned_char_count = clean_body.length;
  const saved_percent =
    original_char_count > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              ((original_char_count - cleaned_char_count) / original_char_count) *
                100,
            ),
          ),
        )
      : 0;

  return CleanedEmailSchema.parse({
    ...email,
    clean_body,
    unsubscribe_url,
    original_char_count,
    cleaned_char_count,
    saved_percent,
    was_truncated,
  });
}
