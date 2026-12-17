import type { CoreSocket } from "edgeport/core";
import { type MailAuth, type SmtpCredentials } from "./credentials";
import { openSmtp } from "./oauth-connect";

export type SmtpSendInput = {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  raw: Uint8Array;
};

export type Refusal = { address: string; code: number; text: string };

/**
 * The server would not take the message. `temporary` means it said to try again later,
 * as one.com does while it checks an address it has not seen before; nothing was sent,
 * so trying again cannot deliver it twice.
 */
export class SmtpRefusedError extends Error {
  constructor(
    message: string,
    readonly temporary: boolean,
    readonly refused: Refusal[] = [],
  ) {
    super(message);
    this.name = "SmtpRefusedError";
  }
}

/*
 * Some servers answer 5xx while an address is still being checked, or when they are
 * busy, though the same address goes through minutes later. The wording gives it away.
 */
const SOUNDS_TEMPORARY =
  /unverified|verification|verify|try again|temporar|greylist|graylist|rate limit|too many|throttl|later|timed? ?out|busy|unavailable/i;

export function isTemporary(code: number, text: string): boolean {
  if (code >= 400 && code < 500) return true;
  return SOUNDS_TEMPORARY.test(text);
}

type Transcript = {
  command: string;
  lines: string[];
  refused: Refusal[];
  accepted: number;
  /** Set once the message itself has been handed over; past that, a retry could send it twice. */
  bodySent: boolean;
};

/*
 * The SMTP library keeps the server's answer to each recipient to itself and sends to
 * whoever was accepted. Watching the conversation gives the reasons, and stopping at
 * DATA unless everyone was accepted keeps a message from reaching half its recipients.
 */
export function watchSmtp(socket: CoreSocket, log: Transcript): CoreSocket {
  const reader = socket.reader;
  const writer = socket.writer;
  return {
    reader: {
      readN: (n, timeoutMs) => reader.readN(n, timeoutMs),
      readUntil: (delim, max, timeoutMs) =>
        reader.readUntil(delim, max, timeoutMs),
      peek: (n, timeoutMs) => reader.peek(n, timeoutMs),
      cancel: () => reader.cancel(),
      readLine: async (timeoutMs) => {
        const line = await reader.readLine(timeoutMs);
        log.lines.push(line);
        if (line[3] !== "-") finishReply(log);
        return line;
      },
    },
    writer: {
      write: async (chunk) => {
        log.bodySent = true;
        await writer.write(chunk);
      },
      writeLine: async (line) => {
        if (line === "DATA" && log.refused.length > 0)
          throw refusalError(log.refused);
        log.command = line;
        log.lines = [];
        await writer.writeLine(line);
      },
      close: () => writer.close(),
    },
    closed: socket.closed,
    close: () => socket.close(),
    startTls: (opts) => watchSmtp(socket.startTls(opts), log),
    [Symbol.asyncDispose]: () => socket.close(),
  };
}

function finishReply(log: Transcript) {
  const recipient = /^RCPT TO:<(.*)>$/i.exec(log.command)?.[1];
  if (recipient === undefined) return;
  const code = Number(log.lines.at(-1)?.slice(0, 3));
  const text = log.lines
    .map((line) => line.slice(4))
    .join(" ")
    .trim();
  if (code === 250 || code === 251) log.accepted += 1;
  else log.refused.push({ address: recipient, code, text });
  log.command = "";
}

function refusalError(refused: Refusal[]): SmtpRefusedError {
  const temporary = refused.every((entry) =>
    isTemporary(entry.code, entry.text),
  );
  const detail = refused
    .map(
      (entry) => `${entry.address} (${entry.code} ${entry.text || "refused"})`,
    )
    .join("; ");
  return new SmtpRefusedError(
    temporary
      ? `The server asked to try again later for ${detail}`
      : `The server refused ${detail}`,
    temporary,
    refused,
  );
}

const REPLY_IN_ERROR = /SMTP (?:MAIL FROM|DATA|message) failed: (\d{3}) (.*)$/s;

/** One attempt: the message goes to everyone, or to nobody. */
async function sendOnce(
  credentials: MailAuth,
  input: SmtpSendInput,
): Promise<void> {
  const log: Transcript = {
    command: "",
    lines: [],
    refused: [],
    accepted: 0,
    bodySent: false,
  };
  let session;
  try {
    session = await openSmtp(credentials, (socket) => watchSmtp(socket, log));
  } catch (error) {
    throw asRefusal(error, log) ?? error;
  }
  try {
    await session.send({
      from: input.from,
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject: input.subject,
      raw: input.raw,
    });
  } catch (error) {
    if (log.refused.length > 0) throw refusalError(log.refused);
    throw asRefusal(error, log) ?? error;
  } finally {
    await session.close().catch(() => undefined);
  }
}

/*
 * Anything that fails before the message is handed over is safe to try again; a
 * connection that drops afterwards might have delivered it, so it is not retried.
 */
function asRefusal(error: unknown, log: Transcript): SmtpRefusedError | null {
  const message = error instanceof Error ? error.message : String(error);
  const reply = REPLY_IN_ERROR.exec(message);
  if (reply) {
    const code = Number(reply[1]);
    const text = (reply[2] ?? "").trim();
    return new SmtpRefusedError(
      `The server said ${code} ${text}`,
      isTemporary(code, text),
    );
  }
  if (/auth/i.test(error instanceof Error ? error.name + message : message))
    return null;
  if (log.bodySent) return null;
  return new SmtpRefusedError(
    `Could not reach the mail server: ${message}`,
    true,
  );
}

const RETRY_DELAYS_MS = [3_000, 7_000, 12_000, 18_000];

/**
 * Sends, waiting out a server that asks to try again: about forty seconds in all, which
 * covers an address check. What is still refused after that is left to the caller.
 */
export async function sendViaSmtp(
  credentials: MailAuth | SmtpCredentials,
  input: SmtpSendInput,
  delays: number[] = RETRY_DELAYS_MS,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const auth = withMechanism(credentials);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await sendOnce(auth, input);
      return;
    } catch (error) {
      const wait = delays[attempt];
      if (
        !(error instanceof SmtpRefusedError) ||
        !error.temporary ||
        wait === undefined
      )
        throw error;
      await sleep(wait);
    }
  }
}

export async function testSmtpConnection(
  credentials: MailAuth | SmtpCredentials,
): Promise<void> {
  const session = await openSmtp(withMechanism(credentials));
  await session.close();
}

function withMechanism(credentials: MailAuth | SmtpCredentials): MailAuth {
  if ("mechanism" in credentials) return credentials;
  return { ...credentials, mechanism: "password" };
}
