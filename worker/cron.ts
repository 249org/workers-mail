import { eq } from "drizzle-orm";
import { createDb } from "@/lib/db";
import { mailboxes } from "@/lib/db/schema";
import { retryOutbox } from "@/lib/mail/outbox";
import { withTimeout } from "@/lib/timeout";

const POKE_TIMEOUT_MS = 20_000;
const CONCURRENCY = 4;

/**
 * Nudges every external IMAP mailbox on a schedule. Each poke is bounded and run in
 * bounded parallel so one unreachable host cannot consume the whole cron invocation.
 */
export async function pollExternalMailboxes(env: CloudflareEnv): Promise<void> {
  const db = createDb(env.DB);
  const rows = await db
    .select({ id: mailboxes.id, backfillComplete: mailboxes.backfillComplete })
    .from(mailboxes)
    .where(eq(mailboxes.type, "external_imap"));

  for (let index = 0; index < rows.length; index += CONCURRENCY) {
    const slice = rows.slice(index, index + CONCURRENCY);
    await Promise.all(
      slice.map(async (mailbox) => {
        const stub = env.MAILBOX.get(env.MAILBOX.idFromName(mailbox.id));
        try {
          await withTimeout(
            stub.poke({
              backfill: !mailbox.backfillComplete,
              mailboxId: mailbox.id,
            }),
            POKE_TIMEOUT_MS,
          );
        } catch (error) {
          console.warn("scheduled poke failed", {
            mailboxId: mailbox.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }),
    );
  }
}

/** Tries again whatever a mail server asked to send later, and tells open windows how it went. */
export async function retryQueuedMail(env: CloudflareEnv): Promise<void> {
  const db = createDb(env.DB);
  const results = await retryOutbox(
    { db, bucket: env.MAIL_BUCKET, email: env.EMAIL, env },
    async (id) => {
      const [row] = await db
        .select()
        .from(mailboxes)
        .where(eq(mailboxes.id, id))
        .limit(1);
      return row ?? null;
    },
  );

  for (const { entry, outcome } of results) {
    if (outcome.status === "waiting") continue;
    const stub = env.MAILBOX.get(env.MAILBOX.idFromName(entry.mailboxId));
    const messageId =
      outcome.status === "sent" ? outcome.storedMessageId : outcome.noticeId;
    if (messageId)
      await stub.notify({ type: "sent", messageId }).catch(() => undefined);
    if (outcome.status !== "sent") continue;
    await Promise.all(
      outcome.localDeliveries.map((delivery) =>
        env.MAILBOX.get(env.MAILBOX.idFromName(delivery.mailboxId))
          .notify({
            type: "new",
            messageId: delivery.messageId,
            folderId: delivery.folderId,
            subject: delivery.subject,
            from: delivery.from,
          })
          .catch(() => undefined),
      ),
    );
  }
}
