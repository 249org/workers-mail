import { and, eq } from "drizzle-orm";
import { messages } from "@/lib/db/schema";
import { newId } from "@/lib/ids";
import { SmtpRefusedError } from "@/lib/transport/smtp";
import { buildRawMessage, generateMessageId } from "./build";
import { domainOf } from "./address";
import { draftKey } from "./drafts";
import { folderByRole, type Mailbox } from "./mailboxes";
import { parseMime } from "./mime";
import { storeMessage } from "./store";
import {
  afterDelivery,
  deliverBySmtp,
  describe,
  logDelivery,
  type Envelope,
  type LocalDelivery,
  type SendDeps,
} from "./send";

/*
 * Mail a server asked to send later. Real mail servers keep trying for days; this keeps
 * trying for a day, on the five-minute schedule, waiting longer between attempts. The
 * message is kept in R2 beside a small record of where it is going and how it has gone.
 */
const PREFIX = "outbox/";
const GIVE_UP_AFTER_S = 24 * 60 * 60;
const MAX_WAIT_S = 60 * 60;

export type QueuedSend = {
  id: string;
  mailboxId: string;
  envelope: Envelope;
  attempts: number;
  firstAt: number;
  nextAt: number;
  lastError: string;
};

function recordKey(entry: Pick<QueuedSend, "id" | "mailboxId">): string {
  return `${PREFIX}${entry.mailboxId}/${entry.id}.json`;
}

function rawKey(entry: Pick<QueuedSend, "id" | "mailboxId">): string {
  return `${PREFIX}${entry.mailboxId}/${entry.id}.eml`;
}

/** Minutes until the next try: five, then ten, twenty, forty, then hourly. */
export function nextAttemptAt(now: number, attempts: number): number {
  return now + Math.min(MAX_WAIT_S, 5 * 60 * 2 ** Math.max(0, attempts - 1));
}

export async function queueForRetry(
  deps: SendDeps,
  mailbox: Mailbox,
  envelope: Envelope,
  raw: Uint8Array,
  error: string,
  draftId?: string,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const entry: QueuedSend = {
    id: newId("out"),
    mailboxId: mailbox.id,
    envelope,
    attempts: 1,
    firstAt: now,
    nextAt: nextAttemptAt(now, 1),
    lastError: error,
  };
  await deps.bucket.put(rawKey(entry), raw);
  await deps.bucket.put(recordKey(entry), JSON.stringify(entry), {
    httpMetadata: { contentType: "application/json" },
  });
  // The draft goes now, so it cannot be sent a second time while this one waits.
  if (draftId) await removeDraft(deps, mailbox.id, draftId);
}

async function removeDraft(
  deps: SendDeps,
  mailboxId: string,
  draftId: string,
): Promise<void> {
  await deps.db
    .delete(messages)
    .where(
      and(
        eq(messages.id, draftId),
        eq(messages.mailboxId, mailboxId),
        eq(messages.draft, true),
      ),
    );
  await deps.bucket.delete(draftKey(mailboxId, draftId));
}

export type RetryOutcome =
  | { status: "waiting" }
  | {
      status: "sent";
      storedMessageId: string | null;
      localDeliveries: LocalDelivery[];
    }
  | { status: "failed"; noticeId: string | null };

/** Tries every queued message that is due. */
export async function retryOutbox(
  deps: SendDeps,
  findMailbox: (id: string) => Promise<Mailbox | null>,
  now = Math.floor(Date.now() / 1000),
): Promise<Array<{ entry: QueuedSend; outcome: RetryOutcome }>> {
  const results: Array<{ entry: QueuedSend; outcome: RetryOutcome }> = [];
  let cursor: string | undefined;
  do {
    const page = await deps.bucket.list({ prefix: PREFIX, cursor });
    for (const object of page.objects) {
      if (!object.key.endsWith(".json")) continue;
      const entry = (await (
        await deps.bucket.get(object.key)
      )
        ?.json()
        .catch(() => null)) as QueuedSend | null;
      if (!entry || entry.nextAt > now) continue;
      const mailbox = await findMailbox(entry.mailboxId);
      if (!mailbox) {
        await forget(deps, entry);
        continue;
      }
      results.push({
        entry,
        outcome: await retryOne(deps, mailbox, entry, now),
      });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return results;
}

async function retryOne(
  deps: SendDeps,
  mailbox: Mailbox,
  entry: QueuedSend,
  now: number,
): Promise<RetryOutcome> {
  const object = await deps.bucket.get(rawKey(entry));
  if (!object) {
    await forget(deps, entry);
    return { status: "waiting" };
  }
  const raw = new Uint8Array(await object.arrayBuffer());
  const recipients = [
    ...entry.envelope.to,
    ...(entry.envelope.cc ?? []),
    ...(entry.envelope.bcc ?? []),
  ].map((address) => ({ address }));

  try {
    // The schedule does the waiting here, so each run makes one attempt.
    await deliverBySmtp(deps, mailbox, entry.envelope, raw, []);
  } catch (error) {
    const temporary = !(error instanceof SmtpRefusedError) || error.temporary;
    if (temporary && now - entry.firstAt < GIVE_UP_AFTER_S) {
      const next = {
        ...entry,
        attempts: entry.attempts + 1,
        nextAt: nextAttemptAt(now, entry.attempts + 1),
        lastError: describe(error),
      };
      await deps.bucket.put(recordKey(entry), JSON.stringify(next), {
        httpMetadata: { contentType: "application/json" },
      });
      return { status: "waiting" };
    }
    await logDelivery(
      deps.db,
      mailbox.id,
      recipients,
      "smtp",
      "failed",
      describe(error),
    );
    const noticeId = await giveBack(deps, mailbox, entry, raw, describe(error));
    await forget(deps, entry);
    return { status: "failed", noticeId };
  }

  await forget(deps, entry);
  await logDelivery(deps.db, mailbox.id, recipients, "smtp", "sent");
  return {
    status: "sent",
    ...(await afterDelivery(deps, mailbox, raw, recipients)),
  };
}

async function forget(deps: SendDeps, entry: QueuedSend): Promise<void> {
  await deps.bucket.delete([recordKey(entry), rawKey(entry)]);
}

/*
 * It could not be sent. The message goes back to Drafts to fix and send again, and a
 * note in the inbox says what the server said, so nobody believes it went.
 */
async function giveBack(
  deps: SendDeps,
  mailbox: Mailbox,
  entry: QueuedSend,
  raw: Uint8Array,
  reason: string,
): Promise<string | null> {
  const parsed = await parseMime(raw);
  const drafts = await folderByRole(deps.db, mailbox.id, "drafts");
  if (drafts) {
    await storeMessage(
      deps.db,
      deps.bucket,
      { ...parsed, messageId: undefined },
      {
        mailboxId: mailbox.id,
        folderId: drafts.id,
        ownerId: mailbox.ownerId,
        raw,
        size: raw.byteLength,
        seen: true,
        draft: true,
      },
    );
  }

  const inbox = await folderByRole(deps.db, mailbox.id, "inbox");
  if (!inbox) return null;
  const recipients = [
    ...entry.envelope.to,
    ...(entry.envelope.cc ?? []),
    ...(entry.envelope.bcc ?? []),
  ];
  const notice = buildRawMessage({
    from: { name: "Workers Mail", address: mailbox.address },
    to: [{ address: mailbox.address }],
    subject: `Not delivered: ${entry.envelope.subject || "(no subject)"}`,
    text: [
      `Your message "${entry.envelope.subject || "(no subject)"}" to ${recipients.join(", ")} could not be delivered.`,
      "",
      `The mail server said: ${reason}`,
      "",
      "It is back in Drafts. Check the addresses, then send it again.",
    ].join("\n"),
    messageId: generateMessageId(domainOf(mailbox.address)),
  });
  const bytes = new TextEncoder().encode(notice);
  const stored = await storeMessage(
    deps.db,
    deps.bucket,
    await parseMime(bytes),
    {
      mailboxId: mailbox.id,
      folderId: inbox.id,
      ownerId: mailbox.ownerId,
      raw: bytes,
      size: bytes.byteLength,
      seen: false,
    },
  );
  return stored.id;
}
