import type { BodyFormat, Quote } from "./compose-html";

/*
 * The index row keeps what the Drafts list shows: recipients, subject, a snippet. What it
 * takes to carry on writing — the formatted body, the format, Bcc, the thread it answers —
 * is kept beside it in R2, under the draft's own id.
 */
export type SavedDraft = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  html?: string;
  format: BodyFormat;
  inReplyTo?: string;
  references?: string[];
  threadId?: string;
  quote?: Quote;
};

/** Drafts larger than this are not kept; mail has a 15 MB ceiling anyway. */
export const MAX_DRAFT_BYTES = 20 * 1024 * 1024;

export function draftKey(mailboxId: string, draftId: string): string {
  return `drafts/${mailboxId}/${draftId}.json`;
}

function text(value: unknown, max = 100_000): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export function readSavedDraft(value: unknown): SavedDraft {
  const record =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const format =
    record.format === "rich" || record.format === "html"
      ? record.format
      : "text";
  const references = Array.isArray(record.references)
    ? record.references
        .filter((entry): entry is string => typeof entry === "string")
        .slice(0, 50)
    : undefined;
  return {
    to: text(record.to, 10_000),
    cc: text(record.cc, 10_000),
    bcc: text(record.bcc, 10_000),
    subject: text(record.subject, 1_000),
    text: text(record.text, MAX_DRAFT_BYTES),
    html:
      typeof record.html === "string"
        ? record.html.slice(0, MAX_DRAFT_BYTES)
        : undefined,
    format,
    inReplyTo:
      typeof record.inReplyTo === "string" ? record.inReplyTo : undefined,
    references: references?.length ? references : undefined,
    threadId: typeof record.threadId === "string" ? record.threadId : undefined,
    quote: readQuote(record.quote),
  };
}

function readQuote(value: unknown): Quote | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { header, text: body } = value as Record<string, unknown>;
  if (typeof header !== "string" || typeof body !== "string") return undefined;
  return {
    header: header.slice(0, 1_000),
    text: body.slice(0, MAX_DRAFT_BYTES),
  };
}
