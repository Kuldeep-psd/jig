import { useRef, type MouseEvent, type PointerEvent } from "react";

type Scrub = {
  value: number;
  min: number;
  max: number;
  step?: number;
  set: (v: number) => void;
  /** Let go: the value it ended on, or null when the drag was taken away. */
  end?: (v: number | null) => void;
};

/** For a number's well: drag anywhere on it sideways to change the value, click to type one. Shift goes ten times as far, Alt a tenth. */
export function useScrub({ value, min, max, step = 1, set, end }: Scrub) {
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    start: number;
    raw: number;
    last: number;
    on: boolean;
  } | null>(null);
  const dragged = useRef(false); // the click that ends a drag does not start typing
  // A pixel is a step, more where there are only a few steps to choose from.
  const pixels = Math.min(8, Math.max(1, step, (200 * step) / (max - min || 1)));
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const typing = (e: { target: EventTarget }) =>
    e.target === document.activeElement && e.target instanceof HTMLInputElement;
  const stop = (taken: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.on) return;
    if (taken && d.last !== d.start) set(d.start); // interrupted, by a scroll for example: undo it
    end?.(taken ? null : d.last);
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      dragged.current = false;
      if (e.button || !e.isPrimary || typing(e)) return; // in the box being typed in, a drag selects text
      drag.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        start: value,
        raw: value,
        last: value,
        on: false,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    // Otherwise the press would start typing before it is known to be a drag.
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      if (!typing(e)) e.preventDefault();
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      if (!d.on) {
        const across = Math.abs(e.clientX - d.x),
          down = Math.abs(e.clientY - d.y);
        if (Math.max(across, down) < (e.pointerType === "touch" ? 8 : 3)) return;
        // A finger moving down the card is scrolling it.
        if (across <= down * 1.5) {
          if (e.pointerType === "touch") drag.current = null;
          return;
        }
        d.on = dragged.current = true;
        // What was being typed here counts, and the drag goes on from it.
        const input = e.currentTarget.querySelector("input"),
          typed = input && input === document.activeElement ? input.valueAsNumber : NaN;
        if (Number.isFinite(typed)) d.start = d.raw = d.last = clamp(typed);
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      }
      const by = step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1),
        grid = e.altKey ? step / 10 : step;
      d.raw = clamp(d.raw + ((e.clientX - d.x) / pixels) * by);
      d.x = e.clientX;
      const next = clamp(Number((Math.round(d.raw / grid) * grid).toFixed(3)));
      if (next !== d.last) {
        d.last = next;
        set(next);
      }
    },
    onPointerUp: () => stop(false),
    onPointerCancel: () => stop(true),
    onLostPointerCapture: () => stop(true),
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (dragged.current) {
        e.preventDefault();
        dragged.current = false;
        return;
      }
      const input = e.currentTarget.querySelector("input");
      if (input && input !== document.activeElement) {
        input.focus();
        input.select();
      }
    },
  };
}
