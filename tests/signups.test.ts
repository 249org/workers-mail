import { describe, expect, it } from "vitest";
import { setSignupsOpen, signupsOpen } from "@/lib/auth/signups";
import { ApiError, requireAdminUser } from "@/lib/auth/api";

function memoryStore(): KVNamespace {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    put: async (key: string, value: string) => void values.set(key, value),
    delete: async (key: string) => void values.delete(key),
  } as unknown as KVNamespace;
}

describe("sign-ups", () => {
  it("are closed until the admin opens them", async () => {
    const store = memoryStore();
    expect(await signupsOpen(store)).toBe(false);
    await setSignupsOpen(store, true);
    expect(await signupsOpen(store)).toBe(true);
    await setSignupsOpen(store, false);
    expect(await signupsOpen(store)).toBe(false);
  });
});

describe("requireAdminUser", () => {
  const user = { id: "usr_1", email: "a@example.com", name: null, avatarUpdatedAt: null };

  it("lets the admin through and turns a member away", () => {
    expect(() => requireAdminUser({ ...user, role: "admin" })).not.toThrow();
    expect(() => requireAdminUser({ ...user, role: "member" })).toThrow(ApiError);
  });
});
