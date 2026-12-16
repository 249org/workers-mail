"use client";

import { signOut } from "@/lib/auth/account-cache";
import { useState } from "react";

export function SignOutButton() {
  const [pending, setPending] = useState(false);

  return (
    <button
      type="button"
      className="btn btn-ghost"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await signOut();
      }}
    >
      Sign out
    </button>
  );
}
