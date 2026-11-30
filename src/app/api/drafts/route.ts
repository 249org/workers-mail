import { and, eq } from "drizzle-orm";
import { ApiError, authenticate, errorResponse, readJson } from "@/lib/auth/api";
import { env as cloudflareEnv } from "@/lib/env";
import { messages } from "@/lib/db/schema";
import { newId } from "@/lib/ids";
import { formatAddressList, parseAddressList } from "@/lib/mail/address";
import { draftKey, readSavedDraft, type SavedDraft } from "@/lib/mail/drafts";
import { buildSnippet, parseMime, stripHtml } from "@/lib/mail/mime";
import { folderByRole, getOwnedMailbox } from "@/lib/mail/mailboxes";
import { getMessage } from "@/lib/mail/queries";

type DraftBody = Partial<SavedDraft> & {
  id?: string;
  mailboxId?: string;
  /** The words of the message, for the snippet in the Drafts list. */
  snippet?: string;
};

export async function GET(request: Request): Promise<Response> {
  try {
    const { user, db, env } = await authenticate(request, cloudflareEnv());
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    const mailboxId = url.searchParams.get("mailbox");
    if (!id || !mailboxId) throw new ApiError(400, "id and mailbox are required");
    if (!(await getOwnedMailbox(db, user.id, mailboxId))) {
      throw new ApiError(404, "Mailbox not found");
    }

    const detail = await getMessage(db, mailboxId, id);
    if (!detail) throw new ApiError(404, "Draft not found");

    const saved = await env.MAIL_BUCKET.get(draftKey(mailboxId, id));
    if (saved) {
      const draft = readSavedDraft(await saved.json().catch(() => null));
      return Response.json({ draft: { ...draft, threadId: draft.threadId ?? detail.threadId } });
    }

    // A draft written in another client, or before drafts kept their body: the stored
    // message is read back as the starting point.
    let text = detail.snippet;
    let html: string | undefined;
    if (detail.rawKey) {
      const object = await env.MAIL_BUCKET.get(detail.rawKey);
      if (object) {
        const parsed = await parseMime(await object.arrayBuffer());
        html = parsed.html?.trim() ? parsed.html : undefined;
        text = parsed.text || stripHtml(parsed.html ?? "");
      }
    }

    const draft: SavedDraft = {
      to: formatAddressList(detail.to),
      cc: formatAddressList(detail.cc),
      bcc: "",
      subject: detail.subject,
      text,
      html,
      format: html ? "html" : "text",
      inReplyTo: detail.inReplyTo ?? undefined,
      threadId: detail.threadId,
    };
    return Response.json({ draft });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const { user, db, env } = await authenticate(request, cloudflareEnv());
    const body = await readJson<DraftBody>(request);
    if (!body.mailboxId) throw new ApiError(400, "mailboxId is required");

    const mailbox = await getOwnedMailbox(db, user.id, body.mailboxId);
    if (!mailbox) throw new ApiError(404, "Mailbox not found");

    const drafts = await folderByRole(db, mailbox.id, "drafts");
    if (!drafts) throw new ApiError(409, "This mailbox has no drafts folder");

    const saved = readSavedDraft(body);
    const now = Math.floor(Date.now() / 1000);
    const values = {
      subject: saved.subject.trim(),
      toAddresses: parseAddressList(saved.to),
      ccAddresses: parseAddressList(saved.cc),
      snippet: buildSnippet(body.snippet ?? saved.text),
      sentAt: now,
      inReplyTo: saved.inReplyTo ?? null,
    };

    let id = body.id;
    if (id) {
      const updated = await db
        .update(messages)
        .set(values)
        .where(and(eq(messages.id, id), eq(messages.mailboxId, mailbox.id), eq(messages.draft, true)))
        .returning({ id: messages.id });
      // Sent or deleted elsewhere since it was opened: it is kept as a new draft.
      if (updated.length === 0) id = undefined;
    }

    if (!id) {
      id = newId("msg");
      await db.insert(messages).values({
        ...values,
        id,
        mailboxId: mailbox.id,
        folderId: drafts.id,
        threadId: saved.threadId ?? newId("thr"),
        fromAddress: mailbox.address,
        fromName: mailbox.displayName,
        receivedAt: now,
        seen: true,
        draft: true,
      });
    }

    await env.MAIL_BUCKET.put(draftKey(mailbox.id, id), JSON.stringify(saved), {
      httpMetadata: { contentType: "application/json" },
    });
    return Response.json({ id });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const { user, db, env } = await authenticate(request, cloudflareEnv());
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    const mailboxId = url.searchParams.get("mailbox");
    if (!id || !mailboxId) throw new ApiError(400, "id and mailbox are required");
    if (!(await getOwnedMailbox(db, user.id, mailboxId))) {
      throw new ApiError(404, "Mailbox not found");
    }

    const removed = await db
      .delete(messages)
      .where(and(eq(messages.id, id), eq(messages.mailboxId, mailboxId), eq(messages.draft, true)))
      .returning({ id: messages.id });
    if (removed.length > 0) await env.MAIL_BUCKET.delete(draftKey(mailboxId, id));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
