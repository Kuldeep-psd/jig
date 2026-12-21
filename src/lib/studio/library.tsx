"use client";
// Jig's component catalog. The model never draws the artwork: it composes a Tool from these
// parts, and the person makes the artwork by operating it. Shapes are the live preview of what
// the tool will add; handles sit on the canvas and write the tool's $variables.
import {
  cloneElement,
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as RPointerEvent,
  type ReactElement,
  type ReactNode,
  type SVGProps,
} from "react";
import { createPortal } from "react-dom";
import {
  createLibrary,
  defineComponent,
  isReactiveAssign,
  mergeStatements,
  reactive,
  Renderer,
  useStateField,
} from "@openuidev/react-lang";
import { library as baseLibrary } from "@openuidev/intelligent-ui-library";
import { z } from "zod/v4";

import {
  bounds,
  clampSide,
  cos,
  hasCurve,
  HOME,
  insertPoint,
  isHalf,
  joinMirrored,
  middle,
  placeTransform,
  polar,
  pull,
  shapePath,
  sin,
  toPts,
  type CanvasSize,
  type FoldLine,
  type Place,
  type Pt,
} from "./geometry";
import { Details } from "./details";
import { pullCursor, settleSoon } from "./knobs";
import { Icon, ICONS, KNOB, KNOB_EDGE, KNOB_HI, PipFace } from "./look";
import {
  DRAW_KINDS,
  assumptions,
  controlPieces,
  isBackground,
  pathLines,
  tips,
  type Tip,
} from "./program";
import { functions } from "./functions";
import { Header, wheelAcross } from "./header";
import { ColourField } from "./colour-field";
import { NumberField } from "./number-field";

/** What is picked out in the panel: one knob's values, or one control. */
export type Detail = { handle: number; link: string } | undefined;
const linkOf = (d: Detail) => d?.link;
// ---------- Host context: where a tool draws, and what Apply does ----------
export type StudioHost = {
  previewLayer: SVGGElement | null;
  handleLayer: SVGGElement | null;
  apply: (title: string) => void;
  cancel: () => void;
  editing: boolean;
  /** Deletes the step being edited. */
  remove?: () => void;
  /** A committed layer: draw the shapes only, no handles or card. */
  frozen?: boolean;
  /** The open reply's program text: Compare derives each option's tool program from it. */
  program?: string;
  /** Where Compare lays out its options (covers the canvas). */
  compareLayer?: HTMLElement | null;
  /** Whether the numbers behind the knobs show. Without it they always do. */
  /** The drawing so far, as SVG markup, for each option's preview. */
  drawingMarkup?: () => string;
  /** The person's current $variable values: option previews and picks start from these. */
  state?: Record<string, unknown>;
  /** Leaving a comparison returns to the tool it was made from. */
  back?: boolean;
  /** The reply is still arriving: options are not ready to pick. */
  streaming?: boolean;
  /** Whether the open tool follows the current time; undefined until decided. Outlives the remount when a tool is changed. */
  follow?: { current: boolean | undefined };
  /** True while the clock itself is writing, so its ticks are not taken for the person's changes. */
  ticking?: { current: boolean };
  /** Call before a change that is not a value, so undo can return to now. */
  note?: () => void;
  canvas?: CanvasSize;
  /** Canvas units per knob unit, so knobs stay the same size on screen; turn keeps their labels upright. */
  unit?: number;
  turn?: number;
  /** Shows a size being tried out (held still while a knob is down), or null to go back. */
  sizing?: (size: CanvasSize | null, dragging?: boolean) => void;
  resize?: (size: CanvasSize) => void;
  /** Overview first: which piece the person has gone into, if any, and which of its values is picked out. `away` are knobs too far off to show from there. */
  zoom?: {
    piece: string | null;
    away: number[];
    go: (piece: string | null) => void;
    detail: Detail;
    show: (d: Detail) => void;
  };
  /** Where the whole step sits. */
  place?: Place;
  position?: {
    place: Place | null;
    set: (p: Place) => void;
    order: (by: 1 | -1) => void;
    canRaise: boolean;
    canLower: boolean;
    duplicate: () => void;
  };
  /** The colours the person mixed, by control. Outlives the remount when a tool is changed. */
  mixed?: { current: Map<string, string> };
  /** How far down the panel they are. Outlives the remount when a tool is changed. */
  scroll?: { current: number };
  /** What is arriving right now, in a few words, e.g. "Drawing the shapes". */
  busy?: string;
  /** While a new tool streams in: what has arrived so far, as a list the card carries on once OpenUI draws it. */
  progress?: ReactNode;
  /** Opens a tool program with these $variable values, editable. */
  pick?: (program: string, state: Record<string, unknown>) => void;
};
export const StudioContext = createContext<StudioHost | null>(null);
const useHost = () => useContext(StudioContext);

const num = (v: unknown, fallback = 0) =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
/** Screen to the element's own coordinates: canvas units, or the step's own when it has been moved or turned. */
export const toLocal = (el: SVGGraphicsElement, e: { clientX: number; clientY: number }) => {
  const m = el.getScreenCTM();
  if (!m) return [0, 0] as const;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
  return [p.x, p.y] as const;
};

// ---------- Shapes (the preview the tool will add) ----------
const paint = {
  fill: z.string().optional(),
  stroke: z.string().optional(),
  strokeWidth: z.number().optional(),
};
const paintAttrs = (
  p: { fill?: unknown; stroke?: unknown; strokeWidth?: unknown },
  filled: boolean,
) => ({
  fill: str(p.fill) ?? (filled ? "#111" : "none"),
  stroke: str(p.stroke) ?? (filled ? "none" : "#111"),
  strokeWidth: num(p.strokeWidth, filled && !str(p.stroke) ? 0 : 4),
});

const Circle = defineComponent({
  name: "Circle",
  description:
    'Circle at cx,cy with radius r. Filled black unless fill/stroke are set; give fill "none" plus a stroke for a ring.',
  props: z.object({ cx: z.number(), cy: z.number(), r: z.number(), ...paint }),
  component: ({ props }) => (
    <circle
      cx={num(props.cx)}
      cy={num(props.cy)}
      r={Math.max(0, num(props.r))}
      {...paintAttrs(props, true)}
    />
  ),
});
const Ellipse = defineComponent({
  name: "Ellipse",
  description: "Ellipse at cx,cy with horizontal radius rx and vertical radius ry.",
  props: z.object({ cx: z.number(), cy: z.number(), rx: z.number(), ry: z.number(), ...paint }),
  component: ({ props }) => (
    <ellipse
      cx={num(props.cx)}
      cy={num(props.cy)}
      rx={Math.max(0, num(props.rx))}
      ry={Math.max(0, num(props.ry))}
      {...paintAttrs(props, true)}
    />
  ),
});
const Polygon = defineComponent({
  name: "Polygon",
  description:
    "A regular shape with straight sides: 3 is a triangle, 5 a pentagon, 6 a hexagon. r is the distance from cx,cy to its corners. The first corner points straight up; turn rotates it, in degrees; round is the radius of its corners. Give sides a $variable and a CountHandle.",
  props: z.object({
    cx: z.number(),
    cy: z.number(),
    r: z.number(),
    sides: z.number(),
    ...paint,
    turn: z.number().optional(),
    round: z.number().optional(),
  }),
  component: ({ props }) => {
    const sides = Math.min(100, Math.max(3, Math.round(num(props.sides, 3))));
    return (
      <path
        d={shapePath(
          Array.from({ length: sides }, (_, i) => [
            ...polar(
              num(props.cx),
              num(props.cy),
              Math.max(0, num(props.r)),
              num(props.turn) + (i * 360) / sides,
            ),
          ]),
          true,
          false,
          num(props.round),
        )}
        {...paintAttrs(props, true)}
      />
    );
  },
});
const Rect = defineComponent({
  name: "Rect",
  description: "Rectangle; rx rounds the corners.",
  props: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    rx: z.number().optional(),
    ...paint,
  }),
  component: ({ props }) => (
    <rect
      x={num(props.x)}
      y={num(props.y)}
      width={Math.max(0, num(props.width))}
      height={Math.max(0, num(props.height))}
      rx={num(props.rx)}
      {...paintAttrs(props, true)}
    />
  ),
});
const Line = defineComponent({
  name: "Line",
  description:
    'Straight stroke. cap "butt" gives square ends, the default "round" gives rounded ends.',
  props: z.object({
    x1: z.number(),
    y1: z.number(),
    x2: z.number(),
    y2: z.number(),
    stroke: z.string().optional(),
    strokeWidth: z.number().optional(),
    cap: z.enum(["round", "butt", "square"]).optional(),
  }),
  component: ({ props }) => (
    <line
      x1={num(props.x1)}
      y1={num(props.y1)}
      x2={num(props.x2)}
      y2={num(props.y2)}
      stroke={str(props.stroke) ?? "#111"}
      strokeWidth={num(props.strokeWidth, 4)}
      strokeLinecap={props.cap ?? "round"}
    />
  ),
});
const Path = defineComponent({
  name: "Path",
  description: "Any outline as SVG path data d.",
  props: z.object({ d: z.string(), ...paint }),
  component: ({ props }) => (
    <path d={str(props.d)} {...paintAttrs(props, true)} strokeLinejoin="round" />
  ),
});
const Text = defineComponent({
  name: "Text",
  description:
    'Text centred on x,y. weight 400 to 900; font "sans", "serif", "mono" or "condensed".',
  props: z.object({
    x: z.number(),
    y: z.number(),
    text: z.string(),
    size: z.number().optional(),
    fill: z.string().optional(),
    weight: z.number().optional(),
    font: z.enum(["sans", "serif", "mono", "condensed"]).optional(),
  }),
  component: ({ props }) => (
    <text
      x={num(props.x)}
      y={num(props.y)}
      fontSize={num(props.size, 48)}
      fill={str(props.fill) ?? "#111"}
      fontWeight={num(props.weight, 500)}
      fontFamily={FONTS[props.font ?? "sans"]}
      textAnchor="middle"
      dominantBaseline="central"
    >
      {String(props.text ?? "")}
    </text>
  ),
});
const FONTS = {
  sans: "Helvetica Neue, Helvetica, Arial, sans-serif",
  serif: "Georgia, Times New Roman, serif",
  mono: "ui-monospace, Menlo, monospace",
  condensed: "Avenir Next Condensed, Arial Narrow, sans-serif-condensed, sans-serif",
} as const;

const Bar = defineComponent({
  name: "Bar",
  description:
    "A bar pointing from a pivot cx,cy at angle (degrees clockwise from 12 o'clock): length in front of the pivot, tail behind it, width at the pivot, tipWidth at the far end (smaller tapers it). For hands, needles, spokes, rays.",
  props: z.object({
    cx: z.number(),
    cy: z.number(),
    angle: z.number(),
    length: z.number(),
    width: z.number(),
    tail: z.number().optional(),
    tipWidth: z.number().optional(),
    fill: z.string().optional(),
  }),
  component: ({ props }) => {
    const cx = num(props.cx),
      cy = num(props.cy),
      a = num(props.angle),
      L = num(props.length),
      w = num(props.width, 8) / 2;
    const tw = num(props.tipWidth, num(props.width, 8)) / 2,
      t = num(props.tail);
    const d = `M ${-w} ${t} L ${w} ${t} L ${tw} ${-L} L ${-tw} ${-L} Z`;
    return (
      <path
        d={d}
        transform={`translate(${cx} ${cy}) rotate(${a})`}
        fill={str(props.fill) ?? "#111"}
      />
    );
  },
});
/** The line a Mirror folds across, for a Shape that is half of one outline. Null inside anything that moves or cuts its shapes. */
const Fold = createContext<(FoldLine & { copy: boolean }) | null>(null);
const Shape = defineComponent({
  name: "Shape",
  description:
    "An outline through points [[x,y], ...]: closed makes a filled shape, smooth curves it through the points. A point may carry its own curve handle, [x, y, dx, dy]; [x, y, 0, 0] is a sharp corner. round is a radius for the corners when smooth is off. Write the points from $variables that are measurements ($length, $width), or, for an outline with none, bind points to one $variable list with a PointsHandle.",
  props: z.object({
    points: z.array(z.array(z.number())),
    closed: z.boolean().optional(),
    smooth: z.boolean().optional(),
    ...paint,
    round: z.number().optional(),
  }),
  component: function ShapeView({ props }) {
    const fold = useContext(Fold),
      half = toPts(props.points),
      // Two halves that only touch leave a hairline between them, so they are drawn as one outline.
      joins = !!fold && isHalf(half, fold);
    if (joins && fold.copy) return null;
    const closed = joins || (props.closed ?? true),
      pts = joins ? joinMirrored(half, !!props.smooth, fold) : half;
    return (
      <path
        d={shapePath(pts, closed, !!props.smooth, num(props.round))}
        {...paintAttrs(props, closed)}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    );
  },
});
const Backdrop = defineComponent({
  name: "Backdrop",
  description:
    "A band of colour across the whole canvas that always reaches its edges, even after the canvas is resized. Leave out top or bottom to run to that edge: Backdrop($sky) covers everything, Backdrop($sea, $horizon) fills from $horizon down. For backgrounds, skies, sea, ground and floors; never use a Rect for those.",
  props: z.object({ fill: z.string(), top: z.number().optional(), bottom: z.number().optional() }),
  component: function BackdropView({ props }) {
    const { x, y, w, h } = bounds(useHost()?.canvas ?? HOME),
      top = num(props.top, y),
      bottom = num(props.bottom, y + h);
    return (
      <rect
        data-backdrop=""
        x={x}
        y={top}
        width={w}
        height={Math.max(0, bottom - top)}
        fill={str(props.fill) ?? "#fff"}
      />
    );
  },
});
const basicShapes = [Circle, Ellipse, Polygon, Rect, Line, Path, Shape, Text, Bar];
const basic = z.union(
  basicShapes.map((s) => s.ref) as [typeof Circle.ref, ...(typeof Circle.ref)[]],
);

const Group = defineComponent({
  name: "Group",
  description: 'Shapes moved together; transform like "rotate(30 500 500)" or "translate(10 0)".',
  props: z.object({
    children: z.array(basic),
    transform: z.string().optional(),
    opacity: z.number().optional(),
  }),
  component: ({ props, renderNode }) => (
    <g
      transform={str(props.transform)}
      opacity={props.opacity == null ? undefined : num(props.opacity)}
    >
      {props.transform ? (
        <Fold.Provider value={null}>{renderNode(props.children)}</Fold.Provider>
      ) : (
        renderNode(props.children)
      )}
    </g>
  ),
});
const Cut = defineComponent({
  name: "Cut",
  description:
    'Draws shapes with holes cut clean through them wherever a shape in holes covers them, like Illustrator\'s minus front: a crescent (a circle with an offset circle cut out), a ring, windows, a keyhole, a bite. A notch or wedge (a lily pad, a pie with a slice out, an open mouth) is a three-point Shape from the centre out past the edge: Group([Shape([[500, 500], [440, -20], [560, -20]], true, false, "#000000")], "rotate(" + $turn + " 500 500)"). Never a Polygon, which is centred and cuts the middle out. What is behind shows through the holes; the holes\' own colours do not matter.',
  props: z.object({
    shapes: z.array(z.union([basic, Group.ref])),
    holes: z.array(z.union([basic, Group.ref])),
  }),
  component: function CutView({ props, renderNode }) {
    const id = useId(),
      far = { x: -10000, y: -10000, width: 20000, height: 20000 };
    return (
      <Fold.Provider value={null}>
        <g>
          <filter id={`${id}f`} filterUnits="userSpaceOnUse" {...far}>
            <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" />
          </filter>
          <mask id={id} maskUnits="userSpaceOnUse" {...far}>
            <rect {...far} fill="#fff" />
            <g filter={`url(#${id}f)`}>{renderNode(props.holes)}</g>
          </mask>
          <g mask={`url(#${id})`}>{renderNode(props.shapes)}</g>
        </g>
      </Fold.Provider>
    );
  },
});
const Radial = defineComponent({
  name: "Radial",
  description:
    "Repeats its children count times around cx,cy, evenly, like Illustrator's rotate-copies: petals, spokes, gear teeth, rays, ticks. Draw the children once at the 12 o'clock position. skipEvery leaves out every Nth copy (count 60 with skipEvery 5 leaves a gap every 5th). startAngle turns the whole ring.",
  props: z.object({
    count: z.number(),
    cx: z.number(),
    cy: z.number(),
    children: z.array(z.union([basic, Group.ref, Cut.ref])),
    skipEvery: z.number().optional(),
    startAngle: z.number().optional(),
  }),
  component: ({ props, renderNode }) => {
    const n = Math.max(0, Math.min(360, Math.round(num(props.count)))),
      skip = Math.round(num(props.skipEvery));
    const cx = num(props.cx),
      cy = num(props.cy),
      a0 = num(props.startAngle);
    const kids = <Fold.Provider value={null}>{renderNode(props.children)}</Fold.Provider>;
    return (
      <g>
        {Array.from({ length: n }, (_, i) =>
          skip > 0 && i % skip === 0 ? null : (
            <g key={i} transform={`rotate(${a0 + (i * 360) / (n || 1)} ${cx} ${cy})`}>
              {kids}
            </g>
          ),
        )}
      </g>
    );
  },
});
const Along = defineComponent({
  name: "Along",
  description:
    "Repeats its children count times, evenly spaced along the smooth line through points [[x,y], ...]: birds on a flight path, beads, footprints, trees along a ridge, stitches. Draw the children once around 0,0. turn true makes each copy face along the line (drawn pointing right). Use this, not one shape per point, whenever things follow a line the person drew.",
  props: z.object({
    points: z.array(z.array(z.number())),
    count: z.number(),
    children: z.array(z.union([basic, Group.ref, Cut.ref])),
    turn: z.boolean().optional(),
  }),
  component: function AlongView({ props, renderNode }) {
    const d = shapePath(toPts(props.points), false, true),
      n = Math.max(0, Math.min(200, Math.round(num(props.count, 1))));
    const spots = useMemo(() => {
      if (!d) return [];
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      const total = path.getTotalLength();
      return Array.from({ length: n }, (_, i) => {
        const at = n > 1 ? (i * total) / (n - 1) : total / 2,
          p = path.getPointAtLength(at),
          a = path.getPointAtLength(Math.max(0, at - 1)),
          b = path.getPointAtLength(Math.min(total, at + 1));
        return { x: p.x, y: p.y, deg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
      });
    }, [d, n]);
    const kids = renderNode(props.children);
    return (
      <g>
        {spots.map((s, i) => (
          <g key={i} transform={`translate(${s.x} ${s.y})${props.turn ? ` rotate(${s.deg})` : ""}`}>
            {kids}
          </g>
        ))}
      </g>
    );
  },
});
const Mirror = defineComponent({
  name: "Mirror",
  description:
    'Draws its children and their mirror image across a line: axis "vertical" flips across x = at (left-right symmetry), "horizontal" across y = at. Draw one half; the other follows every edit. A Shape that starts and ends on that line joins its image into one outline.',
  props: z.object({
    axis: z.enum(["vertical", "horizontal"]),
    at: z.number(),
    children: z.array(z.union([basic, Group.ref, Cut.ref, Radial.ref])),
  }),
  component: ({ props, renderNode }) => {
    const a = num(props.at, 500),
      across = props.axis === "horizontal",
      kids = renderNode(props.children);
    return (
      <g>
        <Fold.Provider value={{ across, at: a, copy: false }}>{kids}</Fold.Provider>
        <g
          transform={
            across ? `translate(0 ${2 * a}) scale(1 -1)` : `translate(${2 * a} 0) scale(-1 1)`
          }
        >
          <Fold.Provider value={{ across, at: a, copy: true }}>{kids}</Fold.Provider>
        </g>
      </g>
    );
  },
});
const Repeat = defineComponent({
  name: "Repeat",
  description:
    "Repeats its children count times in a line, each copy moved dx,dy further. For stripes, rows of dots, fences, steps.",
  props: z.object({
    count: z.number(),
    dx: z.number(),
    dy: z.number(),
    children: z.array(z.union([basic, Group.ref, Cut.ref])),
  }),
  component: ({ props, renderNode }) => {
    const n = Math.max(0, Math.min(200, Math.round(num(props.count)))),
      kids = renderNode(props.children);
    return (
      <g>
        {Array.from({ length: n }, (_, i) => (
          <g key={i} transform={`translate(${i * num(props.dx)} ${i * num(props.dy)})`}>
            {kids}
          </g>
        ))}
      </g>
    );
  },
});
const RadialLabels = defineComponent({
  name: "RadialLabels",
  description:
    "Upright labels spaced evenly round a circle of radius r, the first at 12 o'clock, then clockwise. For numerals, compass points, labels round a badge.",
  props: z.object({
    labels: z.array(z.string()),
    cx: z.number(),
    cy: z.number(),
    r: z.number(),
    size: z.number().optional(),
    fill: z.string().optional(),
    weight: z.number().optional(),
    font: z.enum(["sans", "serif", "mono", "condensed"]).optional(),
  }),
  component: ({ props }) => {
    const labels = Array.isArray(props.labels) ? props.labels : [];
    return (
      <g>
        {labels.map((t, i) => {
          const [x, y] = polar(
            num(props.cx),
            num(props.cy),
            num(props.r),
            (i * 360) / labels.length,
          );
          return (
            <text
              key={i}
              x={x}
              y={y}
              fontSize={num(props.size, 56)}
              fill={str(props.fill) ?? "#111"}
              fontWeight={num(props.weight, 500)}
              fontFamily={FONTS[props.font ?? "sans"]}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {t}
            </text>
          );
        })}
      </g>
    );
  },
});

// ---------- Handles (direct manipulation on the canvas) ----------
/** The knob nearest a point, or the frame's corner. Where they stand close their touch areas overlap, and the one drawn last would take every press. */
function nearestHit(layer: Element | null | undefined, x: number, y: number) {
  let best: Element | null = null,
    least = Infinity;
  for (const hit of layer
    ?.closest("svg")
    ?.querySelectorAll(
      ".ts-knob:is(:not([data-waits]), [data-lit], .is-linked) .ts-hit, .st-grab",
    ) ?? []) {
    const b = hit.getBoundingClientRect(),
      far = Math.hypot(b.x + b.width / 2 - x, b.y + b.height / 2 - y);
    if (far < least) {
      least = far;
      best = hit;
    }
  }
  return best;
}
// One drag helper: pointer capture, canvas coordinates, a live readout.
function useDrag(onMove: (x: number, y: number) => void, link?: string) {
  const host = useHost();
  const [active, setActive] = useState(false);
  const from = useRef<[number, number] | null>(null); // where a press began, until it turns into a drag
  const off = useRef([0, 0]); // from the pointer to the knob's centre, so it doesn't jump to the pointer
  const bind = {
    onPointerDown: (e: RPointerEvent<SVGElement>) => {
      if (!host?.handleLayer || e.button) return;
      e.stopPropagation();
      const near = e.currentTarget.matches(".ts-hit")
        ? nearestHit(host.handleLayer, e.clientX, e.clientY)
        : null;
      if (near && near !== e.currentTarget) {
        near.dispatchEvent(new window.PointerEvent("pointerdown", e.nativeEvent));
        return;
      }
      (e.target as Element).setPointerCapture(e.pointerId);
      setActive(true);
      from.current = [e.clientX, e.clientY];
      const b = e.currentTarget.getBoundingClientRect();
      off.current = [b.x + b.width / 2 - e.clientX, b.y + b.height / 2 - e.clientY];
    },
    onPointerMove: (e: RPointerEvent<SVGElement>) => {
      if (
        !active ||
        !host?.handleLayer ||
        (from.current && Math.hypot(e.clientX - from.current[0], e.clientY - from.current[1]) < 3)
      )
        return;
      from.current = null;
      // A knob stops short of the panel, or it could not be taken back. A canvas edge comes back by itself.
      const panel = host.handleLayer
        .closest(".st-stage:not(:has(.is-sizing))")
        ?.querySelector(".st-panel")
        ?.getBoundingClientRect();
      const at = e.clientX + off.current[0],
        clientX = panel?.width ? Math.min(at, panel.left - 16) : at;
      const [x, y] = toLocal(host.handleLayer, { clientX, clientY: e.clientY + off.current[1] });
      onMove(x, y);
    },
    onPointerUp: (e: RPointerEvent<SVGElement>) => {
      const handle =
          active && from.current && link
            ? (e.target as Element).closest("[data-handle]")?.getAttribute("data-handle")
            : null,
        open = host?.zoom?.detail;
      setActive(false);
      if (handle)
        host?.zoom?.show(
          linkOf(open) === link ? undefined : { handle: Number(handle), link: link! },
        );
    },
    onPointerCancel: () => setActive(false),
  };
  return { active, bind };
}
/** What a knob changes, drawn on the art while it is pointed at or held: violet over a soft white line, so it shows on dark art as well as on paper. */
function Guide({
  children,
  quiet,
}: {
  children: ReactElement<SVGProps<SVGElement>>;
  /** How far it can go, rather than what it is now. */
  quiet?: boolean;
}) {
  const line = {
    vectorEffect: "non-scaling-stroke",
    fill: "none",
    strokeDasharray: quiet ? "4 6" : undefined,
  } as const;
  return (
    <g className="ts-guide" pointerEvents="none">
      {cloneElement(children, {
        ...line,
        stroke: "#fff",
        strokeWidth: 4,
        opacity: quiet ? 0.4 : 0.7,
      })}
      {cloneElement(children, {
        ...line,
        stroke: KNOB,
        strokeWidth: 1.5,
        opacity: quiet ? 0.6 : 1,
      })}
    </g>
  );
}
/** A measuring line from one end to the other, with a stop across each end. */
function Measure({
  from: [x1, y1],
  to: [x2, y2],
}: {
  from: readonly [number, number];
  to: readonly [number, number];
}) {
  const u = 9 * (useHost()?.unit ?? 1),
    far = Math.hypot(x2 - x1, y2 - y1) || 1,
    nx = (-(y2 - y1) / far) * u,
    ny = ((x2 - x1) / far) * u;
  const stop = (x: number, y: number) => `M ${x - nx} ${y - ny} L ${x + nx} ${y + ny}`;
  return (
    <Guide>
      <path d={`M ${x1} ${y1} L ${x2} ${y2} ${stop(x1, y1)} ${stop(x2, y2)}`} />
    </Guide>
  );
}
/** A knob: one plain dot, whatever it does. The pointer shows which way it goes. Pointed at or held, it says its name and value, and its guide shows what it changes. */
function Knob({
  x: atX,
  y: atY,
  label,
  value,
  active,
  bind,
  small,
  pulse,
  link,
  also,
  way,
  cursor,
  size,
}: {
  x: number;
  y: number;
  label?: string;
  value: string;
  active: boolean;
  bind: object;
  small?: boolean;
  pulse?: number;
  link?: string;
  /** Another knob's values that this one changes too. */
  also?: string;
  /** The way it is pulled, outward, in degrees from up. */
  way?: number;
  cursor?: "grab" | "move";
  /** How long what it measures is. Too small on screen, and the knob waits until there is room. */
  size?: number;
}) {
  const host = useHost();
  const [hover, setHover] = useState(false);
  const unit = (host?.unit ?? 1) * (small ? 0.7 : 1),
    turn = host?.turn ?? 0;
  const open = linkOf(host?.zoom?.detail),
    opened = !!open && (open === link || open === also);
  const point = !size && way === undefined && !!link?.includes("."),
    named = !point || active || hover || opened; // an outline can have a hundred points
  const r = active || hover ? 12 : 10;
  useLayoutEffect(() => settleSoon(host?.handleLayer));
  // It lights up only where a press would take it.
  const over = (e: RPointerEvent<SVGElement>) =>
    setHover(
      nearestHit(host?.handleLayer, e.clientX, e.clientY) ===
        e.currentTarget.querySelector(".ts-hit"),
    );
  return (
    <g
      className="ts-knob"
      data-knob={also ? `${link} ${also}` : link}
      data-lit={active ? "hold" : hover ? "hover" : opened ? "open" : undefined}
      data-x={atX}
      data-y={atY}
      data-size={size}
      data-away={way}
      data-unit={unit}
      data-point={point || undefined}
      onPointerEnter={over}
      onPointerMove={over}
      onPointerLeave={() => setHover(false)}
    >
      <g transform={`translate(${atX} ${atY}) rotate(${turn}) scale(${unit})`}>
        <circle
          className="ts-hit"
          r={30}
          fill="transparent"
          style={{
            cursor:
              way !== undefined && !cursor
                ? pullCursor(way - turn)
                : cursor === "grab" && active
                  ? "grabbing"
                  : (cursor ?? "move"),
          }}
          {...bind}
        />
        <g className="ts-dot">
          <g
            key={pulse}
            className={pulse === undefined ? undefined : "ts-detent"}
            pointerEvents="none"
          >
            <circle r={r + 2.5} fill="none" stroke={KNOB_EDGE} strokeWidth={1.5} />
            <circle r={r} fill={active || hover ? KNOB_HI : KNOB} stroke="#fff" strokeWidth={4} />
          </g>
        </g>
        {named && (
          <g className="ts-name" pointerEvents="none">
            <rect
              height={36}
              rx={9}
              fill="#0b0b0e"
              stroke="#fff"
              strokeOpacity={0.25}
              strokeWidth={1.5}
            />
            <text
              x={12}
              y={19}
              fontSize={19}
              fontWeight={500}
              fill="#f4f4f6"
              dominantBaseline="central"
              fontFamily="var(--font-inter), Inter, system-ui, sans-serif"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {label ? <tspan fill="#a3a3af">{label}</tspan> : null}
              <tspan dx={label ? 8 : 0}>{value}</tspan>
            </text>
          </g>
        )}
      </g>
    </g>
  );
}
/** Knobs that sit on the tip of something turned by another knob: the tip sets both. */
const Tips = createContext<(Tip & { sets: unknown })[]>([]);
const fieldName = (statementId: string | undefined, key: string) => `${statementId ?? "h"}.${key}`;
/** The same handles draw twice: as knobs on the art, and as rows of exact values. A string is the knob picked out, for rows that hold many. */
const AsRow = createContext<boolean | string>(false);
const fmt = (v: number) =>
  (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toString();

const PointHandle = defineComponent({
  name: "PointHandle",
  description:
    "Drag to move a point; binds x and y to $variables. Give one of them a plain number to let it move along one line only. Snaps to the canvas centre (500,500) when close.",
  props: z.object({
    x: reactive(z.number()),
    y: reactive(z.number()),
    label: z.string().optional(),
  }),
  component: function PointHandleView({ props, statementId }) {
    const fx = useStateField(fieldName(statementId, "x"), props.x),
      fy = useStateField(fieldName(statementId, "y"), props.y);
    // An axis given as a plain number stays put: the knob runs along a line.
    const freeX = isReactiveAssign(props.x),
      freeY = isReactiveAssign(props.y);
    const x = freeX ? num(fx.value) : num(props.x),
      y = freeY ? num(fy.value) : num(props.y),
      row = useContext(AsRow);
    const host = useHost();
    const { active, bind } = useDrag((px, py) => {
      const snap = !host?.place && Math.hypot(px - 500, py - 500) < 18 * (host?.unit ?? 1); // the canvas's centre, unless the step has been moved off it
      if (freeX) fx.setValue(Math.round(snap ? 500 : px));
      if (freeY) fy.setValue(Math.round(snap ? 500 : py));
    }, statementId);
    if (row) {
      const name = props.label ?? "Point";
      // Two values share one name, over both, so neither has to be cut short.
      if (freeX && freeY)
        return (
          <div className="ui-group">
            <span className="ui-label">{name}</span>
            <div className="ui-pair">
              <NumberField
                link={statementId}
                glyph
                label="X"
                name={`${name} X`}
                value={x}
                set={fx.setValue}
              />
              <NumberField
                link={statementId}
                label="Y"
                name={`${name} Y`}
                value={y}
                set={fy.setValue}
              />
            </div>
          </div>
        );
      return (
        <NumberField
          link={statementId}
          glyph
          label={`${name} ${freeX ? "X" : "Y"}`}
          value={freeX ? x : y}
          set={freeX ? fx.setValue : fy.setValue}
        />
      );
    }
    const { x: left, y: top, w, h } = bounds(host?.canvas ?? HOME);
    return (
      <g className="ts-handle">
        <Guide quiet>
          <path
            d={`${freeY ? `M ${x} ${top} V ${top + h}` : ""} ${freeX ? `M ${left} ${y} H ${left + w}` : ""}`}
          />
        </Guide>
        <Knob
          link={statementId}
          x={x}
          y={y}
          label={props.label}
          value={freeX && freeY ? `${fmt(x)}, ${fmt(y)}` : fmt(freeX ? x : y)}
          active={active}
          bind={bind}
          way={freeX && freeY ? undefined : freeX ? 90 : 0}
        />
      </g>
    );
  },
});
const RadiusHandle = defineComponent({
  name: "RadiusHandle",
  description:
    "Drag outward or inward to set a radius around cx,cy; binds r to a $variable. at is where the knob sits on the circle (degrees, default 135).",
  props: z.object({
    r: reactive(z.number()),
    cx: z.number(),
    cy: z.number(),
    label: z.string().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    at: z.number().optional(),
  }),
  component: function RadiusHandleView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "r"), props.r);
    const cx = num(props.cx),
      cy = num(props.cy),
      r = num(f.value),
      at = num(props.at, 135),
      row = useContext(AsRow);
    const { active, bind } = useDrag(
      (px, py) =>
        f.setValue(
          Math.round(
            Math.min(
              num(props.max, 4000),
              Math.max(num(props.min, 0), Math.hypot(px - cx, py - cy)),
            ),
          ),
        ),
      statementId,
    );
    const [x, y] = polar(cx, cy, r, at);
    if (row)
      return (
        <NumberField
          link={statementId}
          glyph
          label={props.label ?? "Radius"}
          value={r}
          set={f.setValue}
          min={num(props.min, 0)}
          max={num(props.max, 4000)}
        />
      );
    return (
      <g className="ts-handle">
        <Guide quiet>
          <circle cx={cx} cy={cy} r={r} />
        </Guide>
        <Measure from={[cx, cy]} to={[x, y]} />
        <Knob
          link={statementId}
          x={x}
          y={y}
          label={props.label}
          value={fmt(r)}
          active={active}
          bind={bind}
          way={at}
          size={r * 2}
        />
      </g>
    );
  },
});
/** The angle of a point from the centre, in degrees clockwise from 12 o'clock. */
const turnTo = (dx: number, dy: number, snap: number) => {
  const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  return Math.round((snap > 0 ? (Math.round(deg / snap) * snap) % 360 : deg) * 10) / 10;
};
const AngleHandle = defineComponent({
  name: "AngleHandle",
  description:
    "Drag around cx,cy to set an angle (degrees clockwise from 12 o'clock); binds angle to a $variable. The knob sits distance from the centre. snap rounds to steps (6 for minute marks, 30 for hours). With a LengthHandle from the same cx,cy at this same $variable, the two become one knob on the tip that sets both; give them names that start alike, Hour hand angle and Hour hand length.",
  props: z.object({
    angle: reactive(z.number()),
    cx: z.number(),
    cy: z.number(),
    distance: z.number(),
    label: z.string().optional(),
    snap: z.number().optional(),
  }),
  component: function AngleHandleView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "angle"), props.angle);
    const cx = num(props.cx),
      cy = num(props.cy),
      d = num(props.distance, 200),
      a = num(f.value),
      snap = num(props.snap),
      row = useContext(AsRow),
      onTip = useContext(Tips).some((t) => t.angle === statementId);
    const { active, bind } = useDrag(
      (px, py) => f.setValue(turnTo(px - cx, py - cy, snap)),
      statementId,
    );
    const [x, y] = polar(cx, cy, d, a);
    if (row)
      return (
        <NumberField
          link={statementId}
          glyph
          label={`${props.label ?? "Angle"} °`}
          value={a}
          set={f.setValue}
          min={-360}
          max={360}
          step={snap > 0 ? snap : 1}
        />
      );
    if (onTip) return null;
    return (
      <g className="ts-handle">
        <Guide quiet>
          <circle cx={cx} cy={cy} r={d} />
        </Guide>
        <Measure from={[cx, cy]} to={[x, y]} />
        <Knob
          link={statementId}
          x={x}
          y={y}
          label={props.label}
          value={`${fmt(a)}°`}
          active={active}
          bind={bind}
          way={a}
          cursor="grab"
          size={d}
        />
      </g>
    );
  },
});
const LengthHandle = defineComponent({
  name: "LengthHandle",
  description:
    "Drag along a direction to set a length measured from cx,cy; binds length to a $variable. angle is the way it runs from there: 0 up, 90 right, 180 down, 270 left. A height above a base at cx,cy is always 0. For hand length, tick length, how far something reaches. To measure inward from an edge, put cx,cy on the edge and point angle at the centre (180 at 12 o'clock).",
  props: z.object({
    length: reactive(z.number()),
    cx: z.number(),
    cy: z.number(),
    angle: z.number(),
    label: z.string().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  }),
  component: function LengthHandleView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "length"), props.length);
    const cx = num(props.cx),
      cy = num(props.cy),
      a = num(props.angle),
      L = num(f.value),
      row = useContext(AsRow);
    const tip = useContext(Tips).find((t) => t.length === statementId),
      turning = useStateField("tip.none", tip?.sets as typeof props.length | undefined);
    // Along the hand only its length changes. It turns once it is clearly pulled to the side.
    const held = useRef<{ angle: number; turns: boolean } | null>(null),
      sideways = 12 * (useHost()?.unit ?? 1);
    const { active, bind } = useDrag((px, py) => {
      const dx = px - cx,
        dy = py - cy,
        pull = (held.current ??= { angle: a, turns: false }),
        along = dx * sin(pull.angle) - dy * cos(pull.angle);
      if (tip && (along < 0 || Math.abs(dx * cos(pull.angle) + dy * sin(pull.angle)) > sideways))
        pull.turns = true;
      if (pull.turns) turning.setValue(turnTo(dx, dy, tip?.snap ?? 0));
      const far = pull.turns ? Math.hypot(dx, dy) : along;
      f.setValue(Math.round(Math.min(num(props.max, 4000), Math.max(num(props.min, 0), far))));
    }, statementId);
    useEffect(() => {
      if (!active) held.current = null;
    }, [active]);
    const [x, y] = polar(cx, cy, L, a);
    if (row)
      return (
        <NumberField
          link={statementId}
          glyph
          label={props.label ?? "Length"}
          value={L}
          set={f.setValue}
          min={num(props.min, 0)}
          max={num(props.max, 4000)}
        />
      );
    return (
      <g className="ts-handle">
        {tip && (
          <Guide quiet>
            <circle cx={cx} cy={cy} r={L} />
          </Guide>
        )}
        <Measure from={[cx, cy]} to={[x, y]} />
        <Knob
          link={statementId}
          x={x}
          y={y}
          label={tip?.name ?? props.label}
          value={tip ? `${fmt(L)}, ${fmt(a)}°` : fmt(L)}
          active={active}
          bind={bind}
          also={tip?.angle}
          way={a}
          cursor={tip && "move"}
          size={L}
        />
      </g>
    );
  },
});
const WidthHandle = defineComponent({
  name: "WidthHandle",
  description:
    "Drag an edge to set a width or thickness centred on cx,cy; binds width to a $variable. angle is the direction the width runs (0 is up and down, 90 is side to side). Put cx,cy on the middle of the part itself: a rim drawn as a stroke at radius $r is WidthHandle($rim, 500, 500 - $r, 0), a petal pointing up is WidthHandle($w, 500, 500 - $len * 0.6, 90).",
  props: z.object({
    width: reactive(z.number()),
    cx: z.number(),
    cy: z.number(),
    angle: z.number(),
    label: z.string().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  }),
  component: function WidthHandleView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "width"), props.width);
    const cx = num(props.cx),
      cy = num(props.cy),
      a = num(props.angle),
      w = num(f.value),
      row = useContext(AsRow);
    const { active, bind } = useDrag((px, py) => {
      const proj = (px - cx) * sin(a) - (py - cy) * cos(a);
      f.setValue(Math.round(Math.min(num(props.max, 4000), Math.max(num(props.min, 0), proj * 2))));
    }, statementId);
    const [x, y] = polar(cx, cy, w / 2, a),
      [ox, oy] = polar(cx, cy, w / 2, a + 180);
    if (row)
      return (
        <NumberField
          link={statementId}
          glyph
          label={props.label ?? "Width"}
          value={w}
          set={f.setValue}
          min={num(props.min, 0)}
          max={num(props.max, 4000)}
        />
      );
    return (
      <g className="ts-handle">
        <Measure from={[ox, oy]} to={[x, y]} />
        <Knob
          link={statementId}
          x={x}
          y={y}
          label={props.label}
          value={fmt(w)}
          active={active}
          bind={bind}
          way={a}
          size={w}
        />
      </g>
    );
  },
});
const CountHandle = defineComponent({
  name: "CountHandle",
  description:
    "A dial on a ring of radius r round cx,cy: drag along the ring to set how many (min to max); binds count to a $variable. For how many ticks, petals, spokes.",
  props: z.object({
    count: reactive(z.number()),
    cx: z.number(),
    cy: z.number(),
    r: z.number(),
    min: z.number(),
    max: z.number(),
    label: z.string().optional(),
  }),
  component: function CountHandleView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "count"), props.count);
    const u = useHost()?.unit ?? 1;
    const cx = num(props.cx),
      cy = num(props.cy),
      r = num(props.r),
      lo = num(props.min, 1),
      hi = num(props.max, 60),
      c = num(f.value, lo),
      row = useContext(AsRow);
    const span = 300,
      a = ((c - lo) / Math.max(1, hi - lo)) * span;
    const { active, bind } = useDrag((px, py) => {
      const deg = ((Math.atan2(px - cx, -(py - cy)) * 180) / Math.PI + 360) % 360;
      f.setValue(Math.round(lo + (Math.min(deg, span) / span) * (hi - lo)));
    }, statementId);
    const [x, y] = polar(cx, cy, r, a),
      [ex, ey] = polar(cx, cy, r, span);
    if (row)
      return (
        <NumberField
          link={statementId}
          glyph
          label={props.label ?? "Count"}
          value={c}
          set={(v) => f.setValue(Math.round(v))}
          min={lo}
          max={hi}
        />
      );
    const steps = hi - lo <= 24 ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [];
    return (
      <g className="ts-handle">
        {/* The way round the dial, with a stop for every whole number it clicks to. */}
        <Guide>
          <path
            d={`M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${ex} ${ey} ${steps
              .map((n) => {
                const t = ((n - lo) / Math.max(1, hi - lo)) * span;
                return `M ${polar(cx, cy, r - 7 * u, t).join(" ")} L ${polar(cx, cy, r + 7 * u, t).join(" ")}`;
              })
              .join(" ")}`}
          />
        </Guide>
        <Knob
          link={statementId}
          x={x}
          y={y}
          label={props.label}
          value={String(Math.round(c))}
          active={active}
          bind={bind}
          pulse={active ? Math.round(c) : undefined}
          way={a}
          cursor="grab"
          size={r * 2}
        />
      </g>
    );
  },
});
function PointKnob({
  i,
  p,
  label,
  link,
  onChange,
  onToggle,
}: {
  i: number;
  p: Pt;
  label?: string;
  link?: string;
  onChange: (i: number, p: Pt) => void;
  onToggle: (i: number) => void;
}) {
  const [x, y, dx = 0, dy = 0, bx = dx, by = dy] = p;
  // Both ends stay in line. Once their lengths differ, each keeps its own.
  const bend = (hx: number, hy: number, ahead: boolean) => {
    const k =
        Math.hypot(...((ahead ? [bx, by] : [dx, dy]) as [number, number])) /
        (Math.hypot(hx, hy) || 1),
      other = [hx * k, hy * k];
    onChange(
      i,
      (p.length < 6
        ? [x, y, hx, hy]
        : ahead
          ? [x, y, hx, hy, ...other]
          : [x, y, ...other, hx, hy]
      ).map(Math.round),
    );
  };
  const anchor = useDrag(
    (px, py) => onChange(i, [Math.round(px), Math.round(py), ...p.slice(2)]),
    link,
  );
  const out = useDrag((px, py) => bend(px - x, py - y, true));
  const back = useDrag((px, py) => bend(x - px, y - py, false));
  return (
    <g>
      {hasCurve(p) && (
        <>
          <line
            className="ts-arm"
            x1={x - bx}
            y1={y - by}
            x2={x + dx}
            y2={y + dy}
            stroke={KNOB}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
          <Knob x={x + dx} y={y + dy} value="Curve" active={out.active} bind={out.bind} small />
          <Knob x={x - bx} y={y - by} value="Curve" active={back.active} bind={back.bind} small />
        </>
      )}
      <Knob
        link={link}
        x={x}
        y={y}
        label={label ? `${label} ${i + 1}` : undefined}
        value={`${fmt(x)}, ${fmt(y)}`}
        active={anchor.active}
        bind={{ ...anchor.bind, onDoubleClick: () => onToggle(i) }}
      />
    </g>
  );
}

const PointsHandle = defineComponent({
  name: "PointsHandle",
  description:
    "A knob on every point of a $variable list [[x,y], ...]: drag any point to reshape; points can be added, removed and curved. Pair with Shape(points) so a free form is shaped by hand.",
  props: z.object({ points: reactive(z.array(z.array(z.number()))), label: z.string().optional() }),
  component: function PointsHandleView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "points"), props.points);
    const pts = toPts(f.value);
    const latest = useRef(pts);
    latest.current = pts;
    const host = useHost(),
      unit = host?.unit ?? 1,
      row = useContext(AsRow);
    const [listed, setListed] = useState(false); // a pencil line has a hundred points, so its rows wait until they are asked for
    const program = host?.program ?? "",
      target = isReactiveAssign(props.points) ? props.points.target : "";
    // The same points can be drawn one way per style; the gate's value says which is showing.
    const lines = useMemo(() => pathLines(program, target), [program, target]),
      gate = lines.find((l) => l.gate)?.gate?.name;
    const shown = useStateField<unknown>(gate ?? "points.gate", undefined).value;
    const {
      kind: drawn,
      before,
      after,
      fold,
    } = lines.find((l) => !l.gate || (l.gate.name === gate && l.gate.value === shown)) ??
      lines[0] ?? {
        kind: { closed: false, smooth: false },
        before: [],
        after: [],
        fold: undefined,
      };
    const whole = [...before, ...pts, ...after],
      from = before.length,
      kind = fold && isHalf(whole, fold) ? { ...drawn, closed: false } : drawn;
    const sides =
      pts.length < 2 ? 0 : kind.closed && whole.length === pts.length ? pts.length : pts.length - 1;
    const change = (i: number, p: Pt) =>
      f.setValue(latest.current.map((q, j) => (j === i ? p : q)));
    const add = (i: number) =>
      f.setValue(insertPoint(whole, from + i, kind).slice(from, from + pts.length + 1));
    const toggle = (i: number) => {
      // Along the line through its neighbours; the end of an open path has none ahead, so it looks back.
      const [x, y] = pts[i],
        bend = pull(
          pts.map((p) => p.slice(0, 2)),
          i,
          { ...kind, smooth: true },
          kind.closed || i < pts.length - 1,
        ).map((n) => Math.round(n * 1.5));
      change(
        i,
        hasCurve(pts[i])
          ? [x, y, 0, 0]
          : [x, y, ...(bend.some(Boolean) ? bend : [Math.round(30 * unit) || 1, 0])],
      );
    };
    if (row) {
      const length = (i: number) => {
        const p = pts[i],
          q = pts[(i + 1) % pts.length];
        return Math.hypot(p[0] - q[0], p[1] - q[1]);
      };
      const longest = Array.from({ length: sides }, (_, i) => i).reduce(
        (best, i) => (length(i) > length(best) ? i : best),
        0,
      );
      const only =
          typeof row === "string" && row.startsWith(`${statementId}.`)
            ? Number(row.slice(`${statementId}.`.length))
            : null,
        one = only !== null ? pts[only] : undefined;
      if (one)
        return (
          <div className="ui-group">
            <span className="ui-label">
              {props.label ?? "Point"} {only! + 1}
            </span>
            <div className="ui-pair">
              <NumberField
                link={row as string}
                label="X"
                name={`${props.label ?? "Point"} ${only! + 1} X`}
                value={one[0]}
                set={(v) => change(only!, [v, ...one.slice(1)])}
              />
              <NumberField
                label="Y"
                name={`${props.label ?? "Point"} ${only! + 1} Y`}
                value={one[1]}
                set={(v) => change(only!, [one[0], v, ...one.slice(2)])}
              />
            </div>
          </div>
        );
      return (
        <details className="ts-points" onToggle={(e) => setListed(e.currentTarget.open)}>
          <summary className="ui-btn is-row">
            <Icon d={ICONS.chevron} size={14} />
            {props.label ? `${props.label}, ${pts.length} points` : `${pts.length} points`}
          </summary>
          <ol className="ui-fade-y">
            {(listed ? pts : []).map((p, i) => (
              <li key={i} data-knob={`${statementId}.${i}`}>
                <span className="ts-nth">{i + 1}</span>
                <NumberField
                  label="X"
                  name={`${i + 1} X`}
                  value={p[0]}
                  set={(v) => change(i, [v, ...p.slice(1)])}
                />
                <NumberField
                  label="Y"
                  name={`${i + 1} Y`}
                  value={p[1]}
                  set={(v) => change(i, [p[0], v, ...p.slice(2)])}
                />
                <button
                  type="button"
                  className="ui-btn is-small is-icon"
                  aria-label={`Curve point ${i + 1}`}
                  title="Curve"
                  aria-pressed={hasCurve(p)}
                  onClick={() => toggle(i)}
                >
                  <Icon d={ICONS.curve} size={14} />
                </button>
                <button
                  type="button"
                  className="ui-btn is-small is-icon"
                  aria-label={`Remove point ${i + 1}`}
                  title="Remove"
                  disabled={pts.length <= 2}
                  onClick={() => f.setValue(pts.filter((_, j) => j !== i))}
                >
                  <Icon d={ICONS.close} size={14} />
                </button>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="ui-btn is-filled is-row"
            disabled={pts.length < 2}
            onClick={() => add(longest)}
          >
            Add a point
          </button>
        </details>
      );
    }
    return (
      <g className="ts-handle">
        {Array.from({ length: sides }, (_, i) => {
          const [x, y] = middle(whole, from + i, kind);
          return (
            <g key={`add${i}`} className="ts-add">
              <circle
                className="ts-add-hit"
                cx={x}
                cy={y}
                r={16 * unit}
                fill="transparent"
                onPointerDown={(e) => {
                  if (e.button) return;
                  e.stopPropagation();
                  add(i);
                }}
              >
                <title>Add a point</title>
              </circle>
              <circle className="ts-add-point" cx={x} cy={y} r={5 * unit} />
              <path
                d={`M ${x - 6 * unit} ${y} h ${12 * unit} M ${x} ${y - 6 * unit} v ${12 * unit}`}
              />
            </g>
          );
        })}
        {pts.map((p, i) => (
          <PointKnob
            key={i}
            i={i}
            p={p}
            label={props.label}
            link={`${statementId}.${i}`}
            onChange={change}
            onToggle={toggle}
          />
        ))}
      </g>
    );
  },
});
const handleParts = [
  PointHandle.ref,
  PointsHandle.ref,
  RadiusHandle.ref,
  AngleHandle.ref,
  LengthHandle.ref,
  WidthHandle.ref,
  CountHandle.ref,
] as const;
const Show = defineComponent({
  name: "Show",
  description:
    'Draws its children only while when is true, e.g. Show($style == "dots", [...]). Gate each style\'s shapes with one, and its handles with another of the same condition, so switching style really swaps what is drawn and what can be dragged.',
  props: z.object({
    when: z.boolean(),
    children: z.array(
      z.union([
        basic,
        Group.ref,
        Cut.ref,
        Radial.ref,
        RadialLabels.ref,
        Mirror.ref,
        Repeat.ref,
        Along.ref,
        Backdrop.ref,
        ...handleParts,
      ]),
    ),
  }),
  component: function ShowView({ props, renderNode }) {
    const row = useContext(AsRow);
    return !props.when ? null : row ? (
      <>{renderNode(props.children)}</>
    ) : (
      <g>{renderNode(props.children)}</g>
    );
  },
});
const drawable = z.union([
  basic,
  Group.ref,
  Cut.ref,
  Radial.ref,
  RadialLabels.ref,
  Mirror.ref,
  Repeat.ref,
  Along.ref,
  Backdrop.ref,
  Show.ref,
]);
const handle = z.union([...handleParts, Show.ref]);

// ---------- Panel controls (only what can't sit on the art) ----------
const Swatches = defineComponent({
  name: "Swatches",
  description:
    'Pick a colour from 2 to 6 swatches, or any other with the colour picker beside them; "none" is no paint. Binds value to a $variable.',
  props: z.object({
    value: reactive(z.string()),
    colors: z.array(z.string()),
    label: z.string().optional(),
  }),
  component: function SwatchesView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "value"), props.value);
    const mixed = useContext(StudioContext)?.mixed;
    return (
      <ColourField
        id={statementId}
        mixes={mixed}
        label={props.label}
        value={f.value}
        colours={Array.isArray(props.colors) ? props.colors.slice(0, 6) : []}
        set={f.setValue}
      />
    );
  },
});
const TextField = defineComponent({
  name: "TextField",
  description:
    "A box to type words into; binds value to a $variable. Use one whenever the drawing has wording the person may want to change.",
  props: z.object({ value: reactive(z.string()), label: z.string().optional() }),
  component: function TextFieldView({ props, statementId }) {
    const f = useStateField(fieldName(statementId, "value"), props.value);
    return (
      <label className="ui-field is-words ts-text">
        <span>{props.label ?? "Words"}</span>
        <input
          type="text"
          value={String(f.value ?? "")}
          onChange={(e) => f.setValue(e.target.value)}
        />
      </label>
    );
  },
});
const FollowTime = defineComponent({
  name: "FollowTime",
  description:
    "A switch that sets hour, minute and second angle $variables (degrees) to the current time, ticking while on. Only for things that show the time. on = true starts it on: use that when they ask for the time now.",
  props: z.object({
    hourAngle: reactive(z.number()),
    minuteAngle: reactive(z.number()),
    secondAngle: reactive(z.number()),
    label: z.string().optional(),
    on: z.boolean().optional(),
  }),
  component: function FollowTimeView({ props, statementId }) {
    const h = useStateField(fieldName(statementId, "h"), props.hourAngle),
      m = useStateField(fieldName(statementId, "m"), props.minuteAngle),
      s = useStateField(fieldName(statementId, "s"), props.secondAngle);
    const host = useHost();
    const [on, setOn] = useState(
      () => !host?.streaming && (host?.follow?.current ?? props.on === true),
    );
    const turn = useCallback(
      (next: boolean) => {
        setOn(next);
        if (host?.follow) host.follow.current = next;
      },
      [host],
    );
    const latest = useRef({ h, m, s });
    latest.current = { h, m, s };
    useEffect(() => {
      if (!on) return;
      const ticking = host?.ticking;
      let wrote: [number, number] | null = null;
      const tick = () => {
        // Someone turned a hand themselves: leave it where they put it.
        if (wrote && (latest.current.h.value !== wrote[0] || latest.current.m.value !== wrote[1]))
          return turn(false);
        const d = new Date(),
          sec = d.getSeconds(),
          min = d.getMinutes() + sec / 60;
        wrote = [
          Math.round(((d.getHours() % 12) * 30 + min * 0.5) * 10) / 10,
          Math.round(min * 6 * 10) / 10,
        ];
        if (ticking) ticking.current = true;
        latest.current.h.setValue(wrote[0]);
        latest.current.m.setValue(wrote[1]);
        latest.current.s.setValue(sec * 6);
        if (ticking) ticking.current = false;
      };
      tick();
      const timer = setInterval(tick, 1000);
      return () => clearInterval(timer);
    }, [on, turn, host?.ticking]);
    return (
      <label className="ui-switch">
        {props.label ?? "Follow the current time"}
        <input
          type="checkbox"
          checked={on}
          onChange={() => {
            host?.note?.();
            turn(!on);
          }}
        />
      </label>
    );
  },
});
const { Slider, SegmentedControl } = baseLibrary.components;
const panelControl = z.union([
  Slider.ref,
  SegmentedControl.ref,
  Swatches.ref,
  TextField.ref,
  FollowTime.ref,
]);

// ---------- Tool: the root every generated program fills in ----------
type PieceNode = {
  typeName?: string;
  statementId?: string;
  props?: { when?: unknown; angle?: unknown };
} | null;
const pieceId = (n: PieceNode, i: number) => n?.statementId ?? `#${i}`;
const pieceName = (n: PieceNode, i: number) => {
  const words = (n?.statementId ?? `${n?.typeName ?? "Piece"} ${i + 1}`)
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
};
/** Pieces the person has taken out, by name. Kept with the tool's values, so saving and undo keep it. */
export const PIECES_OFF = "parts.off";

function PositionControls() {
  const host = useHost(),
    a = host?.position;
  if (!a) return null;
  const p = a.place;
  return (
    <div className="ui-group ts-position" role="group" aria-label="Position" inert={host.streaming}>
      <span className="ui-label" aria-hidden="true">
        Position
      </span>
      {p && (
        <>
          <div className="ui-pair">
            <NumberField label="X" value={p.cx + p.x} set={(v) => a.set({ ...p, x: v - p.cx })} />
            <NumberField label="Y" value={p.cy + p.y} set={(v) => a.set({ ...p, y: v - p.cy })} />
          </div>
          <div className="ui-pair">
            <NumberField
              label="Size %"
              value={p.scale * 100}
              min={5}
              max={1000}
              set={(v) => a.set({ ...p, scale: v / 100 })}
            />
            <NumberField
              label="Turn °"
              value={p.rotate}
              min={-360}
              max={360}
              set={(v) => a.set({ ...p, rotate: v })}
            />
          </div>
        </>
      )}
      {host.editing && (
        <div className="ui-row">
          <button
            type="button"
            className="ui-btn is-small is-filled"
            disabled={!a.canRaise}
            onClick={() => a.order(1)}
          >
            <Icon d={ICONS.forward} size={14} />
            Forward
          </button>
          <button
            type="button"
            className="ui-btn is-small is-filled"
            disabled={!a.canLower}
            onClick={() => a.order(-1)}
          >
            <Icon d={ICONS.back} size={14} />
            Back
          </button>
          <button type="button" className="ui-btn is-small is-filled" onClick={a.duplicate}>
            <Icon d={ICONS.copy} size={14} />
            Duplicate
          </button>
        </div>
      )}
    </div>
  );
}

/** One choice as a row to pick from. The way that matches the value now is lit, so dragging puts it out and pressing it goes back. */
function Ways({
  field: { value, setValue },
  ways,
  label,
  leaves,
}: {
  field: { value: unknown; setValue: (v: never) => void };
  ways: { value: unknown; label: string }[];
  label: string;
  /** The piece they are in may not be in the next one. */
  leaves?: boolean;
}) {
  const host = useHost();
  return (
    <div className="ts-reading" role="group" aria-label={label}>
      {ways.map((way) => (
        <button
          key={way.label}
          type="button"
          className="ui-btn"
          aria-pressed={value === way.value}
          disabled={host?.streaming || !host?.handleLayer}
          onClick={() => {
            if (value === way.value) return;
            if (leaves && host?.zoom?.piece) host.zoom.go(null);
            setValue(way.value as never);
          }}
        >
          {way.label}
        </button>
      ))}
    </div>
  );
}
const Assumed = defineComponent({
  name: "Assumed",
  description:
    'One size, count, arrangement or colour the request left open, as a row of options: value is the bare $variable that holds it; ways are 2 or 3 values for it, the one you chose first, each with a label of 1 to 3 plain words: Assumed($teeth, [{value: 12, label: "12 teeth"}, {value: 8, label: "8 teeth"}, {value: 24, label: "24 teeth"}]).',
  props: z.object({
    value: reactive(z.union([z.string(), z.number()])),
    ways: z.array(z.object({ value: z.union([z.string(), z.number()]), label: z.string() })),
  }),
  component: function AssumedView({ props, statementId }) {
    const field = useStateField(fieldName(statementId, "assumed"), props.value);
    return <Ways field={field} ways={props.ways} label="Options" />;
  },
});
/** The forms a part can take, all of them already in its tool: picking one shows it, and the model isn't asked. */
const Forms = defineComponent({
  name: "Forms",
  description:
    'The 2 or 3 forms this part could take, all drawn in this Tool, as a row of options. value is the bare $variable that holds the form; ways are its values, the one you chose first, each 1 to 3 words as a person would say them: Forms($form, ["Numerals", "Bars", "Dots"]). Every way needs its own Show($form == "Bars", [...]) in shapes.',
  props: z.object({ value: reactive(z.string()), ways: z.array(z.string()) }),
  component: function FormsView({ props, statementId }) {
    const field = useStateField(fieldName(statementId, "form"), props.value);
    return (
      <Ways
        field={field}
        ways={props.ways.map((w) => ({ value: w, label: w }))}
        label="Form"
        leaves
      />
    );
  },
});

const Tool = defineComponent({
  name: "Tool",
  description:
    'One tool for one step: one part of the drawing, which becomes one step. title names that part (1 to 3 words); hint says what can be shaped, in one short sentence. shapes are the live preview of what Apply adds to the drawing and must read the same $variables the handles write. handles go on the canvas where they act. panel holds what cannot be dragged on the art (colour, style, words), at most 3 controls. apply is the button label, a verb phrase like "Add ticks". assumed lists up to 2 choices you made that the request left open, each with other ways to have it.',
  props: z.object({
    title: z.string(),
    hint: z.string(),
    shapes: z.array(drawable),
    handles: z.array(handle),
    panel: z.array(panelControl).optional(),
    apply: z.string(),
    assumed: z.array(z.union([Forms.ref, Assumed.ref])).optional(),
  }),
  component: function ToolView({ props, renderNode }) {
    const host = useHost();
    const offField = useStateField<string[] | undefined>(PIECES_OFF, undefined);
    const z = host?.zoom,
      zooms = !!z,
      arriving = !!host?.streaming && (!!host.progress || !z);
    const changes = useMemo(
      () => (arriving || host?.frozen ? null : controlPieces(host?.program ?? "")),
      [arriving, host?.frozen, host?.program],
    );
    const guesses = useMemo(
      () => (arriving || host?.frozen || !zooms ? [] : assumptions(host?.program ?? "")),
      [arriving, host?.frozen, host?.program, zooms],
    );
    const paired = useMemo(
      () => (arriving || host?.frozen ? [] : tips(host?.program ?? "")),
      [arriving, host?.frozen, host?.program],
    );
    const list = (v: unknown) => (Array.isArray(v) ? v : []);
    const pieces = list(props.shapes) as PieceNode[],
      off = list(offField.value) as string[];
    const gone = pieces.flatMap((n, i) => (off.includes(pieceId(n, i)) ? [i] : []));
    const shown = pieces.flatMap((n, i) =>
      gone.includes(i) || (n?.typeName === "Show" && n.props?.when === false) ? [] : [i],
    );
    // The piece they are in can go: undo, redo, or a style that leaves it out. Then they are back outside.
    const at = z?.piece,
      leave = z?.go,
      lost =
        !!at &&
        !host?.streaming &&
        !host?.frozen &&
        (shown.length < 2 || !shown.some((i) => pieceId(pieces[i], i) === at));
    useEffect(() => {
      if (lost) leave?.(null);
    }, [lost, leave]);
    const values = useRef<HTMLDivElement>(null),
      picked = JSON.stringify(z?.detail),
      scroll = host?.scroll;
    useLayoutEffect(() => {
      if (values.current && scroll) values.current.scrollTop = scroll.current;
    }, [scroll]);
    // A knob leads to its row. From the keyboard, the focus goes there too.
    useEffect(() => {
      const row = picked && values.current?.querySelector("[data-on]");
      if (!row) return;
      row.scrollIntoView({ block: "nearest" });
      if (document.activeElement?.matches(".ts-bar button:focus-visible"))
        row.querySelector<HTMLElement>("input, button, summary")?.focus({ preventScroll: true });
    }, [picked]);
    const where = useRef<HTMLUListElement>(null);
    // Where they are stays in view when the names run past the bar.
    useEffect(() => {
      const row = where.current,
        now = row?.querySelector('[aria-pressed="true"]')?.parentElement;
      if (!row) return;
      if (!now) {
        row.scrollLeft = 0;
        return;
      }
      const r = row.getBoundingClientRect(),
        n = now.getBoundingClientRect();
      const clear = 24; // past the fade at either end
      row.scrollLeft +=
        n.left < r.left + clear ? n.left - r.left - clear : Math.max(0, n.right - r.right + clear);
    }, [at]);
    if (!host) return null;
    if (host.frozen)
      return host.previewLayer
        ? createPortal(renderNode(pieces.filter((_, i) => !gone.includes(i))), host.previewLayer)
        : null;
    // Overview first: the whole shows what changes more than one piece, a piece what changes it. One piece alone is the whole.
    // A whole with no knob like that shows them all: there is always something to drag.
    const lone = !z || shown.length < 2,
      inside = lone ? -1 : (shown.find((i) => pieceId(pieces[i], i) === z.piece) ?? -1);
    const here = (
      all: unknown,
      of: number[][] | undefined,
      away: number[] = [],
      shows: boolean[] = [],
    ) => {
      const nodes = list(all);
      const each = nodes.map((node, i) => {
        const did = of?.length === nodes.length ? of[i] : [],
          left = did.filter((p) => !gone.includes(p)),
          seen = left.filter((p) => shown.includes(p));
        // A switch that has hidden its only piece waits outside, or there would be no way to switch it back.
        const on =
          !(did.length && !left.length) &&
          !away.includes(i) &&
          (!did.length
            ? inside < 0
            : lone
              ? seen.length > 0 || !!shows[i]
              : inside < 0
                ? seen.length > 1 || (!seen.length && !!shows[i])
                : left.includes(inside));
        return {
          node,
          i,
          on,
          left: left.length > 0,
          own: seen.length === 1,
          whole: seen.length === shown.length,
        };
      });
      // What changes every piece, like where it all sits, stays outside, unless a piece has nothing else.
      return inside >= 0 && each.some((c) => c.on && !c.whole)
        ? each.map((c) => (c.whole ? { ...c, on: false } : c))
        : each;
    };
    const knobs = arriving ? [] : here(props.handles, changes?.handles, z?.away),
      shared = knobs.filter((h) => h.on);
    const handles =
        shared.length || inside >= 0
          ? shared
          : knobs.filter((h) => h.left && !z?.away.includes(h.i)),
      panel = here(props.panel, changes?.panel, [], changes?.shows),
      controls = panel.filter((c) => c.on);
    // Every value is there. Where the whole step sits comes last, and only outside its pieces.
    const knob = z?.detail,
      sits = inside < 0 && !!host.position && !!(host.position.place || host.editing),
      open =
        !z ||
        (!!(handles.length || controls.length || sits) && !!(host.handleLayer || host.streaming));
    // On the tip of a hand, one knob sets its length and its angle, as long as both are here.
    const nodeOf = (id: string) =>
      handles.find((h) => (h.node as PieceNode)?.statementId === id)?.node as PieceNode | undefined;
    const onTips = paired.flatMap((t) => {
      const sets = nodeOf(t.angle)?.props?.angle;
      return sets && nodeOf(t.length) ? [{ ...t, sets }] : [];
    });
    const title = String(props.title ?? ""),
      many = !!z && !arriving && (shown.length > 1 || gone.length > 0);
    const hint =
      inside < 0
        ? [many && shown.length > 1 && "Click a piece to go into it.", props.hint]
            .filter(Boolean)
            .join(" ")
        : handles.length
          ? "Drag a knob to shape it."
          : controls.length
            ? "Set it in the panel."
            : "Nothing to adjust here. Ask for a change below.";
    // What the model chose for them, with the other ways to have it. A form always shows, or there would be no way back from an empty one.
    const now = list(props.assumed),
      assumed =
        now.length !== guesses.length
          ? []
          : now.filter(
              (_, i) => guesses[i].form || guesses[i].pieces.some((p) => shown.includes(p)),
            );
    const about =
      host.streaming && host.progress ? (
        host.progress
      ) : assumed.length ? (
        <div
          className="ts-assumed ui-fade-x"
          role="group"
          aria-label="What Jig assumed"
          onWheel={wheelAcross}
        >
          <span className="ui-label">Jig assumed</span>
          {assumed.map((node) => (
            <Fragment key={(node as PieceNode)?.statementId ?? now.indexOf(node)}>
              {renderNode(node)}
            </Fragment>
          ))}
        </div>
      ) : hint ? (
        <p className="ui-note ts-hint" title={hint}>
          {hint}
        </p>
      ) : null;
    // In the names, the second click of a double click lands on whatever has moved under the pointer, so it counts for nothing.
    return (
      <>
        {host.previewLayer &&
          createPortal(
            arriving
              ? renderNode(pieces)
              : shown.map((i) => (
                  <g
                    key={pieceId(pieces[i], i)}
                    data-part={pieceId(pieces[i], i)}
                    data-name={pieceName(pieces[i], i)}
                    data-faded={(inside >= 0 && i !== inside) || undefined}
                  >
                    {renderNode(pieces[i])}
                  </g>
                )),
            host.previewLayer,
          )}
        {host.handleLayer &&
          createPortal(
            <Tips.Provider value={onTips}>
              {handles.map((h) => (
                <g key={h.i} data-handle={h.i} data-own={h.own || undefined}>
                  {renderNode(h.node)}
                </g>
              ))}
            </Tips.Provider>,
            host.handleLayer,
          )}
        <Header
          name={title}
          about={about}
          where={
            <>
              <h2
                className="ui-title ts-card-title"
                onPointerEnter={({ currentTarget: el }) => {
                  el.title = el.scrollWidth > el.clientWidth ? title : ""; // only when it is cut short
                }}
              >
                {many ? (
                  <button
                    type="button"
                    className="ui-btn"
                    aria-pressed={inside < 0}
                    disabled={host.streaming}
                    onClick={() => z.go(null)}
                  >
                    <span>{title}</span>
                  </button>
                ) : (
                  title
                )}
              </h2>
              {many && (
                <div className="ui-label st-label ts-count" aria-hidden="true">
                  <span>Pieces</span>
                  <span>{shown.length}</span>
                </div>
              )}
              {many && (
                <ul ref={where} className="ts-parts ui-fade-x" aria-label="Pieces">
                  {pieces.map((n, i) => {
                    const id = pieceId(n, i),
                      out = gone.includes(i),
                      name = pieceName(n, i);
                    return !out && !shown.includes(i) ? null : (
                      <li
                        key={id}
                        data-off={out || undefined}
                        data-here={i === inside || undefined}
                      >
                        {out ? (
                          <button
                            type="button"
                            className="ui-btn"
                            aria-label={`Put back ${name}`}
                            title="Put back"
                            disabled={host.streaming}
                            onClick={() => offField.setValue(off.filter((x) => x !== id))}
                          >
                            {name}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="ui-btn"
                              aria-pressed={i === inside}
                              disabled={host.streaming}
                              onClick={(e) => {
                                if (e.detail < 2) z.go(i === inside ? null : id);
                              }}
                            >
                              {name}
                            </button>
                            {i === inside && gone.length < pieces.length - 1 && (
                              <button
                                type="button"
                                className="ui-btn is-small is-icon ts-out"
                                aria-label={`Take out ${name}`}
                                title="Take it out of the drawing"
                                disabled={host.streaming}
                                onClick={(e) => {
                                  if (e.detail > 1) return;
                                  z.go(null);
                                  offField.setValue([...off, id]);
                                }}
                              >
                                <Icon d={ICONS.hide} size={14} />
                              </button>
                            )}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          }
        >
          {host.editing && !host.streaming && host.remove && (
            <button
              type="button"
              className="ui-btn is-filled is-danger ts-remove"
              onClick={host.remove}
            >
              Delete
            </button>
          )}
          {(host.streaming || !host.editing) && (
            <button type="button" className="ui-btn is-filled ts-cancel" onClick={host.cancel}>
              {host.streaming ? "Stop" : "Discard"}
            </button>
          )}
          <button
            type="button"
            className="ui-btn is-main ts-apply"
            disabled={host.streaming}
            onClick={() => host.apply(String(props.title ?? "Step"))}
          >
            {host.streaming && !host.progress ? (
              <span className="ts-busy">
                <PipFace />
                {host.busy}
              </span>
            ) : (
              <span>{host.editing ? "Done" : String(props.apply || "Apply")}</span>
            )}
          </button>
        </Header>
        {!arriving && (
          <Details
            ref={values}
            className="ts-details"
            role="group"
            aria-label={inside < 0 ? "Values" : `${pieceName(pieces[inside], inside)} values`}
            hidden={!open}
            onScroll={(e) => {
              if (scroll) scroll.current = e.currentTarget.scrollTop;
            }}
          >
            {panel.length > 0 && (
              <div
                className="ui-stack ts-panel"
                hidden={!!z && !controls.length}
                inert={host.streaming}
              >
                {panel.map((c) => (
                  <div key={c.i} hidden={!c.on}>
                    {renderNode(c.node)}
                  </div>
                ))}
              </div>
            )}
            {handles.length > 0 && (
              <div className="ui-group ts-values" inert={host.streaming}>
                {handles.map((h) => (
                  <AsRow.Provider key={h.i} value={h.i === knob?.handle ? knob.link : true}>
                    <div data-on={h.i === knob?.handle || undefined}>{renderNode(h.node)}</div>
                  </AsRow.Provider>
                ))}
              </div>
            )}
            {sits && <PositionControls />}
          </Details>
        )}
      </>
    );
  },
});

// ---------- Compare: options are value presets of one Tool ----------
const Option = defineComponent({
  name: "Option",
  description:
    'One choice in a Compare: a short label and the values it gives the Tool\'s $variables, written without the $ (e.g. {style: "dots", size: 60}). note says in a few words what sets it apart.',
  props: z.object({
    label: z.string(),
    values: z.record(z.string(), z.any()),
    note: z.string().optional(),
  }),
  component: () => null,
});
type OptionNode = { props?: { label?: unknown; values?: unknown; note?: unknown } };
const toState = (values: unknown): Record<string, unknown> =>
  values && typeof values === "object"
    ? Object.fromEntries(
        Object.entries(values).map(([k, v]) => [k.startsWith("$") ? k : `$${k}`, v]),
      )
    : {};

/** Marks the open tool's place in the stack in the drawing's markup. */
export const TOOL_HERE = "tool";
function OptionPreview({
  program,
  values,
  label,
  note,
  drawingMarkup,
}: {
  program: string;
  values: Record<string, unknown>;
  label: string;
  note?: string;
  drawingMarkup: string;
}) {
  const host = useHost();
  const [g, setG] = useState<SVGGElement | null>(null);
  if (!host) return null;
  const { x, y, w, h } = bounds(host.canvas ?? HOME);
  // A new background goes under everything; a step being changed stays where it is; anything else goes on top.
  const [under, over = ""] =
    !host.editing && isBackground(program)
      ? ["", drawingMarkup]
      : drawingMarkup.split(`<!--${TOOL_HERE}-->`);
  const mine = <g ref={setG} tabIndex={-1} transform={placeTransform(host.place)} />;
  return (
    <button
      type="button"
      className="ts-option"
      disabled={host.streaming}
      onClick={() => host.pick?.(program, values)}
      aria-label={`Start from ${label}`}
    >
      <svg
        viewBox={`${x} ${y} ${w} ${h}`}
        className="ts-option-art"
        style={{ "--ratio": w / h } as CSSProperties}
        aria-hidden="true"
      >
        <rect x={x} y={y} width={w} height={h} fill="#fff" />
        <g dangerouslySetInnerHTML={{ __html: under }} />
        {mine}
        <g dangerouslySetInnerHTML={{ __html: over }} />
      </svg>
      <span className="ts-option-label">{label}</span>
      {note && <span className="ts-option-note">{note}</span>}
      <span hidden>
        <StudioContext.Provider
          value={{ ...host, previewLayer: g, handleLayer: null, frozen: true }}
        >
          <Renderer response={program} library={library} initialState={values} />
        </StudioContext.Provider>
      </span>
    </button>
  );
}

const Compare = defineComponent({
  name: "Compare",
  description:
    "Shows 2 to 4 options side by side, each previewed on the person's drawing. tool is ONE Tool, written as its own statement (tool = Tool(...)) and passed by name, whose $variables cover every option; each Option sets some of them. The person picks one and then fine-tunes it with that Tool. Use when they ask for options, alternatives or variations to compare.",
  props: z.object({
    title: z.string(),
    hint: z.string(),
    tool: Tool.ref,
    options: z.array(Option.ref),
  }),
  component: function CompareView({ props }) {
    const host = useHost();
    const [drawingMarkup] = useState(() => host?.drawingMarkup?.() ?? "");
    const toolId = (props.tool as { statementId?: string } | undefined)?.statementId;
    const source = host?.program;
    // Each option previews the same Tool: the program with Reply pointed at it (mergeStatements drops the rest).
    const program = useMemo(() => {
      if (!source || !toolId) return null;
      try {
        return mergeStatements(source, `root = Reply(${toolId})`);
      } catch {
        return null;
      }
    }, [source, toolId]);
    if (!host || host.frozen) return null;
    const options = (
      Array.isArray(props.options) ? props.options.filter(Boolean) : []
    ) as OptionNode[];
    // The Compare line names its options before they arrive: hold their places so the grid does not jump.
    const named = host.streaming
      ? (source?.match(/Compare\([^\n]*\[([\w\s,]+)\]\s*\)/)?.[1].split(",").length ?? 0)
      : 0;
    const waiting = Math.max(0, Math.min(4, named) - options.length);
    const broken = !host.streaming && !program;
    const size = bounds(host.canvas ?? HOME),
      columns = {
        "--n": Math.min(4, Math.max(1, options.length + waiting)),
        "--ratio": size.w / size.h,
      } as CSSProperties;
    return (
      <>
        {host.compareLayer &&
          (program || waiting > 0) &&
          createPortal(
            <div className="ts-compare" style={columns}>
              {program &&
                options.map((o, i) => (
                  <OptionPreview
                    key={i}
                    program={program}
                    values={{ ...host.state, ...toState(o.props?.values) }}
                    label={String(o.props?.label ?? `Option ${i + 1}`)}
                    note={o.props?.note ? String(o.props.note) : undefined}
                    drawingMarkup={drawingMarkup}
                  />
                ))}
              {Array.from({ length: waiting }, (_, i) => (
                <div key={`w${i}`} className="ts-option is-waiting" aria-hidden="true">
                  <div className="ts-option-art" />
                  <span className="ts-bone" />
                </div>
              ))}
            </div>,
            host.compareLayer,
          )}
        <Header
          name={String(props.title ?? "Options")}
          where={<h2 className="ui-title ts-card-title">{String(props.title ?? "")}</h2>}
          about={
            broken ? (
              <p className="ui-note ts-hint" role="alert">
                These options could not be previewed. Ask again.
              </p>
            ) : host.streaming ? (
              <span className="ui-note ts-busy">
                <PipFace />
                {host.busy}
              </span>
            ) : (
              props.hint && <p className="ui-note ts-hint">{String(props.hint)}</p>
            )
          }
        >
          <button type="button" className="ui-btn is-filled ts-cancel" onClick={host.cancel}>
            {host.streaming ? "Stop" : host.back ? "Back" : "Discard"}
          </button>
        </Header>
      </>
    );
  },
});

// ---------- Canvas and Draw: the two requests that are not about a generated step ----------
const SIZES: [string, number, number][] = [
  ["1:1", 1000, 1000],
  ["4:5", 1000, 1250],
  ["3:2", 1500, 1000],
  ["16:9", 1778, 1000],
  ["9:16", 1000, 1778],
  ["A4", 1000, 1414],
];
function EdgeKnob({
  x,
  y,
  label,
  onMove,
  onHold,
  way,
}: {
  x: number;
  y: number;
  label: string;
  way: number;
  onMove: (x: number, y: number) => void;
  onHold: (down: boolean) => void;
}) {
  const { active, bind } = useDrag(onMove);
  useEffect(() => {
    onHold(active);
  }, [active, onHold]);
  return <Knob x={x} y={y} value={label} active={active} bind={bind} way={way} />;
}
const Canvas = defineComponent({
  name: "Canvas",
  description:
    'Resizes the canvas itself. width and height are the new size to start from (100 to 4000), worked out from the canvas size sent with the request: "longer" or "wider" grows one side, a ratio like 16:9 keeps the shorter side. The person fine-tunes it by dragging the edges or typing. Use for any request about the canvas, artboard, page, format or aspect ratio.',
  props: z.object({ width: z.number(), height: z.number() }),
  component: function CanvasView({ props }) {
    const host = useHost();
    const fw = useStateField("canvas.w", props.width),
      fh = useStateField("canvas.h", props.height);
    const w = clampSide(num(fw.value, 1000)),
      h = clampSide(num(fh.value, 1000));
    const [held, setHeld] = useState(false);
    const sizing = host?.sizing,
      ready = !host?.streaming && !host?.frozen;
    useEffect(() => {
      if (ready) sizing?.({ w, h }, held);
    }, [sizing, ready, w, h, held]);
    useEffect(() => () => sizing?.(null), [sizing]);
    if (!host || host.frozen) return null;
    const set = (nw: number, nh: number) => {
      fw.setValue(clampSide(nw));
      fh.setValue(clampSide(nh));
    };
    const right = 500 + w / 2,
      bottom = 500 + h / 2,
      size = `${w} × ${h}`;
    return (
      <>
        {host.handleLayer &&
          createPortal(
            <g>
              <EdgeKnob
                x={right}
                y={500}
                way={90}
                label={size}
                onHold={setHeld}
                onMove={(x) => set((x - 500) * 2, h)}
              />
              <EdgeKnob
                x={500}
                y={bottom}
                way={180}
                label={size}
                onHold={setHeld}
                onMove={(_, y) => set(w, (y - 500) * 2)}
              />
            </g>,
            host.handleLayer,
          )}
        <Header
          name="Canvas"
          where={<h2 className="ui-title ts-card-title">Canvas</h2>}
          about={
            <p className="ui-note ts-hint">
              Drag an edge, pick a ratio or type a size. Nothing you drew moves.
            </p>
          }
        >
          <button type="button" className="ui-btn is-filled ts-cancel" onClick={host.cancel}>
            {host.streaming ? "Stop" : "Cancel"}
          </button>
          <button
            type="button"
            className="ui-btn is-main ts-apply"
            disabled={host.streaming}
            onClick={() => host.resize?.({ w, h })}
          >
            {host.streaming ? (
              <span className="ts-busy">
                <PipFace />
                {host.busy}
              </span>
            ) : (
              "Resize"
            )}
          </button>
        </Header>
        <Details className="ts-details" role="group" aria-label="Size">
          <div className="ts-sizes" role="group" aria-label="Ratios">
            {SIZES.map(([name, sw, sh]) => (
              <button
                key={name}
                type="button"
                className="ui-btn is-filled"
                aria-pressed={Math.abs(w / h - sw / sh) < 0.005}
                onClick={() => set(sw, sh)}
              >
                <i style={{ aspectRatio: sw / sh, [sw > sh ? "width" : "height"]: 16 }} />
                {name}
              </button>
            ))}
          </div>
          <div className="ui-group">
            <div className="ui-pair">
              <NumberField label="Width" value={w} set={(v) => set(v, h)} min={100} max={4000} />
              <NumberField label="Height" value={h} set={(v) => set(w, v)} min={100} max={4000} />
            </div>
            <button type="button" className="ui-btn is-filled" onClick={() => set(h, w)}>
              <Icon d={ICONS.swap} size={14} />
              Swap sides
            </button>
          </div>
        </Details>
      </>
    );
  },
});
const Draw = defineComponent({
  name: "Draw",
  description:
    'Hands over a plain drawing tool so the person draws the shape themselves: pen (points and curves), pencil (freehand), rectangle, ellipse, line or text. Use only when they ask for the instrument, or to draw, sketch or trace by hand ("give me a pen", "let me draw it"), not when they name a subject to make.',
  props: z.object({ with: z.enum(DRAW_KINDS) }),
  component: () => null,
});

// ---------- Edit, Command and Ask: requests about what is already there ----------
const steps = z.array(z.number());
const Values = defineComponent({
  name: "Values",
  description:
    "Gives steps new values for $variables their programs declare, written without the $ (e.g. {rim: 10}). Look the names up in the drawing.",
  props: z.object({ steps, values: z.record(z.string(), z.any()) }),
  component: () => null,
});
const Recolour = defineComponent({
  name: "Recolour",
  description:
    "Swaps one colour for another in steps, wherever they use it, including colours their programs write in place. from is copied exactly from the drawing.",
  props: z.object({ steps, from: z.string(), to: z.string() }),
  component: () => null,
});
const Move = defineComponent({
  name: "Move",
  description:
    "Moves steps together by dx, dy canvas units, scales them (1 is as they are) and turns them by rotate degrees, about their shared centre. Work dx and dy out from the measured boxes in scene.",
  props: z.object({
    steps,
    dx: z.number(),
    dy: z.number(),
    scale: z.number().optional(),
    rotate: z.number().optional(),
  }),
  component: () => null,
});
const Copy = defineComponent({
  name: "Copy",
  description:
    "Duplicates steps as they are, and places the copies dx, dy away from the originals, scaled and turned like Move.",
  props: z.object({
    steps,
    dx: z.number(),
    dy: z.number(),
    scale: z.number().optional(),
    rotate: z.number().optional(),
  }),
  component: () => null,
});
const Order = defineComponent({
  name: "Order",
  description:
    'Changes what covers what: "front" and "back" of the whole drawing, or "above" (over) and "below" (behind) the step given as other.',
  props: z.object({
    steps,
    to: z.enum(["front", "back", "above", "below"]),
    other: z.number().optional(),
  }),
  component: () => null,
});
const Delete = defineComponent({
  name: "Delete",
  description: "Deletes steps from the drawing.",
  props: z.object({ steps }),
  component: () => null,
});
const Hide = defineComponent({
  name: "Hide",
  description:
    "Takes steps out of sight without deleting them; hidden = false shows them again. For hide, show, turn off or on.",
  props: z.object({ steps, hidden: z.boolean().optional() }),
  component: () => null,
});
const GroupSteps = defineComponent({
  name: "GroupSteps",
  description:
    "Keeps steps together under one name, so the person can move, hide or delete them as one. Leave out name to take them out of their group. Only when they ask to group or ungroup.",
  props: z.object({ steps, name: z.string().optional() }),
  component: () => null,
});
const Edit = defineComponent({
  name: "Edit",
  description:
    "Changes steps that are already in the drawing, without a tool: new values, colours, position, size, order, copies, hiding, grouping or removal, for one step, several, or all of them. The actions are carried out in order, as one undo step. Every number is a step number from scene.",
  props: z.object({
    actions: z.array(
      z.union([
        Values.ref,
        Recolour.ref,
        Move.ref,
        Copy.ref,
        Order.ref,
        Hide.ref,
        GroupSteps.ref,
        Delete.ref,
      ]),
    ),
  }),
  component: () => null,
});
export const COMMANDS = ["undo", "redo", "open", "add", "discard", "export"] as const;
const Command = defineComponent({
  name: "Command",
  description:
    'Presses one of Jig\'s own buttons: undo or redo the last change, open a saved step (on is its number) to work on it by hand, add the open tool to the drawing ("looks good", "done"), discard the open tool, or export the drawing as SVG.',
  props: z.object({ do: z.enum(COMMANDS), on: z.number().optional() }),
  component: () => null,
});
const Ask = defineComponent({
  name: "Ask",
  description:
    "Asks the person one short question (up to 8 words) with 2 or 3 choices, each a complete request of up to 5 words that they could have typed. Changes nothing.",
  props: z.object({ question: z.string(), choices: z.array(z.string()) }),
  component: () => null,
});

const Reply = defineComponent({
  name: "Reply",
  description:
    'The whole reply: ui is a Compare whenever the person wants to see more than one version (options, styles, ideas, alternatives, which looks better), even of one part; a Canvas to change the canvas\'s size or ratio; a Draw when they ask to draw by hand; an Edit to change several steps, or to move, reorder, copy or remove any; a Command for Jig\'s own buttons; an Ask when no reading is likely enough or Jig can\'t do it; otherwise a Tool to make or change one part. next holds the 2 or 3 parts to build after this one, in order, each a short request in the person\'s words. step goes with a Tool or a Compare once there is a drawing: "next" when ui is about another part, so the open one is kept as its own step; "under" when that other part belongs behind steps already there; "change" when ui is a part that already exists, revised. on is the number of the saved step that ui revises; leave it out for the open tool. With "under", on is the number of the lowest step the new part goes behind. unsure is true only when the request could just as well mean the other of "next" and "change"; with "next", on then says which step it might have meant.',
  props: z.object({
    ui: z.union([Tool.ref, Compare.ref, Canvas.ref, Draw.ref, Edit.ref, Command.ref, Ask.ref]),
    next: z.array(z.string()).optional(),
    step: z.enum(["change", "next", "under"]).optional(),
    on: z.number().optional(),
    unsure: z.boolean().optional(),
  }),
  component: ({ props, renderNode }) => <>{renderNode(props.ui)}</>,
});

export const library = createLibrary({
  root: "Reply",
  components: [
    Reply,
    Tool,
    Assumed,
    Forms,
    Compare,
    Option,
    Canvas,
    Draw,
    Edit,
    Values,
    Recolour,
    Move,
    Copy,
    Order,
    Hide,
    GroupSteps,
    Delete,
    Command,
    Ask,
    ...basicShapes,
    Group,
    Cut,
    Radial,
    Mirror,
    Repeat,
    Along,
    Backdrop,
    RadialLabels,
    Show,
    PointHandle,
    PointsHandle,
    RadiusHandle,
    AngleHandle,
    LengthHandle,
    WidthHandle,
    CountHandle,
    Swatches,
    TextField,
    FollowTime,
    Slider,
    SegmentedControl,
  ],
  functions: [...Object.values(baseLibrary.functions ?? {}), ...functions],
  componentGroups: [
    {
      name: "Reply",
      components: ["Reply", "Tool", "Forms", "Assumed", "Compare", "Option", "Canvas", "Draw"],
    },
    {
      name: "Changes to the drawing",
      components: [
        "Edit",
        "Values",
        "Recolour",
        "Move",
        "Copy",
        "Order",
        "Hide",
        "GroupSteps",
        "Delete",
        "Command",
        "Ask",
      ],
    },
    {
      name: "Shapes (preview)",
      components: [
        "Circle",
        "Ellipse",
        "Polygon",
        "Rect",
        "Line",
        "Path",
        "Shape",
        "Text",
        "Bar",
        "Group",
        "Cut",
        "Radial",
        "Mirror",
        "Repeat",
        "Along",
        "Backdrop",
        "RadialLabels",
        "Show",
      ],
    },
    {
      name: "Handles (on the canvas)",
      components: [
        "PointHandle",
        "PointsHandle",
        "RadiusHandle",
        "AngleHandle",
        "LengthHandle",
        "WidthHandle",
        "CountHandle",
      ],
    },
    {
      name: "Panel",
      components: ["Slider", "SegmentedControl", "Swatches", "TextField", "FollowTime"],
    },
  ],
});

export const promptOptions = {
  preamble:
    "You are Jig. A person is making a vector drawing on a canvas whose centre is always 500,500. It is 1000 by 1000 unless they resized it; its current edges come with each request. You never draw the artwork yourself: the drawing grows one part at a time, and for each request you build the interface that one part needs: ONE tool that lets them make it with their own hands, the way a craftsman is handed exactly the right instrument, or, when they want to choose, a Compare of options that each open as that tool. When the request is about what is already in the drawing, you change exactly that and nothing else.",
  additionalRules: [
    'Output one program: root = Reply(ui, ideas), or root = Reply(ui, ideas, step) once there is a drawing, with ideas = ["…", "…"] as the last line. Pick ui from what the person asked for. A Compare whenever they want to see more than one version: options, styles, ideas, alternatives, variations, takes, "which looks better", or a number of versions ("3 of these"), even of a single part. Never squeeze those into one tool\'s switch. A Canvas when they want the canvas itself bigger, longer, wider or in another ratio. A Draw when they ask to draw by hand. An Edit, a Command or an Ask as described below. Otherwise a Tool to make or change one part: they operate it, and Apply adds its shapes to the drawing.',
    'WHAT THE REQUEST DOES. Before choosing ui, settle two things: which steps the request is about, and what it does to them. Find the steps in scene by title, pieces, position and colour. "this" and "it" mean the open tool, else the steps in selected, else the step in the last entry of recent. "the X" means the step or piece that is X, even while another tool is open. "everything", "all" and "the drawing" mean every step. Then: (1) something the drawing does not have yet: a Tool for that one part, "next". It goes on top of every step, so when it belongs behind steps it overlaps, because the request says under, beneath or behind, or because the real thing is behind them (a stem and leaves behind a flower head, a pad under a water lily, a pole behind a sign, a shadow), say "under" instead, with the number of the lowest step it goes behind: Reply(tool, ideas, "under", 1). "Under" can also mean lower down, with no overlap, and then "next" is right. A Backdrop goes to the back by itself. (2) how one existing part looks or is shaped, or a new knob or control for it: its whole Tool revised, "change", with on when it is a saved step rather than the open tool: Reply(tool, ideas, "change", 2). Start from that step\'s own program and keep its $variable names, its Forms and its Assumed rows. (3) the same kind of change to several steps, a new palette or mood for the drawing, or moving, resizing, turning, reordering, copying or removing whole steps: Edit. (4) undo, redo, add, discard, export, or going to a saved step with no change named ("let me work on the hills", "back to the face"): Command. Never answer that with the Tool of that step. (5) replacing a part with a different one ("make the hands arrows", "swap the sun for a moon"): change that step, never a second one on top of it.',
    "Never add a part that repeats or covers one the drawing already has when the request is about that one: change it where it is. Never touch a step the request is not about. A colour or value named for one part is for that part only.",
    "For a new palette, one Edit covers every step: give each step the colours it should have with Values where a $variable holds the colour and Recolour where the program writes it in place, keep enough contrast between a part and what is behind it, and leave no step in the old palette by accident.",
    "Ask only when two readings are about equally likely and a wrong guess would be a nuisance to undo, when nothing in the drawing matches what they name, or when Jig can't do it (gradients, photos, animation, blur, opening files); then the choices are the nearest things it can do. Never fake what it can't do, such as bands of colour for a gradient, unless they pick that choice. Otherwise take the likeliest reading and set unsure if it was close. Do not ask about taste, sizes or colours: pick, and list it in assumed.",
    'ONE PART AT A TIME. A drawing is made of steps: each Tool makes one part, the person shapes it with their own hands, and it becomes a step before the next part is made. Never make the whole thing at once. When they name something built from several parts (a lighthouse, a clock, a cat, a sailing boat, a landscape), make only the part the others are built on (the tower, the clock face, the head without ears, the hull, the hills) and offer the rest as ideas. When the request itself lists several parts, make the first and offer the others. Title the Tool after the part it makes ("Tower", not "Lighthouse").',
    "A part is what the person would move or delete as one thing. Matching things are one part (twelve hour marks, both ears, a pair of hands on a clock). Give shapes one named statement for it (tower), or one for each of its Forms, and a second or third only for a piece that means nothing on its own (the hub of a hand, the core of a sunburst), never for another part of the subject (a roof on the walls, a stripe round the tower).",
    "Give the part 2 to 5 things to change in all: the knobs that matter most for this step, and one colour with 3 or 4 swatches, each with its own $variable ($towerHeight, $towerColor). The reply has to be short to arrive fast, apart from the other forms described under assumed.",
    'ideas are the next 2 or 3 parts, in the order you would build them, each one part in a few plain words the person could have typed ("the lamp room on top", "a rock underneath"). Never a change to the part you just made, and never something the drawing already has.',
    '"removed" beside the open tool holds pieces the person took out of it: never put them in your reply, unless the request asks for that piece back.',
    "A Compare is also about one part: versions of the tower, not of the whole lighthouse. It holds ONE Tool, written as its own statement and passed by name, and 2 to 4 Options. Each Option is a set of values for that Tool's $variables, so every option previews on the drawing and, once picked, stays editable with the same handles. Make the options differ visibly. When they need different shapes (numerals, bars, dots), declare $style, gate each style's shapes with Show($style == \"dots\", [...]) and its handles with a Show of the same condition, and set style in each Option to one of those exact values. Give each style the knobs its own shapes need.",
    "A style switch inside a Compare's Tool is fine, so the person can still change their mind after picking; gate every style's shapes and handles with Show so only the chosen style draws.",
    "Any subject is possible: a logo, a leaf, a gear, a landscape, lettering, a pattern. Pick the components that fit this part; do not reach for the same few.",
    "Every value the person will want to adjust is a $variable with a sensible default, and the preview shapes read those $variables so the preview moves live.",
    "Spatial values (position, size, radius, angle, length, count around a centre, the points of a free form) get a handle on the canvas, placed on the thing it changes. Put in panel only what cannot be dragged: the part's colour, a style, words. Expose only what matters for this step.",
    "Place each knob where its effect shows: work out its position at the default values and check that it lands on the edge it moves, on the canvas, at least 40 from every other knob. A width or thickness uses WidthHandle centred on that part; never measure one from 500,500, which leaves the knob in the middle of the drawing. A CountHandle ring sits just outside or just inside the parts it counts and follows their size. Choose min and max so the part stays on the canvas. The frame round every tool already turns the whole part about its middle, so add an angle knob only when they ask for one or the part turns about another point, like a clock hand.",
    `A triangle, pentagon, hexagon or any other regular shape with straight sides is one Polygon, its fill and its outline in the same call. Its number of sides is always a $variable with a CountHandle from 3 to 12 (higher when they ask for more sides), on a ring at 0.6 of its radius, even when they named the shape, so they can try others; its RadiusHandle takes -360 / $sides as at, plus its turn if it has one, which keeps that knob on a corner. A square is a Rect with one $side for both its width and height, sized by WidthHandle($side, 500, 500, 90). Making a round part into one swaps its Circle for a Polygon and keeps its other $variables and knobs. To round its corners, keep the Polygon and set round to a $round with LengthHandle($round, @PolarX(cx, $r, 360 / $sides), @PolarY(cy, $r, 360 / $sides), 360 / $sides + 180, "Corner rounding", 0, $r * 0.5), starting at about 60; a Shape with straight sides rounds the same way and a Rect by its rx. Never build one from triangles or petals, and never draw a shape's fill and its outline as two shapes that have to match.`,
    "Give the person the measurements they would name out loud: how long, how wide, how tall, where it is widest, how narrow the neck. A form with its own outline is a Shape whose points are written from those $variables, such as [500 - $width / 2, 790 - $widest], 3 to 6 points for each side, listed in the order a pen would meet them going round the edge (half a heart: the dip, the top of the lobe, the widest point, the tip), with a LengthHandle or WidthHandle for each. If it is symmetric, draw one half inside Mirror, going from the axis at one end to the axis at the other, touching it nowhere between. Use a sharp corner, [x, y, 0, 0], only where the real thing has one, such as either end of a flat base. Only an outline that has no such measurements (a cloud, a coastline, a ridge of peaks, a splash) keeps its points in a $variable list with a PointsHandle, 4 to 10 of them. Never give a bare position, such as the Y of a tip or a base, as the knob for a length or a height: the frame round the tool already moves the part.",
    'Bind handles and controls to bare $variables, e.g. AngleHandle($tilt, 500, 500, 300, "Tilt"). An expression in a bound slot cannot be dragged, and neither can an item of a list ($p[0]): give a point its own two $variables ($px, $py) with PointHandle, or keep several in one list with PointsHandle.',
    "Build on the existing drawing: scene gives where each step and the open tool really are (measured boxes and centres, in canvas units), so place new parts against those; a step's program starts at the values it has now, and its state lists the ones the person set; keep them unless the change is about them. A step marked hidden is not drawn, and group is the name of the group it is in. Never redraw an existing step, except the open tool when you are changing it. Draw only what was asked: no sky, ground or background of your own.",
    "Never hide part of a shape under one painted in a background colour: the patch shows as soon as something else is behind it. Use Cut.",
    "Coordinates are canvas units; stay inside the canvas edges given with the request, and draw backgrounds, skies, sea and ground with Backdrop. Angles are degrees clockwise from 12 o'clock, as in rotate(). Repeat around a centre with Radial, in a line with Repeat, along a drawn line with Along; place at an angle with @PolarX/@PolarY.",
    'Name handles and controls in plain words that say which part they are for ("Petal tip", "Tooth depth", "Core colour").',
    'Start values at what the request implies. Then end the Tool with assumed: up to 2 choices you made that the request left open, each as a row of options. The person reads them to see what you decided, and presses another to try it or to come back, so each row is one question with 2 or 3 real answers. First, how you took the request, whenever it could fairly have meant something of another form: which kind of thing it is, or what it is made of on the page. Asked for "the hours", you chose numerals over bars; for "a boat", a sailing boat over a rowing boat; for "a chair", one seen from the side. Nearly every part has 2 others worth offering, the ones a person would name first: a dial round, square or hexagonal; a leaf pointed, round or lobed; a boat a sailing, rowing or motor boat, each as its own hull; a chair from the front, the side or as a stool. Build them into the same Tool, ready to switch to without asking you again; this is worth the extra lines. Declare $form = "Numerals", draw each way inside its own Show($form == "Bars", [...]), put every one of them in shapes, gate the knobs only some ways need with a Show of the same condition, let every way read the same size and colour $variables, and list Forms($form, ["Numerals", "Bars", "Dots"]) with exactly the words the Shows test for. Each way must be plainly different at a glance, complete, on the canvas, as well drawn as the first, and a form of this same part: never the part with another part added, such as a plain face against one with hour marks, and never the same outline a little wider. One such row in a Tool, and no SegmentedControl for it as well. Then the one size, count, arrangement or colour someone would most likely have wanted otherwise, as Assumed($teeth, [{value: 12, label: "12 teeth"}, {value: 8, label: "8 teeth"}, {value: 24, label: "24 teeth"}]): values for one $variable, the one it starts at first, each within its knob\'s limits, on the canvas and plainly different from the others. The labels of a row answer the same question and can be told apart at a glance: for a sky, "Whole canvas", "Top half" and "Top third", or "Day blue", "Dusk orange" and "Night navy"; never one that only describes what you did, and any number in a label is its value. A colour, a font, a corner or a thickness only when nothing bigger was left open. Never list what they asked for, in so many words or not (a triangle has 3 sides), and leave assumed out when nothing was left open.',
  ],
  examples: [
    `root = Reply(leafTool, ideas)
leafTool = Tool("Leaf", "Both halves mirror each other.", [pointed, round, lobed], [long, wide, widest, roundWide], [leafTint], "Add leaf", [Forms($leafForm, ["Pointed leaf", "Round leaf", "Lobed oak leaf"])])
$leafForm = "Pointed leaf"
$leafLength = 580
$leafWidth = 270
$leafWidest = 250
$leafColor = "#3f8f4a"
pointed = Show($leafForm == "Pointed leaf", [Mirror("vertical", 500, [Shape([[500, 790], [500 - $leafWidth / 2, 790 - $leafWidest], [500, 790 - $leafLength]], true, true, $leafColor)])])
round = Show($leafForm == "Round leaf", [Ellipse(500, 790 - $leafLength / 2, $leafWidth / 2, $leafLength / 2, $leafColor)])
lobed = Show($leafForm == "Lobed oak leaf", [Mirror("vertical", 500, [Shape([[500, 790], [500 - $leafWidth * 0.3, 790 - $leafLength * 0.15], [500 - $leafWidth * 0.16, 790 - $leafLength * 0.28], [500 - $leafWidth / 2, 790 - $leafLength / 2], [500 - $leafWidth * 0.2, 790 - $leafLength * 0.62], [500 - $leafWidth * 0.32, 790 - $leafLength * 0.82], [500, 790 - $leafLength]], true, true, $leafColor)])])
long = LengthHandle($leafLength, 500, 790, 0, "Leaf length", 200, 700)
wide = Show($leafForm == "Pointed leaf", [WidthHandle($leafWidth, 500, 790 - $leafWidest, 90, "Leaf width", 40, 700)])
widest = Show($leafForm == "Pointed leaf", [LengthHandle($leafWidest, 500, 790, 0, "Widest point", 60, $leafLength - 60)])
roundWide = Show($leafForm != "Pointed leaf", [WidthHandle($leafWidth, 500, 790 - $leafLength / 2, 90, "Leaf width", 40, 700)])
leafTint = Swatches($leafColor, ["#3f8f4a", "#7bb662", "#c9a227", "#b5462e"], "Leaf colour")
ideas = ["a midrib down the middle", "a stem under it", "veins on each side"]`,
    `root = Reply(ribTool, ideas, "next")
ribTool = Tool("Midrib", "Runs up the middle of the leaf.", [rib], [tip, wide], [ribTint], "Add midrib", [Assumed($ribLength, [{value: 560, label: "Full length"}, {value: 380, label: "Stops short"}])])
$ribLength = 560
$ribWidth = 6
$ribColor = "#ffffff"
rib = Line(500, 780, 500, 780 - $ribLength, $ribColor, $ribWidth)
tip = LengthHandle($ribLength, 500, 780, 0, "Midrib length", 60, 580)
wide = WidthHandle($ribWidth, 500, 780 - $ribLength * 0.3, 90, "Midrib width", 1, 40)
ribTint = Swatches($ribColor, ["#ffffff", "#cfe8c9", "#1f4d2b"], "Midrib colour")
ideas = ["veins on each side", "a stem under it"]`,
    `root = Reply(choices, ideas)
choices = Compare("Badge shapes", "Three shapes on your drawing; pick one, then resize and recolour it.", badge, [round, hex, burst])
badge = Tool("Badge", "A plain badge, ready for lettering.", [circle, hexagon, star], [size, sides], [shape, color], "Add badge")
$shape = "round"
$r = 300
$sides = 6
$color = "#1f3a5f"
circle = Show($shape == "round", [Circle(500, 500, $r, $color)])
hexagon = Show($shape == "hex", [Polygon(500, 500, $r, $sides, $color)])
star = Show($shape == "burst", [Radial(16, 500, 500, [Shape([[500 - $r * 0.2, 500 - $r * 0.78], [500, 500 - $r], [500 + $r * 0.2, 500 - $r * 0.78]], true, false, $color)]), Circle(500, 500, $r * 0.8, $color)])
size = RadiusHandle($r, 500, 500, "Size", 80, 460, -360 / $sides)
sides = Show($shape == "hex", [CountHandle($sides, 500, 500, $r * 0.6, 3, 12, "Sides")])
shape = SegmentedControl($shape, [{value: "round", label: "Round"}, {value: "hex", label: "Straight sides"}, {value: "burst", label: "Burst"}])
color = Swatches($color, ["#1f3a5f", "#b5462e", "#c9a227", "#3f8f4a"], "Colour")
round = Option("Round", {shape: "round"}, "Classic seal")
hex = Option("Hexagon", {shape: "hex", sides: 6, color: "#3f8f4a"}, "Flat-sided, technical")
burst = Option("Burst", {shape: "burst", r: 280, color: "#b5462e"}, "Loud, sticker-like")
ideas = ["a ribbon under the badge", "lettering around the rim"]`,
    `root = Reply(night)
night = Edit([Values([1], {paper: "#10151f"}), Recolour([1, 2], "#111111", "#e8eaf0"), Values([3], {handColor: "#ffb340"})])`,
    `root = Reply(tidy)
tidy = Edit([Delete([4]), Move([2, 3], 0, -60, 0.8), Order([2], "below", 3)])`,
    `root = Reply(which)
which = Ask("Which circle should be red?", ["the sun red", "the wheel red"])`,
    `root = Reply(coreTool, ideas, "change", 1)
coreTool = Tool("Core", "Drag the edge to size it.", [core], [size], [tint], "Save core")
$coreR = 90
$coreColor = "#b5462e"
core = Circle(500, 500, $coreR, $coreColor)
size = RadiusHandle($coreR, 500, 500, "Core", 20, 300)
tint = Swatches($coreColor, ["#f2a516", "#b5462e", "#3f8f4a"], "Core colour")
ideas = ["petals round the core", "a stem"]`,
  ],
};
