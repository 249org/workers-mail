"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { PublicMailbox } from "@/lib/mail/mailboxes";
import {
  DEFAULT_SIGNATURE,
  MAX_SIGNATURE_CHARS,
  mailboxSignatureMode,
  type MailboxSignatureMode,
  type SignaturePrefs,
} from "@/lib/signature";
import { useSignatureStore } from "@/lib/signature-store";
import { PrefRow } from "./fields";

const RichEditor = dynamic(() => import("@/components/mail/rich-editor").then((module) => module.RichEditor), {
  ssr: false,
  loading: () => <div className="rich-editor rich-loading" aria-busy="true" />,
});

export function SignatureForm({ mailboxes }: { mailboxes: PublicMailbox[] }) {
  const prefs = useSignatureStore((state) => state.prefs);
  const ready = useSignatureStore((state) => state.ready);
  const setPrefs = useSignatureStore((state) => state.setPrefs);
  const hydrate = useSignatureStore((state) => state.hydrate);
  const [local, setLocal] = useState<SignaturePrefs>({ ...DEFAULT_SIGNATURE, byMailbox: {} });
  const [problem, setProblem] = useState<string | null>(null);
  // Mailboxes switched to their own signature but not written yet: blank reads as "none".
  const [writing, setWriting] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    setLocal(prefs);
  }, [prefs]);

  function update(patch: Partial<SignaturePrefs>) {
    const next = { ...local, ...patch };
    setLocal(next);
    // A picture too large to keep is said so here, rather than failing to save quietly.
    const size = next.html.length + Object.values(next.byMailbox).reduce((sum, html) => sum + html.length, 0);
    if (size > MAX_SIGNATURE_CHARS) {
      setProblem("That is too large to keep. Use a smaller picture, or a link to one.");
      return;
    }
    setProblem(null);
    setPrefs(next);
  }

  return (
    <div>
      <PrefRow title="Signature" hint="Turn this off to keep your signatures without adding them.">
        <div className="scheme-toggle" role="radiogroup" aria-label="Signature">
          <Toggle active={local.enabled} onClick={() => update({ enabled: true })}>
            On
          </Toggle>
          <Toggle active={!local.enabled} onClick={() => update({ enabled: false })}>
            Off
          </Toggle>
        </div>
      </PrefRow>

      <PrefRow
        stack
        title="Include on"
        hint="New messages get it by default. Replies and forwards stay clean unless you ask. You can always change it on the message itself."
      >
        <div className="scheme-toggle mt-4" role="group" aria-label="When to include the signature">
          <Press active={local.includeOnNew} onClick={() => update({ includeOnNew: !local.includeOnNew })}>
            New messages
          </Press>
          <Press
            active={local.includeOnReplies}
            onClick={() => update({ includeOnReplies: !local.includeOnReplies })}
          >
            Replies
          </Press>
          <Press
            active={local.includeOnForwards}
            onClick={() => update({ includeOnForwards: !local.includeOnForwards })}
          >
            Forwards
          </Press>
        </div>
      </PrefRow>

      <PrefRow
        stack
        title="Default signature"
        hint="Placed below what you write. Format it like a message — a link, a logo, your title — and it goes out looking the same."
      >
        <div className="mt-4">
          {ready ? (
            <RichEditor
              html={local.html}
              onChange={(html) => update({ html })}
              onError={setProblem}
              placeholder="Your name, your title, a link or a logo…"
              label="Default signature"
            />
          ) : (
            <div className="rich-editor rich-loading" aria-busy="true" />
          )}
          <p className="mt-1.5 text-[12px] text-muted-foreground" aria-live="polite">
            {problem ?? "Saved to this workspace as you type."}
          </p>
        </div>
      </PrefRow>

      {mailboxes.length > 1 ? (
        <PrefRow
          stack
          title="Per mailbox"
          hint="Each address can reuse the default, carry its own signature, or send none at all."
        >
          <div className="mt-4 grid gap-5">
            {mailboxes.map((mailbox) => {
              const stored = mailboxSignatureMode(local, mailbox.id);
              const mode = stored === "none" && writing.has(mailbox.id) ? "custom" : stored;
              return (
                <div key={mailbox.id}>
                  <label className="label" htmlFor={`sig-mode-${mailbox.id}`}>
                    {mailbox.displayName ? `${mailbox.displayName} · ${mailbox.address}` : mailbox.address}
                  </label>
                  <select
                    id={`sig-mode-${mailbox.id}`}
                    className="field mt-1.5"
                    value={mode}
                    onChange={(event) => {
                      const next = { ...local.byMailbox };
                      const choice = event.target.value as MailboxSignatureMode;
                      if (choice === "default") delete next[mailbox.id];
                      // An empty string is the stored form of "send nothing".
                      else if (choice === "none") next[mailbox.id] = "";
                      else next[mailbox.id] = local.byMailbox[mailbox.id] || local.html;
                      setWriting((current) => {
                        const ids = new Set(current);
                        if (choice === "custom") ids.add(mailbox.id);
                        else ids.delete(mailbox.id);
                        return ids;
                      });
                      update({ byMailbox: next });
                    }}
                  >
                    <option value="default">Use the default signature</option>
                    <option value="custom">Its own signature</option>
                    <option value="none">No signature</option>
                  </select>

                  {mode === "custom" ? (
                    <div className="mt-2">
                      <RichEditor
                        html={local.byMailbox[mailbox.id] ?? ""}
                        onChange={(html) => update({ byMailbox: { ...local.byMailbox, [mailbox.id]: html } })}
                        onError={setProblem}
                        placeholder={`Signature for ${mailbox.address}…`}
                        label={`Signature for ${mailbox.address}`}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </PrefRow>
      ) : null}
    </div>
  );
}

function Toggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      className="scheme-toggle-btn"
      data-active={active ? "true" : undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Press({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className="scheme-toggle-btn"
      data-active={active ? "true" : undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
