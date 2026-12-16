"use client";

import { useState } from "react";
import { PrefRow } from "./fields";

export function SignupToggle({ initialOpen }: { initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function choose(next: boolean) {
    if (next === open) return;
    setOpen(next);
    setProblem(null);
    const response = await fetch("/api/workspace/signups", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ open: next }),
    }).catch(() => null);
    if (!response?.ok) {
      setOpen(!next);
      setProblem("That did not save. Try again.");
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(`${window.location.origin}/login?signup=1`).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <PrefRow
      title="Sign-ups"
      hint={
        open
          ? "Anyone with the link can make an account and connect their own mail. They can't add domains or use addresses on yours."
          : "Only people who already have an account can sign in."
      }
    >
      <div className="flex flex-col items-end gap-2">
        <div className="scheme-toggle" role="radiogroup" aria-label="Sign-ups">
          {([true, false] as const).map((value) => (
            <button
              key={String(value)}
              type="button"
              role="radio"
              aria-checked={open === value}
              className="scheme-toggle-btn"
              onClick={() => void choose(value)}
            >
              {value ? "Open" : "Closed"}
            </button>
          ))}
        </div>
        {open ? (
          <button type="button" className="text-[12px] text-muted-foreground hover:underline" onClick={() => void copy()}>
            {copied ? "Link copied" : "Copy sign-up link"}
          </button>
        ) : null}
        {problem ? <p className="text-[12px] text-[var(--danger)]">{problem}</p> : null}
      </div>
    </PrefRow>
  );
}
