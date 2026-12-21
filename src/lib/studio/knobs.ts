// Knobs on a small part would pile up, and their names would cover the art. So a knob waits until there is
// room to use it, and only the one being used says what it is.

/** A knob as it stands on screen: its centre, and how long what it measures is, in pixels. A point has no size, and never waits. */
export type Seat = { x: number; y: number; size: number; point?: boolean; shown?: boolean };

/** The least a knob can measure and still be dragged with care, and the least two knobs can stand apart. */
const SMALLEST = 28,
  APART = 20; // as far as a press reaches, so no knob lies under another's

/** Which knobs wait: they have no room yet. The first written is the one that stays. One already in use stays too, or it would go as it is let go of. */
export function waiting(seats: Seat[]): boolean[] {
  const stays: Seat[] = [];
  const wait = seats.map((s) => {
    const out =
      !s.point &&
      !s.shown &&
      (s.size < SMALLEST || stays.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < APART));
    if (!out) stays.push(s);
    return out;
  });
  // A tool always has something to drag.
  if (!stays.length && seats.length) {
    const sizes = seats.map((s) => s.size);
    wait[sizes.indexOf(Math.max(...sizes))] = false;
  }
  return wait;
}

export type Rect = { left: number; top: number; right: number; bottom: number };
const over = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** Where a name of w by h goes, from its knob's centre: beyond the end being dragged if it fits on the canvas there, else to either side of it. `away` is the way out, in degrees from up. */
export function namePlace(
  knob: { x: number; y: number },
  name: { w: number; h: number },
  gap: number,
  away: number,
  canvas: Rect,
  others: { x: number; y: number }[],
): [number, number] {
  const turn = (((away + 45) % 360) + 360) % 360,
    first = Math.floor(turn / 90); // 0 above, 1 right, 2 below, 3 left
  const sides: [number, number][] = [
    [-name.w / 2, -gap - name.h],
    [gap, -name.h / 2],
    [-name.w / 2, gap],
    [-gap - name.w, -name.h / 2],
  ];
  // Straight back lies over what is being changed, so that comes last. Along a side, it slides to stay on the canvas.
  const order = [0, 1, 3, 2].map((i): [number, number] => {
    const side = (first + i) % 4,
      [dx, dy] = sides[side];
    return side % 2
      ? [dx, Math.max(canvas.top - knob.y, Math.min(canvas.bottom - knob.y - name.h, dy))]
      : [Math.max(canvas.left - knob.x, Math.min(canvas.right - knob.x - name.w, dx)), dy];
  });
  const cost = ([dx, dy]: [number, number]) => {
    const at = {
      left: knob.x + dx,
      top: knob.y + dy,
      right: knob.x + dx + name.w,
      bottom: knob.y + dy + name.h,
    };
    const outside = name.w * name.h - over(at, canvas);
    const covered = others.reduce(
      (sum, o) =>
        sum + over(at, { left: o.x - 10, right: o.x + 10, top: o.y - 10, bottom: o.y + 10 }),
      0,
    );
    return outside * 4 + covered;
  };
  return order.reduce((best, side) => (cost(side) < cost(best) - 1 ? side : best));
}

/** The pointer for pulling along a line, in degrees from up as it looks on screen. */
export const pullCursor = (deg: number) =>
  ["ns-resize", "nesw-resize", "ew-resize", "nwse-resize"][
    Math.round((((deg % 180) + 180) % 180) / 45) % 4
  ];

/** Settles every knob in a layer: which wait, and where each name goes. Reads the page, so it runs after a render. */
function settle(layer: SVGGElement) {
  const knobs = [...layer.querySelectorAll<SVGGElement>(".ts-knob")],
    canvas = layer.ownerSVGElement?.getBoundingClientRect(),
    m = layer.getScreenCTM();
  if (!canvas?.width || !m) return;
  const scale = Math.hypot(m.a, m.b),
    tilt = (Math.atan2(m.b, m.a) * 180) / Math.PI,
    zoom = scale.toFixed(3),
    held = knobs.some((k) => k.dataset.lit === "hold");
  const at = knobs.map((k) => {
    const p = new DOMPoint(Number(k.dataset.x), Number(k.dataset.y)).matrixTransform(m);
    return { x: p.x, y: p.y };
  });
  // Once one has been held, those there stay as they are, until zooming makes more room.
  if (held) for (const k of knobs) if (!k.hasAttribute("data-waits")) k.dataset.held = zoom;
  if (!held) {
    const wait = waiting(
      knobs.map((k, i) => ({
        ...at[i],
        size: k.dataset.size ? Number(k.dataset.size) * scale : Infinity,
        point: "point" in k.dataset,
        shown: k.dataset.held === zoom,
      })),
    );
    knobs.forEach((k, i) => k.toggleAttribute("data-waits", wait[i]));
  }
  knobs.forEach((k, i) => {
    const name = k.querySelector<SVGGElement>(".ts-name"),
      words = name?.querySelector("text");
    if (!name || !words) return;
    const w = words.getBBox().width + 24,
      px = Number(k.dataset.unit) * scale;
    const [dx, dy] = namePlace(
      at[i],
      { w: w * px, h: 36 * px },
      22 * px,
      Number(k.dataset.away ?? 90) + tilt,
      canvas,
      held ? [] : at.filter((_, j) => j !== i && !knobs[j].hasAttribute("data-waits")),
    );
    name.querySelector("rect")!.setAttribute("width", String(w));
    name.setAttribute("transform", `translate(${dx / px} ${dy / px})`);
  });
}
const due = new Set<SVGGElement>();
/** Settles a layer once, after everything in this render is in place and before it is painted. */
export function settleSoon(layer: SVGGElement | null | undefined) {
  if (!layer || due.has(layer)) return;
  due.add(layer);
  queueMicrotask(() => {
    due.delete(layer);
    if (layer.isConnected) settle(layer);
  });
}
