import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/transport/oauth-connect", () => ({
  openImap: async () => {
    throw new Error("not used");
  },
  openSmtp: async () => {
    throw new Error("not used");
  },
  connectImapSocket: async () => {
    throw new Error("not used");
  },
}));

const { missingBelow } = await import("@/lib/transport/imap");

/** A folder holding the given UIDs; `fetch` answers a range with those inside it. */
function folderWith(uids: number[]) {
  const fetch = vi.fn(async (requested: number[]) => {
    const [from, to] = requested.join(",").split(":");
    return uids
      .filter((uid) => uid >= Number(from) && uid <= Number(to))
      .map((uid) => ({ uid, flags: [] }));
  });
  return { fetch } as never;
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("walking back through older mail", () => {
  it("finds the messages a gap left behind, newest last", async () => {
    // Held: 1000 at the top and 1..20 from February. The month between was skipped.
    const known = new Set([...range(1, 20), 1000]);
    const { missing, cursor } = await missingBelow(
      folderWith(range(1, 1000)),
      1001,
      known,
    );
    expect(cursor).toBe(1001);
    expect(missing.at(-1)).toBe(999);
    expect(missing).not.toContain(1000);
  });

  it("steps past spans with nothing to fetch instead of stopping", async () => {
    // Messages 3000..3010 held, 2000..2600 deleted on the server, 1..1999 still to come.
    const uids = [...range(1, 1999), ...range(2601, 3010)];
    const known = new Set(range(2601, 3010));
    const { missing, cursor } = await missingBelow(
      folderWith(uids),
      2601,
      known,
    );
    expect(cursor).toBeLessThan(2601);
    expect(missing.at(-1)).toBe(1999);
  });

  it("reports the start of the folder once everything is held", async () => {
    const all = range(1, 500);
    const result = await missingBelow(folderWith(all), 501, new Set(all));
    expect(result).toEqual({ missing: [], cursor: 1 });
  });

  it("gives the turn back when its time is up, keeping its place", async () => {
    const uids = range(1, 100);
    const result = await missingBelow(
      folderWith(uids),
      5000,
      new Set(uids),
      Date.now() - 1,
    );
    expect(result).toEqual({ missing: [], cursor: 5000 });
  });
});
