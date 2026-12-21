"use client";

import { Renderer } from "@openuidev/react-lang";
import { memo, useCallback, useMemo, useState } from "react";

import type { CanvasSize } from "@/lib/studio/geometry";
import { library, StudioContext, type StudioHost } from "@/lib/studio/library";
import type { State } from "@/lib/studio/reply";

import { useListeners } from "./draw";

/** A saved step's place in the drawing. Its renderer draws into it, and a click or Enter opens the step. */
export function StepSlot({
  id,
  title,
  hidden,
  chosen,
  transform,
  onEl,
  onPick,
}: {
  id: string;
  title: string;
  hidden: boolean;
  chosen: boolean;
  transform?: string;
  onEl: (id: string, el: SVGGElement | null) => void;
  onPick: (more: boolean, clicked: boolean) => void;
}) {
  const [g, setG] = useState<SVGGElement | null>(null);
  const ref = useCallback(
    (el: SVGGElement | null) => {
      setG(el);
      onEl(id, el);
    },
    [id, onEl],
  );
  useListeners(g, { click: (e: MouseEvent) => onPick(e.shiftKey, true) });
  return (
    <g
      ref={ref}
      data-layer={id}
      transform={transform}
      className={chosen ? "st-layer is-chosen" : "st-layer"}
      display={hidden ? "none" : undefined}
      tabIndex={0}
      role="button"
      aria-label={`Edit ${title}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick(e.shiftKey, false);
        }
      }}
    />
  );
}

const noop = () => {};

/** Runs a saved step's program and draws its shapes, without knobs or a card, into its slot. */
export const SavedStep = memo(function SavedStep({
  program,
  state,
  canvas,
  target,
}: {
  program: string;
  state: State;
  canvas: CanvasSize;
  target: SVGGElement | null;
}) {
  const host = useMemo<StudioHost>(
    () => ({
      canvas,
      previewLayer: target,
      handleLayer: null,
      apply: noop,
      cancel: noop,
      editing: false,
      frozen: true,
    }),
    [canvas, target],
  );
  return (
    <StudioContext.Provider value={host}>
      <Renderer response={program} library={library} initialState={state} />
    </StudioContext.Provider>
  );
});
