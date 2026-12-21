"use client";

import { useEffect, useId, useLayoutEffect, useRef, type HTMLAttributes } from "react";

import { KNOB } from "./look";

const ROW = 24; // from a card's top edge to the middle of its first row

/** A card and what it is about. The window keeps a place for it beside the paper, where it stands level with its knob, and a line joins the two.
 *  On a phone that place is below the paper. With nothing to point at, it lines up with the paper's top. */
export function Beside({
  at,
  className = "",
  hidden,
  children,
  ...rest
}: { at?: () => Element | null | undefined } & HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null),
    line = useRef<SVGPathElement>(null),
    fade = useRef<SVGLinearGradientElement>(null),
    place = useRef(() => {});
  const was = useRef<Element | null | undefined>(undefined),
    id = useId(); // what it was last placed for
  // After every render: what it stands beside moves with each change of a value.
  useLayoutEffect(() => {
    place.current = () => {
      const el = ref.current,
        stage = el?.closest(".st-stage"),
        b = stage?.querySelector(".st-board")?.getBoundingClientRect();
      if (!el || hidden) {
        was.current = undefined;
        return;
      }
      if (!stage || !b) return; // on a page of its own it stays where it is written
      const target = at?.() ?? null;
      if (getComputedStyle(el).position !== "absolute") return; // below the paper
      const s = stage.getBoundingClientRect(),
        art = stage.querySelector(".st-art")!.getBoundingClientRect(),
        t = target?.getBoundingClientRect();
      const x = t && Math.max(b.left, Math.min((t.left + t.right) / 2, b.right)),
        y = t && Math.max(b.top, Math.min((t.top + t.bottom) / 2, b.bottom));
      // In use, it stays where it is: its own value moves the knob, and it would run from the pointer. Only the line follows.
      const using = was.current === target && el.matches(":hover, :active, :focus-within"),
        now = el.getBoundingClientRect().top;
      const top = Math.max(
        art.top,
        Math.min(using ? now : y === undefined ? b.top : y - ROW, art.bottom - el.offsetHeight),
      );
      was.current = target;
      el.style.top = `${top - s.top}px`;
      el.style.left = `${b.right + 16 - s.left}px`;
      const c = el.getBoundingClientRect(),
        half = t ? Math.min(14, t.width / 2 + 4) : 0;
      if (x === undefined || y === undefined || x + half >= c.left)
        return void line.current?.setAttribute("d", "");
      const ends = [
        x + half - s.left,
        y - s.top,
        c.left - s.left,
        Math.max(c.top + 16, Math.min(y, c.bottom - 16)) - s.top,
      ];
      line.current?.setAttribute("d", `M${ends[0]} ${ends[1]}L${ends[2]} ${ends[3]}`);
      ["x1", "y1", "x2", "y2"].forEach((k, i) => fade.current?.setAttribute(k, String(ends[i])));
    };
    place.current();
  });
  useEffect(() => {
    const again = () => requestAnimationFrame(() => place.current()),
      el = ref.current,
      stage = el?.closest(".st-stage"),
      seen = new ResizeObserver(again);
    if (stage) seen.observe(stage);
    if (el) seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // Opened from the keyboard, it takes the focus: it stands after the rest of the header in the page.
  useEffect(() => {
    if (!hidden && document.activeElement?.matches(".ts-bar button:focus-visible"))
      ref.current
        ?.querySelector<HTMLElement>("input, button, summary")
        ?.focus({ preventScroll: true });
  }, [hidden]);
  return (
    <>
      <svg
        className="ts-leader"
        aria-hidden="true"
        style={hidden ? { display: "none" } : undefined}
      >
        {/* Clear at both ends, faint where it crosses the art */}
        <linearGradient ref={fade} id={id} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={KNOB} />
          <stop offset="0.12" stopColor={KNOB} stopOpacity="0.25" />
          <stop offset="0.8" stopColor={KNOB} stopOpacity="0.25" />
          <stop offset="0.96" stopColor={KNOB} />
        </linearGradient>
        <path ref={line} stroke={`url(#${id})`} />
      </svg>
      <div
        ref={ref}
        className={`ui-surface ui-stack ui-fade-y ts-card ${className}`}
        hidden={hidden}
        {...rest}
      >
        {children}
      </div>
    </>
  );
}
