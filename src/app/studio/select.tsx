"use client";

import { useLayoutEffect, useState } from "react";

import { placePoint, type Place } from "@/lib/studio/geometry";
import type { Box } from "@/lib/studio/geometry";
import { Header } from "@/lib/studio/header";
import { Details } from "@/lib/studio/details";
import { NumberField } from "@/lib/studio/number-field";

type Line = [number, number][];

const SHAPES = "path, circle, ellipse, rect, line, text";
/** Whether a point on screen is on what `el` paints. */
function covers(el: Element, at: DOMPoint) {
  const to = el instanceof SVGGeometryElement && el.getScreenCTM();
  if (!to) return false;
  const p = at.matrixTransform(to.inverse()),
    paint = getComputedStyle(el);
  return (
    (paint.fill !== "none" && el.isPointInFill(p)) ||
    (paint.stroke !== "none" && el.isPointInStroke(p))
  );
}
/** What can be seen of `target` as lines in the coordinates of `space`: backgrounds are left out, and a Cut is followed along its holes. */
export function linesOf(target: SVGGElement, space: SVGGraphicsElement): Line[] {
  const back = space.getScreenCTM()?.inverse();
  if (!back) return [];
  const all = [...target.querySelectorAll<SVGGraphicsElement>(SHAPES)],
    most = Math.max(64, 6000 / all.length), // many copies share the work
    seen = new Map<string, DOMPoint[]>(); // and copies of one shape share its points: following a line is slow
  return all.flatMap((el) => {
    const to = el.getScreenCTM();
    if (!to || el.closest("[data-backdrop]") || el.parentElement?.tagName === "mask") return []; // a mask's own rect is the part it keeps
    const trace = (pts: DOMPoint[]) => {
      // A Cut is its mask, with the holes, followed by the shapes it cuts. Only the edges left showing count.
      const hole = el.closest("mask"),
        cut = hole ?? el.closest("g[mask]"),
        other =
          cut &&
          [
            ...((hole ? cut.nextElementSibling : cut.previousElementSibling)?.querySelectorAll(
              SHAPES,
            ) ?? []),
          ].filter((o) => o.parentElement?.tagName !== "mask");
      const lines: Line[] = [[]];
      for (const p of pts) {
        const at = p.matrixTransform(to);
        if (other && other.some((o) => covers(o, at)) !== !!hole) {
          lines.push([]);
          continue;
        }
        const q = at.matrixTransform(back);
        lines[lines.length - 1].push([q.x, q.y]);
      }
      return lines.filter((l) => l.length);
    };
    if (el instanceof SVGGeometryElement) {
      try {
        const key = el.outerHTML;
        let pts = seen.get(key);
        if (!pts) {
          const long = el.getTotalLength(),
            n = Math.round(Math.min(most, Math.max(8, Math.ceil(long / 12))));
          pts = long
            ? Array.from({ length: n + 1 }, (_, i) => {
                const p = el.getPointAtLength((long * i) / n);
                return new DOMPoint(p.x, p.y);
              })
            : [];
          seen.set(key, pts);
        }
        return trace(pts);
      } catch {
        /* nothing drawn yet */
      }
      return [];
    }
    const { x, y, width: w, height: h } = el.getBBox();
    return w
      ? trace(
          [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
            [x, y],
          ].map(([px, py]) => new DOMPoint(px, py)),
        )
      : [];
  });
}

/** Whether any of the lines passes through the box. */
export function touches(lines: Line[], { x, y, w, h }: Box) {
  return lines.some((line) =>
    line.some(([bx, by], i) => {
      const [ax, ay] = line[Math.max(0, i - 1)],
        dx = bx - ax,
        dy = by - ay;
      let from = 0,
        to = 1;
      for (const [p, q] of [
        [-dx, ax - x],
        [dx, x + w - ax],
        [-dy, ay - y],
        [dy, y + h - ay],
      ]) {
        if (p === 0) {
          if (q < 0) return false;
        } else if (p < 0) from = Math.max(from, q / p);
        else to = Math.min(to, q / p);
      }
      return from <= to;
    }),
  );
}

/** Where placed steps really are on the canvas: the box round what they draw, after each one's place. Null when nothing shows. */
export function measured(steps: { el: SVGGElement | null; place?: Place }[]): Box | null {
  const pts = steps.flatMap(({ el, place }) => {
    const b = el?.getBBox();
    if (!b || (!b.width && !b.height)) return [];
    const corners = [
      [b.x, b.y],
      [b.x + b.width, b.y],
      [b.x + b.width, b.y + b.height],
      [b.x, b.y + b.height],
    ];
    const turned = el && place && place.rotate % 90 ? linesOf(el, el).flat() : []; // the corners of a turned circle stick out past it
    return (turned.length ? turned : corners).map(([x, y]) =>
      place ? placePoint(place, x, y) : [x, y],
    );
  });
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1]),
    x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
/** The box round several placed steps on the canvas, kept current as they are drawn. `steps` must keep its identity between renders. */
export function useSelectionBox(steps: { el: SVGGElement | null; place?: Place }[]) {
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const measure = () => setBox(measured(steps));
    measure();
    const seen = new MutationObserver(measure);
    steps.forEach(({ el }) => el && seen.observe(el, { subtree: true, childList: true }));
    return () => seen.disconnect();
  }, [steps]);
  return box;
}

type CardProps = {
  title: string;
  /** One of these: a group can be taken apart, and other steps can be made one. */
  onGroup?: () => void;
  onUngroup?: () => void;
  box: Box | null;
  /** `live` while it is still being dragged. */
  onPlace: (p: Partial<Place>, live?: boolean) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDone: () => void;
};
/** What can be done to several steps at once. */
export function SelectionCard({
  title,
  onGroup,
  onUngroup,
  box,
  onPlace,
  onDuplicate,
  onDelete,
  onDone,
}: CardProps) {
  return (
    <>
      <Header
        name="Selection"
        where={<h2 className="ui-title ts-card-title">{title}</h2>}
        about={
          <p className="ui-note ts-hint">
            {onUngroup
              ? "Drag any of them to move them all. Click a step to change it on its own."
              : "Drag any of them to move them together. Shift-click a step to add it or take it out."}
          </p>
        }
      >
        <button type="button" className="ui-btn is-filled" onClick={onGroup ?? onUngroup}>
          {onGroup ? "Group" : "Ungroup"}
        </button>
        <button type="button" className="ui-btn is-filled" onClick={onDuplicate}>
          Duplicate
        </button>
        <button type="button" className="ui-btn is-filled is-danger ts-remove" onClick={onDelete}>
          Delete
        </button>
        <button type="button" className="ui-btn is-main ts-apply" onClick={onDone}>
          Done
        </button>
      </Header>
      {box && (
        <Details className="ts-details" role="group" aria-label="Position">
          <div className="ui-group">
            <div className="ui-pair">
              <NumberField
                whole
                label="X"
                value={box.x + box.w / 2}
                set={(v, live) => onPlace({ x: v - box.x - box.w / 2 }, live)}
              />
              <NumberField
                whole
                label="Y"
                value={box.y + box.h / 2}
                set={(v, live) => onPlace({ y: v - box.y - box.h / 2 }, live)}
              />
            </div>
            <div className="ui-pair">
              {box.w > 0 && (
                <NumberField
                  whole
                  label="Width"
                  value={box.w}
                  min={1}
                  set={(v, live) => onPlace({ scale: v / box.w }, live)}
                />
              )}
              {box.h > 0 && (
                <NumberField
                  whole
                  label="Height"
                  value={box.h}
                  min={1}
                  set={(v, live) => onPlace({ scale: v / box.h }, live)}
                />
              )}
            </div>
            <NumberField
              whole
              label="Turn by °"
              value={0}
              min={-360}
              max={360}
              set={(v, live) => onPlace({ rotate: v }, live)}
            />
          </div>
        </Details>
      )}
    </>
  );
}
