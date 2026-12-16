"use client";

import { useEffect, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import type { PublicMailbox } from "@/lib/mail/mailboxes";
import { resolveDark } from "@/lib/appearance";
import { useAppearanceStore } from "@/lib/appearance-store";
import { AccountMenu } from "@/components/account-menu";
import { claimAccountCache } from "@/lib/auth/account-cache";
import { BrandMark } from "@/components/brand/wordmark";
import { MailIcon } from "@/components/mail/icons";

export type SidebarUser = {
  email: string;
  name: string | null;
  avatarUpdatedAt?: number | null;
};

/**
 * The one sidebar: the app at the top, the page's own navigation in the middle, and the
 * person — account, light or dark, settings — at the foot. Folded, it keeps every item
 * as an icon with its name on hover, so nothing it holds goes out of reach.
 */
export function Sidebar({
  label,
  collapsed = false,
  onToggleCollapsed,
  user,
  mailboxes,
  settingsActive = false,
  onNavigate,
  status,
  children,
}: {
  label: string;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  user: SidebarUser;
  mailboxes: PublicMailbox[];
  settingsActive?: boolean;
  onNavigate?: () => void;
  /** A line above the account, such as how the mailbox's sync is doing. */
  status?: ReactNode;
  children: ReactNode;
}) {
  // During render, not in an effect: the stores read these copies from their own
  // effects, and a parent's effect runs after its children's.
  if (typeof window !== "undefined") claimAccountCache(user.email);
  const tips = useSideTips(collapsed);
  return (
    <aside
      className="sidebar"
      data-collapsed={collapsed ? "" : undefined}
      aria-label={label}
      onPointerOver={tips.show}
      onPointerLeave={tips.hide}
      onFocus={tips.show}
      onBlur={tips.hide}
      onClick={tips.hide}
    >
      {tips.label}
      <div className="sidebar-brand">
        <Link href="/mail" className="sidebar-brand-link tip tip-side" data-tip="Workers Mail" onClick={onNavigate}>
          <span className="sidebar-mark" aria-hidden>
            <BrandMark className="size-4" />
          </span>
          <span className="sidebar-label sidebar-brand-name">Workers Mail</span>
        </Link>
        {onToggleCollapsed ? (
          <button
            type="button"
            className="sidebar-icon-btn sidebar-collapse tip tip-side"
            data-tip={collapsed ? "Expand sidebar  [" : "Collapse sidebar  ["}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
          >
            <MailIcon name={collapsed ? "sidebarOpen" : "sidebar"} />
          </button>
        ) : null}
      </div>

      {children}

      <div className="sidebar-bottom">
        {status}
        <div className="sidebar-tools">
          <AccountMenu
            email={user.email}
            name={user.name}
            mailboxes={mailboxes}
            avatarUpdatedAt={user.avatarUpdatedAt}
            placement={collapsed ? "rail" : "up"}
            showName={!collapsed}
          />
          <div className="sidebar-tool-buttons">
            <ModeToggle />
            <Link
              href="/settings"
              className="sidebar-icon-btn tip tip-side"
              data-tip="Settings"
              aria-label="Settings"
              aria-current={settingsActive ? "page" : undefined}
              onClick={onNavigate}
            >
              <MailIcon name="settings" />
            </Link>
          </div>
        </div>
      </div>
    </aside>
  );
}

/** Whether the device is in dark mode, kept current as it changes at dusk and dawn. */
function usePrefersDark(): boolean {
  const [dark, setDark] = useState(true);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    setDark(query.matches);
    const onChange = (event: MediaQueryListEvent) => setDark(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return dark;
}

/**
 * Light or dark in one press, keeping the theme: dark Nord becomes light Nord. The icon
 * is the mode it will switch to, as a light switch shows where it goes.
 */
function ModeToggle() {
  const prefs = useAppearanceStore((state) => state.prefs);
  const setPrefs = useAppearanceStore((state) => state.setPrefs);
  const dark = resolveDark(prefs.mode, usePrefersDark());
  const label = dark ? "Light mode" : "Dark mode";

  return (
    <button
      type="button"
      className="sidebar-icon-btn tip tip-side"
      data-tip={label}
      aria-label={label}
      onClick={() => setPrefs({ ...prefs, mode: dark ? "light" : "dark" })}
    >
      <MailIcon name={dark ? "sun" : "moon"} />
    </button>
  );
}

type SideTip = { text: string; top: number; left: number };

/*
 * The sidebar's labels are drawn over the page rather than inside the sidebar: the panel
 * and its scrolling folder list both clip what spills out of them, and a label that
 * belongs beside an icon spills out by design. Folded, every item has one; open, only
 * the icon buttons do, since the rest already show their names.
 */
function useSideTips(collapsed: boolean) {
  const [tip, setTip] = useState<SideTip | null>(null);

  useEffect(() => {
    if (!tip) return;
    const clear = () => setTip(null);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, [tip]);

  useEffect(() => setTip(null), [collapsed]);

  function show(event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) {
    const target = (event.target as Element).closest<HTMLElement>(".tip-side[data-tip]");
    if (!target || target.getAttribute("aria-expanded") === "true") {
      setTip(null);
      return;
    }
    if (!collapsed && !target.classList.contains("sidebar-icon-btn")) {
      setTip(null);
      return;
    }
    const box = target.getBoundingClientRect();
    const text = target.dataset.tip ?? "";
    setTip((current) =>
      current?.text === text && current.top === box.top + box.height / 2
        ? current
        : { text, top: box.top + box.height / 2, left: box.right + 10 },
    );
  }

  const label =
    tip && typeof document !== "undefined"
      ? createPortal(
          <span className="side-tip" role="tooltip" style={{ top: tip.top, left: tip.left }}>
            {tip.text}
          </span>,
          document.body,
        )
      : null;

  return { show, hide: () => setTip(null), label };
}
