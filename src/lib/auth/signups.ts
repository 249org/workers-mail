/*
 * Whether people other than the owner can make an account. The first account is always
 * allowed, and becomes the admin; after that it is the admin's call, and closed unless
 * they open it, so a workspace put on the internet is not open to anyone by default.
 */
const KEY = "workspace:signups";

export async function signupsOpen(store: KVNamespace): Promise<boolean> {
  return (await store.get(KEY)) === "open";
}

export async function setSignupsOpen(store: KVNamespace, open: boolean): Promise<void> {
  if (open) await store.put(KEY, "open");
  else await store.delete(KEY);
}

export const SIGNUPS_CLOSED = "Sign-ups are closed here. Ask whoever runs this workspace to open them.";
