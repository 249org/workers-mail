import { describe, expect, it } from "vitest";
import {
  applySignature,
  DEFAULT_SIGNATURE,
  MAX_SIGNATURE_CHARS,
  parseSignature,
  shouldIncludeSignature,
  signatureHtml,
  signatureText,
  mailboxSignatureMode,
  SignatureTooLargeError,
} from "@/lib/signature";

describe("parseSignature", () => {
  it("defaults to on for new mail, replies and forwards", () => {
    expect(parseSignature(null)).toEqual({ ...DEFAULT_SIGNATURE, byMailbox: {} });
    expect(DEFAULT_SIGNATURE.includeOnReplies && DEFAULT_SIGNATURE.includeOnForwards).toBe(true);
    expect(parseSignature({ enabled: false, includeOnReplies: true }).enabled).toBe(false);
    expect(parseSignature({ includeOnReplies: true }).includeOnReplies).toBe(true);
    expect(parseSignature({ includeOnForwards: true }).includeOnForwards).toBe(true);
  });

  it("reads a plain-text signature saved by an earlier build as HTML", () => {
    const prefs = parseSignature({ text: "Best,\r\nAyman", byMailbox: { work: "Ops" } });
    expect(prefs.version).toBe(3);
    expect(prefs.html).toContain("Best,");
    expect(prefs.html).toContain("Ayman");
    expect(signatureText(prefs, "home")).toBe("Best,\nAyman");
    expect(signatureText(prefs, "work")).toBe("Ops");
  });

  it("signs replies when an earlier build had saved its old default", () => {
    const old = parseSignature({ version: 2, includeOnReplies: false, includeOnForwards: false });
    expect(old.includeOnReplies && old.includeOnForwards).toBe(true);
    const chosen = parseSignature({ version: 3, includeOnReplies: false, includeOnForwards: true });
    expect(chosen.includeOnReplies).toBe(false);
    expect(chosen.includeOnForwards).toBe(true);
  });

  it("keeps rich signatures as they are", () => {
    const html = '<p><strong>Ayman</strong> · <a href="https://example.com">example.com</a></p>';
    expect(parseSignature({ version: 2, html }).html).toBe(html);
  });

  it("keeps a blank mailbox entry as an explicit none", () => {
    expect(parseSignature({ byMailbox: { "mb-1": "  " } }).byMailbox).toEqual({ "mb-1": "" });
    expect(parseSignature({ version: 2, byMailbox: { "mb-1": "<p></p>" } }).byMailbox).toEqual({ "mb-1": "" });
  });

  it("refuses a signature too large to keep", () => {
    expect(() => parseSignature({ version: 2, html: "x".repeat(MAX_SIGNATURE_CHARS + 1) })).toThrow(
      SignatureTooLargeError,
    );
  });

  it("counts a picture alone as a signature", () => {
    const html = '<p><img src="https://example.com/logo.png"></p>';
    expect(parseSignature({ version: 2, html }).html).toBe(html);
  });
});

describe("shouldIncludeSignature", () => {
  it("maps compose modes onto the include flags", () => {
    const prefs = parseSignature({ version: 3, includeOnNew: true, includeOnReplies: false, includeOnForwards: true });
    expect(shouldIncludeSignature(prefs, "compose")).toBe(true);
    expect(shouldIncludeSignature(prefs, undefined)).toBe(true);
    expect(shouldIncludeSignature(prefs, "reply")).toBe(false);
    expect(shouldIncludeSignature(prefs, "replyAll")).toBe(false);
    expect(shouldIncludeSignature(prefs, "forward")).toBe(true);
    expect(shouldIncludeSignature({ ...prefs, enabled: false }, "compose")).toBe(false);
  });
});

describe("applySignature", () => {
  it("adds the sign-off below a blank line, with no dashes", () => {
    expect(applySignature("", "Best,\nAyman")).toBe("\n\nBest,\nAyman");
    expect(applySignature("Hello", "Ayman")).toBe("Hello\n\nAyman");
    expect(applySignature("Hello", "Ayman")).not.toContain("--");
  });

  it("swaps the previous sign-off instead of stacking them", () => {
    expect(applySignature("Hello\n\nOld", "New", "Old")).toBe("Hello\n\nNew");
    expect(applySignature("Hello\n\nOld", "", "Old")).toBe("Hello");
  });

  it("sits above a quoted reply", () => {
    const quoted = "\n\nOn Tue, Jane wrote:\n> hi";
    expect(applySignature(`Thanks${quoted}`, "Ayman")).toBe("Thanks\n\nAyman\n\nOn Tue, Jane wrote:\n> hi");
    expect(applySignature(`Thanks\n\nOld${quoted}`, "New", "Old")).toBe(
      "Thanks\n\nNew\n\nOn Tue, Jane wrote:\n> hi",
    );
  });
});

describe("per-mailbox signatures", () => {
  const prefs = parseSignature({
    version: 2,
    enabled: true,
    html: "<p>Regards,<br>Ayman<br>MENA Speakers</p>",
    byMailbox: { mbx_gmail: "<p>Ayman</p>", mbx_quiet: "" },
  });

  it("uses a mailbox's own signature", () => {
    expect(signatureHtml(prefs, "mbx_gmail")).toBe("<p>Ayman</p>");
    expect(signatureText(prefs, "mbx_gmail")).toBe("Ayman");
  });

  it("falls back to the default for a mailbox with no entry", () => {
    expect(signatureText(prefs, "mbx_other")).toContain("MENA Speakers");
  });

  it("sends nothing for a mailbox set to none", () => {
    expect(signatureHtml(prefs, "mbx_quiet")).toBe("");
  });

  it("respects the master switch", () => {
    expect(signatureHtml({ ...prefs, enabled: false }, "mbx_gmail")).toBe("");
  });

  it("reports the mode each mailbox is in", () => {
    expect(mailboxSignatureMode(prefs, "mbx_gmail")).toBe("custom");
    expect(mailboxSignatureMode(prefs, "mbx_quiet")).toBe("none");
    expect(mailboxSignatureMode(prefs, "mbx_other")).toBe("default");
  });

  it("survives a round trip through storage", () => {
    const again = parseSignature(JSON.parse(JSON.stringify(prefs)));
    expect(again).toEqual(prefs);
  });

  it("swaps the plain-text block when the From mailbox changes", () => {
    const first = signatureText(prefs, "mbx_other");
    const body = applySignature("Hi there", first);
    const swapped = applySignature(body, signatureText(prefs, "mbx_gmail"), first);
    expect(swapped).toBe("Hi there\n\nAyman");
  });
});
