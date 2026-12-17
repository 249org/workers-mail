import { htmlToText, textToHtml } from "./mail/compose-html";

/*
 * Signatures are written in the rich editor, so they are HTML: formatting, links, a
 * logo. The limit is in characters of that HTML, generous enough for a small picture.
 */
export const MAX_SIGNATURE_CHARS = 300_000;

export type SignaturePrefs = {
  readonly version: 3;
  enabled: boolean;
  includeOnNew: boolean;
  includeOnReplies: boolean;
  includeOnForwards: boolean;
  /** The default signature. */
  html: string;
  /** A mailbox's own signature. An empty string means that mailbox sends none. */
  byMailbox: Record<string, string>;
};

export const DEFAULT_SIGNATURE: SignaturePrefs = {
  version: 3,
  enabled: true,
  includeOnNew: true,
  includeOnReplies: true,
  includeOnForwards: true,
  html: "",
  byMailbox: {},
};

export class SignatureTooLargeError extends Error {
  constructor() {
    super("That signature is too large. Use a smaller picture.");
    this.name = "SignatureTooLargeError";
  }
}

/*
 * Signatures saved before version 2 were plain text. They are read as the HTML they
 * would have become, so nobody loses theirs to the change.
 *
 * Until version 3 replies and forwards went unsigned unless asked, and every save wrote
 * that down, so an older "no" is the old default rather than a choice: it reads as yes.
 */
export function parseSignature(value: unknown): SignaturePrefs {
  if (!value || typeof value !== "object") return { ...DEFAULT_SIGNATURE, byMailbox: {} };
  const record = value as Record<string, unknown>;
  const version = typeof record.version === "number" ? record.version : 1;
  const rich = version >= 2;
  const chosen = version >= 3;
  const read = (entry: unknown) => (rich ? cleanSignatureHtml(entry) : fromText(entry));
  return {
    version: 3,
    enabled: record.enabled !== false,
    includeOnNew: record.includeOnNew !== false,
    includeOnReplies: !chosen || record.includeOnReplies !== false,
    includeOnForwards: !chosen || record.includeOnForwards !== false,
    html: read(rich ? record.html : record.text),
    byMailbox: parseByMailbox(record.byMailbox, read),
  };
}

function fromText(value: unknown): string {
  if (typeof value !== "string") return "";
  return textToHtml(value.replace(/\r\n/g, "\n").replace(/\0/g, "").trim());
}

export function cleanSignatureHtml(value: unknown): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/\0/g, "");
  if (cleaned.length > MAX_SIGNATURE_CHARS) throw new SignatureTooLargeError();
  return isBlank(cleaned) ? "" : cleaned;
}

/** True when a signature would add nothing: no words and no picture. */
export function isBlank(html: string): boolean {
  return !htmlToText(html).trim() && !/<img\b/i.test(html);
}

/**
 * The sign-off for one mailbox. A mailbox present in `byMailbox` has been given an
 * explicit choice and keeps it even when blank, so a signature written for one
 * identity does not follow mail sent from an unrelated account.
 */
export function signatureHtml(prefs: SignaturePrefs, mailboxId: string): string {
  if (!prefs.enabled) return "";
  if (Object.prototype.hasOwnProperty.call(prefs.byMailbox, mailboxId)) {
    return prefs.byMailbox[mailboxId] ?? "";
  }
  return prefs.html;
}

/** The same sign-off as plain text, for a message written without formatting. */
export function signatureText(prefs: SignaturePrefs, mailboxId: string): string {
  return htmlToText(signatureHtml(prefs, mailboxId));
}

/** How a mailbox resolves its signature, for the settings control. */
export type MailboxSignatureMode = "default" | "custom" | "none";

export function mailboxSignatureMode(
  prefs: SignaturePrefs,
  mailboxId: string,
): MailboxSignatureMode {
  if (!Object.prototype.hasOwnProperty.call(prefs.byMailbox, mailboxId)) return "default";
  return isBlank(prefs.byMailbox[mailboxId] ?? "") ? "none" : "custom";
}

export function shouldIncludeSignature(
  prefs: SignaturePrefs,
  mode: "compose" | "reply" | "replyAll" | "forward" | undefined,
): boolean {
  if (!prefs.enabled) return false;
  if (mode === "forward") return prefs.includeOnForwards;
  if (mode === "reply" || mode === "replyAll") return prefs.includeOnReplies;
  return prefs.includeOnNew;
}

/**
 * Puts a plain-text sign-off below what has been written and above any quoted reply,
 * with a blank line before it and no `-- ` line. `previous` is whatever signature was
 * put in before, so changing mailbox swaps one sign-off for the other instead of
 * stacking them; an empty `signature` takes it out.
 */
export function applySignature(body: string, signature: string, previous = ""): string {
  let rest = body;
  const old = previous.trim();
  if (old) {
    const at = rest.lastIndexOf(old);
    if (at !== -1) rest = `${rest.slice(0, at).replace(/\s+$/, "")}${rest.slice(at + old.length)}`;
  }

  const quoteAt = findQuoteIndex(rest);
  const before = (quoteAt === -1 ? rest : rest.slice(0, quoteAt)).replace(/\s+$/, "");
  const after = quoteAt === -1 ? "" : rest.slice(quoteAt);
  const sign = signature.trim();
  // A blank line above the sign-off is where the message is written.
  const signed = sign ? `${before}\n\n${sign}` : before;
  if (!after) return signed;
  return `${signed}${after.startsWith("\n") ? after : `\n${after}`}`;
}

function parseByMailbox(value: unknown, read: (entry: unknown) => string): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!id || id.length > 80) continue;
    // An empty entry is kept: it means "no signature for this mailbox", which is a
    // different answer from having no entry at all.
    if (typeof entry !== "string") continue;
    out[id] = read(entry);
  }
  return out;
}

function findQuoteIndex(text: string): number {
  return text.match(/\n\nOn .+ wrote:\n>/)?.index ?? -1;
}
