"use client";

import { useEffect, type RefObject } from "react";

type Root = RefObject<HTMLElement | null>;

/**
 * Closes an open menu on a press outside it or on Escape. A menu drawn elsewhere in the
 * page than its button passes both, so a press on either counts as inside.
 */
export function useDismiss(
  open: boolean,
  root: Root | Root[],
  close: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    const roots = Array.isArray(root) ? root : [root];

    function onPointer(event: PointerEvent) {
      const target = event.target as Node;
      if (!roots.some((entry) => entry.current?.contains(target))) close();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, root, close]);
}
