/*
 * Some settings are kept in the browser as well as on the server, so a page can show them
 * before the server answers: the signature, privacy choices, keyboard shortcuts. They
 * belong to one account, and a browser can be signed in to several in turn. The copies
 * are tagged with the account that wrote them and dropped when a different one opens.
 */
const OWNER_KEY = "wm-account";
const ACCOUNT_KEYS = ["wm-signature", "wm-privacy", "workers-mail.shortcuts"];

function dropAccountCopies(): void {
  for (const key of ACCOUNT_KEYS) localStorage.removeItem(key);
}

/** Makes sure the copies in this browser are the given account's, or that there are none. */
export function claimAccountCache(account: string): void {
  try {
    if (localStorage.getItem(OWNER_KEY) === account) return;
    dropAccountCopies();
    localStorage.setItem(OWNER_KEY, account);
  } catch {
    // Storage refused: nothing was kept, so nothing can leak.
  }
}

export function forgetAccountCache(): void {
  try {
    dropAccountCopies();
    localStorage.removeItem(OWNER_KEY);
  } catch {
    // As above.
  }
}

/**
 * Moves to another account's pages with a full load, so nothing held in memory for the
 * account before — a signature, a mailbox list, cached messages — is shown to the next.
 */
export function switchAccount(path: string): void {
  window.location.assign(path);
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  forgetAccountCache();
  switchAccount("/login");
}
