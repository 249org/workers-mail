import { describe, expect, it, vi } from "vitest";
import type { CoreSocket } from "edgeport/core";

/*
 * A scripted SMTP server: each RCPT is answered from a list per attempt, so a test can
 * have the server refuse an address and then take it, the way one.com does.
 */
type Script = { rcpt: Record<string, string>; dropAfterData?: boolean };
const attempts: Script[] = [];
const transcripts: string[][] = [];

function scriptedSocket(script: Script): CoreSocket {
  const pending: string[] = ["220 send.example ESMTP"];
  const said: string[] = [];
  transcripts.push(said);
  let inData = false;
  const answer = (line: string) => {
    said.push(line);
    const verb = line.slice(0, 4).toUpperCase();
    if (verb === "EHLO")
      pending.push("250-send.example", "250 AUTH PLAIN LOGIN");
    else if (verb === "AUTH") pending.push("235 ok");
    else if (verb === "MAIL") pending.push("250 ok");
    else if (verb === "RCPT") {
      const address = /<(.*)>/.exec(line)?.[1] ?? "";
      pending.push(script.rcpt[address] ?? "250 ok");
    } else if (verb === "DATA") {
      inData = true;
      pending.push("354 go ahead");
    } else if (verb === "QUIT") pending.push("221 bye");
  };
  const socket: CoreSocket = {
    reader: {
      readLine: async () => {
        const line = pending.shift();
        if (line === undefined) throw new Error("connection closed");
        return line;
      },
      readN: async () => new Uint8Array(),
      readUntil: async () => new Uint8Array(),
      peek: async () => new Uint8Array(),
      cancel: async () => undefined,
    },
    writer: {
      writeLine: async (line) => answer(line),
      write: async () => {
        if (!inData) return;
        inData = false;
        said.push("<message>");
        if (!script.dropAfterData) pending.push("250 queued as 1");
      },
      close: async () => undefined,
    },
    closed: Promise.resolve(),
    close: async () => undefined,
    startTls: () => socket,
    [Symbol.asyncDispose]: async () => undefined,
  };
  return socket;
}

vi.mock("@/lib/transport/oauth-connect", async () => {
  const { _sessionFromSocket } = await import("edgeport/smtp");
  return {
    openSmtp: async (
      _credentials: unknown,
      watch: (socket: CoreSocket) => CoreSocket = (s) => s,
    ) => {
      const script = attempts.shift() ?? { rcpt: {} };
      return _sessionFromSocket(watch(scriptedSocket(script)), {
        hostname: "send.example",
        port: 465,
        tls: "implicit",
        auth: { username: "me@example.com", password: "pw" },
        timeoutMs: 1_000,
      });
    },
  };
});

const { sendViaSmtp, SmtpRefusedError, isTemporary } =
  await import("@/lib/transport/smtp");

const credentials = {
  hostname: "send.example",
  port: 465,
  tls: "implicit" as const,
  username: "me@example.com",
  password: "pw",
  mechanism: "password" as const,
};
const input = {
  from: "me@example.com",
  to: ["a@example.org", "b@example.org"],
  subject: "Hi",
  raw: new TextEncoder().encode("Subject: Hi\r\n\r\nHello\r\n"),
};
const noWait = async () => undefined;

function reset(...scripts: Script[]) {
  attempts.length = 0;
  attempts.push(...scripts);
  transcripts.length = 0;
}

describe("sending over SMTP", () => {
  it("asks again when the server says to wait, and sends once", async () => {
    reset(
      {
        rcpt: {
          "b@example.org":
            "450 4.1.1 <b@example.org>: Recipient address rejected: unverified address",
        },
      },
      { rcpt: {} },
    );
    await sendViaSmtp(credentials, input, [10], noWait);
    expect(transcripts).toHaveLength(2);
    // The first try stopped before the message, so nobody got it twice.
    expect(transcripts[0]).not.toContain("<message>");
    expect(transcripts[1]).toContain("<message>");
  });

  it("names the address and the server's reason when it is refused for good", async () => {
    reset({
      rcpt: { "b@example.org": "550 5.1.1 <b@example.org>: user unknown" },
    });
    const error = await sendViaSmtp(credentials, input, [10, 10], noWait).catch(
      (caught) => caught,
    );
    expect(error).toBeInstanceOf(SmtpRefusedError);
    expect(error.temporary).toBe(false);
    expect(error.message).toContain(
      "b@example.org (550 5.1.1 <b@example.org>: user unknown)",
    );
    expect(transcripts).toHaveLength(1);
    expect(transcripts[0]).not.toContain("<message>");
  });

  it("hands back a refusal that outlasts the waits, marked as temporary", async () => {
    const wait = {
      rcpt: {
        "a@example.org": "451 try again later",
        "b@example.org": "451 try again later",
      },
    };
    reset(wait, wait, wait);
    const error = await sendViaSmtp(credentials, input, [10, 10], noWait).catch(
      (caught) => caught,
    );
    expect(error).toBeInstanceOf(SmtpRefusedError);
    expect(error.temporary).toBe(true);
    expect(transcripts).toHaveLength(3);
  });

  it("does not send again when the connection drops after the message went", async () => {
    reset({ rcpt: {}, dropAfterData: true }, { rcpt: {} });
    await expect(
      sendViaSmtp(credentials, input, [10], noWait),
    ).rejects.toThrow();
    expect(transcripts).toHaveLength(1);
  });

  it("reads a 5xx that is really a wait as one", () => {
    expect(
      isTemporary(
        550,
        "Recipient address rejected: unverified address: host not found, try again",
      ),
    ).toBe(true);
    expect(isTemporary(550, "5.1.1 user unknown")).toBe(false);
    expect(isTemporary(421, "")).toBe(true);
  });
});

describe("addresses and the retry schedule", () => {
  it("unwraps addresses pasted with quotes, links or punctuation", async () => {
    const { parseAddressList } = await import("@/lib/mail/address");
    expect(
      parseAddressList(
        '"host@podcast.com", mailto:A@b.com., (c@d.co); "Name" <e@f.io>',
      ),
    ).toEqual([
      { address: "host@podcast.com" },
      { address: "a@b.com" },
      { address: "c@d.co" },
      { name: "Name", address: "e@f.io" },
    ]);
  });

  it("waits longer each time, never more than an hour", async () => {
    const { nextAttemptAt } = await import("@/lib/mail/outbox");
    expect(
      [1, 2, 3, 4, 5, 9].map((attempt) => nextAttemptAt(0, attempt) / 60),
    ).toEqual([5, 10, 20, 40, 60, 60]);
  });
});
