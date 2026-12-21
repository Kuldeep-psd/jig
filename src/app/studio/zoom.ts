"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { Box, Place } from "@/lib/studio/geometry";
import { settleSoon } from "@/lib/studio/knobs";
import { toLocal } from "@/lib/studio/library";

import { measured } from "./select";

const fly = (svg: SVGSVGElement, on: boolean) =>
  svg.parentElement?.toggleAttribute("data-flying", on);
const stillMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * What is in view: the whole canvas, or one piece of the open tool with its knobs.
 * The view flies between the two, and `data-flying` marks the canvas while it moves.
 */
export function useZoom({
  previewG,
  handleG,
  place,
  whole,
  piece,
  toolKey,
}: {
  previewG: SVGGElement | null;
  handleG: SVGGElement | null;
  place?: Place;
  whole: Box;
  piece: string | null;
  toolKey?: number;
}) {
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  /** The view of the open piece once it has been measured. `away` lists the knobs too far off to show from there. */
  const [near, setNear] = useState<{ view: Box; away: number[]; of: string } | null>(null);
  /** Zoomed by hand, with a pinch or a scroll, until the canvas changes size. */
  const [free, setFree] = useState<{ view: Box; of: string } | null>(null);
  const size = `${whole.w} ${whole.h}`,
    zoomed = free?.of === size;
  const view = zoomed ? free.view : piece && near ? near.view : whole;
  const viewBox = `${view.x} ${view.y} ${view.w} ${view.h}`;
  // Clip the guides just outside a zoomed view, but not at the canvas edges, where knobs may sit outside.
  const cut = `inset(${[view.y - whole.y, whole.x + whole.w - view.x - view.w, whole.y + whole.h - view.y - view.h, view.x - whole.x].map((d) => (d > 0.5 ? "-24px" : "-100vmax")).join(" ")})`;
  const [boardWidth, setBoardWidth] = useState(650);
  useEffect(() => {
    if (!svg) return;
    const seen = new ResizeObserver(([e]) => {
      if (e.contentRect.width) setBoardWidth(e.contentRect.width);
    });
    seen.observe(svg);
    return () => seen.disconnect();
  }, [svg]);
  const unit = (0.65 * view.w) / boardWidth; // keeps knobs one size on screen at any zoom

  /** Zooms to the open piece and its knobs, at the canvas's aspect ratio. */
  function fit(onlyIfLost = false) {
    if (!piece) return;
    const el = previewG?.querySelector<SVGGElement>(`[data-part="${CSS.escape(piece)}"]`),
      box = el && measured([{ el, place: place }]);
    if (!svg) return;
    if (!box) {
      fly(svg, false);
      return;
    }
    const all = [...(handleG?.querySelectorAll<SVGGElement>("[data-handle]") ?? [])].map((h) => ({
      i: Number(h.dataset.handle),
      own: !!h.dataset.own,
      at: [...h.querySelectorAll(".ts-hit")].map((k) => {
        const b = k.getBoundingClientRect();
        return toLocal(svg, { clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 });
      }),
    }));
    const own = all.filter((h) => h.own),
      mine = own.length ? own : all,
      at = mine.flatMap((h) => h.at);
    const within = (b: Box, [x, y]: readonly [number, number], m: number) =>
      x > b.x + b.w * m && x < b.x + b.w * (1 - m) && y > b.y + b.h * m && y < b.y + b.h * (1 - m);
    if (onlyIfLost && near && at.every((p) => within(near.view, p, 0.02))) return;
    const xs = [box.x, box.x + box.w, ...at.map((p) => p[0])],
      ys = [box.y, box.y + box.h, ...at.map((p) => p[1])];
    const x0 = Math.max(whole.x, Math.min(...xs)),
      x1 = Math.min(whole.x + whole.w, Math.max(...xs)),
      y0 = Math.max(whole.y, Math.min(...ys)),
      y1 = Math.min(whole.y + whole.h, Math.max(...ys));
    // Leave a margin, zoom in at most eight times, and stay inside the canvas.
    const w = Math.min(
        whole.w,
        Math.max(whole.w / 8, 1.4 * Math.max(x1 - x0, ((y1 - y0) * whole.w) / whole.h)),
      ),
      h = (w * whole.h) / whole.w;
    const to = {
      x: Math.min(whole.x + whole.w - w, Math.max(whole.x, (x0 + x1 - w) / 2)),
      y: Math.min(whole.y + whole.h - h, Math.max(whole.y, (y0 + y1 - h) / 2)),
      w,
      h,
    };
    if ([to.x, to.y, to.w].join() === [view.x, view.y, view.w].join()) fly(svg, false); // already there
    setFree(null);
    setNear({
      view: to,
      away: all
        .filter((h) => !mine.includes(h) && !!h.at.length && !h.at.some((p) => within(to, p, 0)))
        .map((h) => h.i),
      of: piece,
    });
  }
  const fitNow = useRef(fit);
  useLayoutEffect(() => {
    fitNow.current = fit;
  }); // in a layout effect, so a pending frame never measures with the previous view
  // Wait a frame for the piece's knobs to mount before measuring them. data-flying hides them until the view arrives.
  useLayoutEffect(() => {
    if (!piece || !svg) return;
    fly(svg, true);
    const f = requestAnimationFrame(() => fitNow.current());
    return () => {
      cancelAnimationFrame(f);
      fly(svg, false);
    };
  }, [piece, toolKey, svg]);
  // If a knob ends up outside the view, fit the view to it again.
  useEffect(() => {
    const up = () => requestAnimationFrame(() => fitNow.current(true));
    window.addEventListener("pointerup", up);
    window.addEventListener("change", up); // typed values move knobs too
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("change", up);
    };
  }, []);
  // The view flies rather than jumps, so it is always clear where the piece is.
  const flown = useRef({ box: view, near });
  useLayoutEffect(() => {
    if (!svg) return;
    const was = flown.current,
      to = { x: view.x, y: view.y, w: view.w, h: view.h };
    const layers = () => svg.parentElement?.querySelectorAll<SVGSVGElement>(":scope > svg") ?? [];
    const put = (b: Box) => {
      flown.current.box = b;
      layers().forEach((l) => l.setAttribute("viewBox", `${b.x} ${b.y} ${b.w} ${b.h}`));
    };
    flown.current = { box: was.box, near };
    if (
      was.near === near ||
      stillMotion() ||
      ([0, 1, 2, 3] as const).every(
        (i) =>
          Math.abs([to.x - was.box.x, to.y - was.box.y, to.w - was.box.w, to.h - was.box.h][i]) <
          0.5,
      )
    ) {
      put(to);
      if (was.near !== near) fly(svg, false);
      return;
    }
    const from = was.box,
      t0 = performance.now();
    let f = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 380),
        q = 1 - (1 - k) ** 3,
        mix = (a: number, b: number) => a + (b - a) * q;
      put({
        x: mix(from.x, to.x),
        y: mix(from.y, to.y),
        w: mix(from.w, to.w),
        h: mix(from.h, to.h),
      });
      if (k < 1) f = requestAnimationFrame(step);
      else {
        fly(svg, false);
        settleSoon(handleG); // there is more room for knobs here, or less
      }
    };
    fly(svg, true);
    put(from);
    f = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(f);
      fly(svg, false); // or the knobs stay hidden when something else moves the view
    };
  }, [near, svg, handleG, view.x, view.y, view.w, view.h]);

  const leave = useCallback(() => {
    setNear(null);
    setFree(null);
  }, []);
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  useLayoutEffect(() => {
    wheel.current = (e) => {
      const pinch = e.ctrlKey || e.metaKey;
      if (!svg || (!pinch && !zoomed)) return;
      e.preventDefault();
      if (svg.parentElement?.hasAttribute("data-flying")) return;
      const [x, y] = toLocal(svg, e),
        line = e.deltaMode ? 16 : 1, // Firefox counts lines
        px = view.w / boardWidth;
      const w = pinch
          ? Math.min(
              whole.w,
              Math.max(
                whole.w / 8,
                view.w * Math.exp(Math.max(-50, Math.min(50, e.deltaY * line)) / 100),
              ),
            )
          : view.w,
        h = (w * whole.h) / whole.w,
        k = w / view.w;
      const at = (from: number, p: number, by: number, lo: number, room: number) =>
        Math.min(lo + room, Math.max(lo, pinch ? p - (p - from) * k : from + by * line * px));
      const to = {
        x: at(view.x, x, e.deltaX, whole.x, whole.w - w),
        y: at(view.y, y, e.deltaY, whole.y, whole.h - h),
        w,
        h,
      };
      setFree(!piece && w > whole.w * 0.999 ? null : { view: to, of: size });
    };
  });
  useEffect(() => {
    const art = svg?.closest(".st-art");
    if (!art) return;
    const on = (e: Event) => wheel.current(e as WheelEvent);
    art.addEventListener("wheel", on, { passive: false });
    return () => art.removeEventListener("wheel", on);
  }, [svg]);
  return {
    svg,
    setSvg,
    view,
    viewBox,
    cut,
    unit,
    away: near && near.of === piece ? near.away : [],
    leave,
    zoomed,
  };
}
