"use client";

import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

/** Where a menu sits relative to the button that opened it. */
export type Placement =
  | "below-end" // under the button, right edges lined up
  | "below-start" // under the button, left edges lined up
  | "above-start" // over the button, growing upwards
  | "beside-end" // to its right, bottom edges lined up, growing upwards
  | "beside-start"; // to its right, top edges lined up

const GAP = 8;

function place(box: DOMRect, placement: Placement): CSSProperties {
  const { innerWidth: width, innerHeight: height } = window;
  switch (placement) {
    case "below-end":
      return { top: box.bottom + GAP, right: width - box.right };
    case "below-start":
      return { top: box.bottom + GAP, left: box.left };
    case "above-start":
      return { bottom: height - box.top + GAP, left: box.left };
    case "beside-end":
      return { bottom: height - box.bottom, left: box.right + GAP };
    case "beside-start":
      return { top: box.top, left: box.right + GAP };
  }
}

/*
 * A menu drawn over the page, beside the button that opened it. The sidebar and the
 * panels clip whatever spills out of them, so a menu kept inside its button's panel was
 * cut off by the panel next door.
 */
export function Anchored({
  anchor,
  placement,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  placement: Placement;
  children: (style: CSSProperties) => ReactNode;
}) {
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useLayoutEffect(() => {
    function update() {
      const box = anchor.current?.getBoundingClientRect();
      if (box) setStyle({ position: "fixed", ...place(box, placement) });
    }
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, placement]);

  if (!style) return null;
  return createPortal(children(style), document.body);
}
