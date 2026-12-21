"use client";

import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
} from "react";

import {
  markCorners,
  placePoint,
  placeTransform,
  shapePath,
  simplify,
  type Box,
  type Place,
  type Pt,
} from "@/lib/studio/geometry";
import { toLocal } from "@/lib/studio/library";
import { DRAW_ICONS, KNOB } from "@/lib/studio/look";
import type { HandShape, DrawKind } from "@/lib/studio/program";

export const DRAW_TOOLS: {
  kind: DrawKind;
  label: string;
  key: string;
  hint: string;
  icon: string[];
}[] = [
  {
    kind: "pen",
    label: "Pen",
    key: "P",
    hint: "Click for corners, drag for curves. Click the first point to close the shape, or press Enter to finish.",
    icon: DRAW_ICONS.pen,
  },
  {
    kind: "pencil",
    label: "Pencil",
    key: "N",
    hint: "Draw freehand. End where you started to close the shape.",
    icon: DRAW_ICONS.pencil,
  },
  {
    kind: "rectangle",
    label: "Rectangle",
    key: "R",
    hint: "Drag out a rectangle. Hold Shift for a square, or press Enter to place one.",
    icon: DRAW_ICONS.rectangle,
  },
  {
    kind: "ellipse",
    label: "Ellipse",
    key: "O",
    hint: "Drag out an ellipse. Hold Shift for a circle, or press Enter to place one.",
    icon: DRAW_ICONS.ellipse,
  },
  {
    kind: "line",
    label: "Line",
    key: "L",
    hint: "Drag out a line. Hold Shift for 45° steps, or press Enter to place one.",
    icon: DRAW_ICONS.line,
  },
  {
    kind: "text",
    label: "Text",
    key: "T",
    hint: "Click where the words should go, or press Enter for the middle.",
    icon: DRAW_ICONS.text,
  },
];

/** What the studio can ask of a drawing in progress. */
export type DrawControl = { undo: () => void; finish: () => boolean; started: () => boolean };
type Props = {
  control: Ref<DrawControl>;
  kind: DrawKind;
  viewBox: string;
  /** The step the shape joins, if it has been moved or turned. */
  place?: Place;
  /** Canvas units per knob unit. */
  unit: number;
  /** How big this canvas is next to the usual one, for shapes placed without dragging. */
  k: number;
  onDone: (d: HandShape) => void;
  onCancel: () => void;
};

/** Covers the canvas while a drawing tool is in hand, and turns one gesture into one shape. */
export function DrawLayer({
  control,
  kind,
  viewBox,
  place,
  unit: boardUnit,
  k,
  onDone,
  onCancel,
}: Props) {
  const unit = boardUnit / (place?.scale ?? 1); // points are in the step's own coordinates
  const layer = useRef<HTMLDivElement>(null);
  const space = useRef<SVGGElement>(null);
  const [points, setPoints] = useState<Pt[]>([]); // pen: its anchors; pencil: the stroke; others: start and end
  const [hover, setHover] = useState<Pt | null>(null);
  const [down, setDown] = useState<number | null>(null); // the finger or mouse that is drawing; any other is ignored
  const pen = kind === "pen";
  const near = (p: Pt, q: Pt, d: number) => Math.hypot(p[0] - q[0], p[1] - q[1]) < d * unit;

  const box = ([a, b]: Pt[]): [number, number, number, number] => [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.abs(a[0] - b[0]),
    Math.abs(a[1] - b[1]),
  ];
  /** Shift: a square, a circle, or a line at 45° steps. */
  const snap = (a: Pt, b: Pt, shift: boolean): Pt => {
    if (!shift) return b;
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    if (kind === "line") {
      const t = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4),
        d = Math.hypot(dx, dy);
      return [a[0] + d * Math.cos(t), a[1] + d * Math.sin(t)];
    }
    const d = Math.max(Math.abs(dx), Math.abs(dy));
    return [a[0] + (dx < 0 ? -d : d), a[1] + (dy < 0 ? -d : d)];
  };
  const finishPen = (pts: Pt[], closed: boolean) =>
    pts.length > 1 ? onDone({ kind: "pen", points: pts, closed }) : onCancel();
  /** A click without a drag, or Enter, still gives a shape of a useful size. */
  const drop = ([x, y]: Pt) => {
    if (kind === "text") onDone({ kind, at: [x, y] });
    else if (kind === "line") onDone({ kind, from: [x - 150 * k, y], to: [x + 150 * k, y] });
    else if (kind === "rectangle" || kind === "ellipse")
      onDone({ kind, box: [x - 100 * k, y - 100 * k, 200 * k, 200 * k] });
  };

  useImperativeHandle(control, () => ({
    started: () => pen && points.length > 0,
    undo: () => {
      if (pen && points.length) setPoints(points.slice(0, -1));
      else onCancel();
    },
    /** Keeps an unfinished path when the person moves on. False when there is nothing to keep. */
    finish: () => {
      if (!pen || points.length < 2) return false;
      finishPen(points, false);
      return true;
    },
  }));
  useEffect(() => {
    layer.current?.focus({ preventScroll: true });
  }, []); // so Enter, Backspace and Escape reach it

  const at = (e: PointerEvent): Pt => [...toLocal(space.current!, e)];
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || down !== null) return;
    e.preventDefault(); // or a tap goes on to the art underneath and takes the focus with it
    const p = at(e);
    if (pen && points.length > 1 && near(p, points[0], 16)) return finishPen(points, true);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDown(e.pointerId);
    if (pen) setPoints([...points, p]);
    else setPoints([p, p]);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (down !== null && down !== e.pointerId) return;
    const p = at(e);
    setHover(p);
    if (down === null) return;
    if (pen)
      setPoints((ps) => {
        const [x, y] = ps[ps.length - 1];
        return [...ps.slice(0, -1), near(p, [x, y], 6) ? [x, y] : [x, y, p[0] - x, p[1] - y]];
      });
    else if (kind === "pencil") setPoints((ps) => [...ps, p]);
    else setPoints((ps) => [ps[0], snap(ps[0], p, e.shiftKey)]);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (down !== e.pointerId) return;
    setDown(null);
    if (e.pointerType !== "mouse") setHover(null); // a lifted finger points nowhere
    if (pen) return;
    // Use the release position: the last move may not have rendered.
    const [a] = points,
      end = at(e),
      b = kind === "pencil" ? end : snap(a, end, e.shiftKey);
    if (kind === "pencil") {
      const stroke = [...points, end];
      const few = simplify(stroke, 4 * unit),
        long = stroke
          .slice(1)
          .reduce((sum, p, i) => sum + Math.hypot(p[0] - stroke[i][0], p[1] - stroke[i][1]), 0);
      // Ending near the start closes it, but a small "c" does that too: the gap must also be small for its size.
      const closed =
          few.length > 3 && near(a, b, 30) && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.15 * long,
        pts = markCorners(stroke, few, 14 * unit, closed);
      if (pts.length > 1 && stroke.some((p) => !near(p, a, 6)))
        onDone({ kind, points: closed ? pts.slice(0, -1) : pts, closed });
      else setPoints([]);
    } else if (kind === "text" || near(a, b, 6)) drop(a);
    else if (kind === "line") onDone({ kind, from: a, to: b });
    else if (kind === "rectangle" || kind === "ellipse") onDone({ kind, box: box([a, b]) });
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e) => {
      // Boxes keep their own keys and buttons keep Enter, but Backspace means nothing to a button; Escape always puts the tool down.
      const own =
        e.key === "Backspace" || e.key === "Delete"
          ? "input, textarea"
          : "input, textarea, button, summary";
      if (e.key !== "Escape" && (e.target as Element | null)?.closest?.(own)) return;
      if (e.key === "Escape") {
        if (pen && points.length > 1) finishPen(points, false);
        else onCancel();
      } else if (e.key === "Enter") {
        if (pen) finishPen(points, false);
        else if (layer.current && space.current) {
          const r = layer.current.getBoundingClientRect();
          drop([
            ...toLocal(space.current, { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }),
          ]);
        }
      } else if (e.key === "Backspace" || e.key === "Delete") {
        // Handled here for every tool, so it never deletes the step behind.
        if (pen) setPoints(points.slice(0, -1));
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const line = {
    fill: "none",
    stroke: KNOB,
    strokeWidth: 2.5 * unit,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  const [x, y, w, h] = points.length > 1 && !pen && kind !== "pencil" ? box(points) : [0, 0, 0, 0];
  return (
    <div
      ref={layer}
      tabIndex={-1}
      className="st-draw"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => {
        if (down !== e.pointerId) return;
        setDown(null);
        if (!pen) setPoints([]);
      }}
      onDoubleClick={() => {
        if (pen) finishPen(points.slice(0, -1), false);
      }}
    >
      <svg viewBox={viewBox} aria-hidden="true">
        <g ref={space} transform={placeTransform(place)}>
          {points.length > 1 && kind === "rectangle" && (
            <rect x={x} y={y} width={w} height={h} {...line} />
          )}
          {points.length > 1 && kind === "ellipse" && (
            <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...line} />
          )}
          {points.length > 1 && kind === "line" && (
            <line
              x1={points[0][0]}
              y1={points[0][1]}
              x2={points[1][0]}
              y2={points[1][1]}
              {...line}
            />
          )}
          {kind === "pencil" && <path d={shapePath(points, false, false)} {...line} />}
          {pen && points.length > 0 && (
            <>
              <path
                d={shapePath(hover && down === null ? [...points, hover] : points, false, false)}
                {...line}
              />
              {points.map((p, i) => (
                <g key={i}>
                  {p.length === 4 && (
                    <line
                      x1={p[0] - p[2]}
                      y1={p[1] - p[3]}
                      x2={p[0] + p[2]}
                      y2={p[1] + p[3]}
                      {...line}
                      strokeWidth={1.5 * unit}
                      opacity={0.6}
                    />
                  )}
                  <circle
                    cx={p[0]}
                    cy={p[1]}
                    r={
                      (i === 0 && points.length > 1 && hover && near(hover, p, 16) ? 12 : 6) * unit
                    }
                    fill="#fff"
                    stroke={KNOB}
                    strokeWidth={2.5 * unit}
                  />
                </g>
              ))}
            </>
          )}
        </g>
      </svg>
    </div>
  );
}

/** Listens on the element itself. React would send events from shapes drawn into it by a portal to the portal's owner instead. */
export function useListeners(target: Element | null, on: Record<string, (e: never) => void>) {
  const latest = useRef(on);
  useEffect(() => {
    latest.current = on;
  });
  const types = Object.keys(on).join(" ");
  useEffect(() => {
    if (!target) return;
    const call = (e: Event) => latest.current[e.type]?.(e as never);
    types.split(" ").forEach((t) => target.addEventListener(t, call));
    return () => types.split(" ").forEach((t) => target.removeEventListener(t, call));
  }, [target, types]);
}

/** The outline of what is drawn in `target`, in its own coordinates, kept current as it changes. */
export function useOutline(target: SVGGElement | null) {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    if (!target) return;
    const measure = () => {
      const b = target.getBBox();
      setBox((was) =>
        was && was.x === b.x && was.y === b.y && was.w === b.width && was.h === b.height
          ? was
          : { x: b.x, y: b.y, w: b.width, h: b.height },
      );
    };
    const seen = new MutationObserver(measure);
    seen.observe(target, { subtree: true, childList: true, attributes: true, characterData: true });
    measure();
    return () => {
      seen.disconnect();
      setBox(null);
    };
  }, [target]);
  return box;
}

/** Corners to resize and a knob to turn the whole step, all about its centre. */
export function Frame({
  box,
  place,
  unit,
  view,
  onStart,
  onChange,
  onEnd,
  onCancel,
}: {
  box: Box;
  place: Place;
  unit: number;
  view: Box;
  onStart: () => void;
  onChange: (p: Place) => void;
  onEnd?: (p: Place) => void;
  onCancel?: () => void;
}) {
  const root = useRef<SVGGElement>(null);
  const from = useRef<{
    id: number;
    p: readonly [number, number];
    place: Place;
    last: Place;
    moved: boolean;
  } | null>(null);
  const [inside, setInside] = useState<boolean | null>(null); // where the turn knob was when it was taken hold of
  const pad = (14 * unit) / place.scale;
  const corner = (sx: number, sy: number) =>
    placePoint(place, place.cx + sx * (box.w / 2 + pad), place.cy + sy * (box.h / 2 + pad));
  const corners = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  const knob = (out: number) =>
    placePoint(place, place.cx, place.cy - box.h / 2 - out * (pad + (44 * unit) / place.scale));
  const above = knob(1),
    seen =
      above[0] > view.x &&
      above[0] < view.x + view.w &&
      above[1] > view.y &&
      above[1] < view.y + view.h;
  // Past the canvas's edge it could be out of reach: inside the shape then, or under one too short to hold it clear of the centre.
  const gap = pad + (44 * unit) / place.scale,
    within = box.h > 4 * gap ? knob(-1) : placePoint(place, place.cx, place.cy + box.h / 2 + gap);
  const top = (inside ?? !seen) ? within : above;
  const centre = [place.cx + place.x, place.cy + place.y];
  const down = (e: PointerEvent<SVGElement>) => {
    if (e.button || from.current || !root.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = {
      id: e.pointerId,
      p: toLocal(root.current, e),
      place,
      last: place,
      moved: false,
    };
    setInside(!seen);
  };
  const move = (e: PointerEvent<SVGElement>, turn: boolean) => {
    const start = from.current;
    if (!start || start.id !== e.pointerId || !root.current) return;
    const [x, y] = toLocal(root.current, e),
      dx = x - centre[0],
      dy = y - centre[1];
    if (!start.moved) {
      if (Math.hypot(x - start.p[0], y - start.p[1]) < 2 * unit) return;
      start.moved = true;
      onStart();
    }
    if (turn) {
      const was = Math.atan2(start.p[0] - centre[0], centre[1] - start.p[1]),
        by = ((Math.atan2(dx, -dy) - was) * 180) / Math.PI;
      const deg = ((((start.place.rotate + by + 180) % 360) + 360) % 360) - 180,
        step = e.shiftKey ? 15 : 1;
      start.last = { ...start.place, rotate: Math.round(deg / step) * step };
      return onChange(start.last);
    }
    const was = Math.hypot(start.p[0] - centre[0], start.p[1] - centre[1]) || 1;
    const scale = Math.round(start.place.scale * (Math.hypot(dx, dy) / was) * 1000) / 1000;
    start.last = { ...start.place, scale: Math.min(10, Math.max(0.05, scale)) };
    onChange(start.last);
  };
  const finish = (e: PointerEvent<SVGElement>, then?: (last: Place) => void) => {
    const start = from.current;
    if (start?.id !== e.pointerId) return;
    from.current = null;
    setInside(null);
    if (start.moved) then?.(start.last);
  };
  const up = (e: PointerEvent<SVGElement>) => finish(e, onEnd),
    cancel = (e: PointerEvent<SVGElement>) => finish(e, onCancel);
  return (
    <g ref={root} className="st-frame">
      <polygon
        points={corners.map((c) => c.join(",")).join(" ")}
        fill="none"
        stroke="#fff"
        strokeWidth={3.5 * unit}
        opacity={0.7}
      />
      <polygon
        points={corners.map((c) => c.join(",")).join(" ")}
        fill="none"
        stroke={KNOB}
        strokeWidth={1.5 * unit}
      />
      {corners.map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${place.rotate}) scale(${unit})`}>
          <rect
            x={-7}
            y={-7}
            width={14}
            height={14}
            rx={2}
            fill="#fff"
            stroke={KNOB}
            strokeWidth={2.5}
          />
          <circle
            className="st-grab"
            r={26}
            fill="transparent"
            style={{ cursor: i % 2 ? "nesw-resize" : "nwse-resize" }}
            onPointerDown={down}
            onPointerMove={(e) => move(e, false)}
            onPointerUp={up}
            onPointerCancel={cancel}
          />
        </g>
      ))}
      <g transform={`translate(${top[0]} ${top[1]}) scale(${unit})`}>
        {/* White like the corners: these change the whole, violet knobs shape it */}
        <circle r={9} fill="#fff" stroke={KNOB} strokeWidth={3} />
        <circle
          className="st-grab"
          r={26}
          fill="transparent"
          style={{ cursor: "grab" }}
          onPointerDown={down}
          onPointerMove={(e) => move(e, true)}
          onPointerUp={up}
          onPointerCancel={cancel}
        />
      </g>
    </g>
  );
}
