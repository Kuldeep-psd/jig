// Canvas units. The centre is always 500,500 whatever the size, so resizing never moves what is drawn.
export type CanvasSize = { w: number; h: number };
export const HOME: CanvasSize = { w: 1000, h: 1000 };
export const bounds = ({ w, h }: CanvasSize) => ({ x: 500 - w / 2, y: 500 - h / 2, w, h });
export const clampSide = (v: number) =>
  Math.round(Math.min(4000, Math.max(100, Number.isFinite(v) ? v : 1000)));

/** A point: [x, y]; [x, y, dx, dy] with a curve handle either side; [x, y, dx, dy, bx, by] when the one behind differs. */
export type Pt = number[];
export type PathKind = { closed: boolean; smooth: boolean };
export const toPts = (v: unknown): Pt[] =>
  Array.isArray(v)
    ? v
        .filter(
          (p): p is Pt =>
            Array.isArray(p) &&
            p.length >= 2 &&
            p.every((n) => typeof n === "number" && Number.isFinite(n)),
        )
        .map((p) => p.slice(0, p.length >= 6 ? 6 : p.length >= 4 ? 4 : 2))
    : [];
export const hasCurve = (p: Pt) => p.slice(2).some((n) => n !== 0);

/** How far the curve pulls away from point i, ahead of it or behind it: its own handle, or when smooth one taken from its neighbours. */
export function pull(
  pts: Pt[],
  i: number,
  { closed, smooth }: PathKind,
  ahead: boolean,
): [number, number] {
  const n = pts.length,
    at = (k: number) => pts[closed ? (k + n) % n : Math.max(0, Math.min(n - 1, k))];
  const p = at(i),
    a = at(i - 1),
    b = at(i + 1);
  if (p.length >= 4) return !ahead && p.length >= 6 ? [p[4], p[5]] : [p[2], p[3]];
  if (!smooth) return [0, 0];
  // An open line's first or last side bends like the one next to it, or it would run straight and then turn.
  if (!closed && n > 2 && i === (ahead ? 0 : n - 1)) {
    const near = pull(pts, ahead ? 1 : n - 2, { closed, smooth }, !ahead),
      q = ahead ? b : a,
      way = ahead ? 1 : -1;
    return [0, 1].map((k) => (way * 2 * (q[k] - p[k])) / 3 - near[k]) as [number, number];
  }
  // Catmull-Rom, but never more than a third of the side it bends: a short side next to a long one would bulge.
  const dx = (b[0] - a[0]) / 6,
    dy = (b[1] - a[1]) / 6,
    side = ahead ? b : a;
  const len = Math.hypot(dx, dy),
    most = Math.hypot(side[0] - p[0], side[1] - p[1]) / 3,
    k = len > most ? most / len : 1;
  return [dx * k, dy * k];
}
/** Point i as an arc of this radius, or less where its sides are too short for it. */
function corner(pts: Pt[], i: number, radius: number) {
  const n = pts.length,
    p = pts[i],
    [a, b] = [pts[(i - 1 + n) % n], pts[(i + 1) % n]].map((q) => {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      return { x: (q[0] - p[0]) / len, y: (q[1] - p[1]) / len, len };
    });
  const tan = Math.tan(Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y))) / 2),
    back = Math.min(radius / tan, a.len / 2, b.len / 2);
  if (!(back > 0.01) || tan > 1000) return `${p[0]} ${p[1]}`; // two points in one place, or no corner at all
  const r = back * tan,
    sweep = a.x * b.y - a.y * b.x < 0 ? 1 : 0;
  return `${p[0] + a.x * back} ${p[1] + a.y * back} A ${r} ${r} 0 0 ${sweep} ${p[0] + b.x * back} ${p[1] + b.y * back}`;
}
/** SVG path data through the points. `round` is a radius for the corners of a straight-sided one. */
export function shapePath(pts: Pt[], closed: boolean, smooth: boolean, round = 0) {
  if (pts.length < 2) return "";
  if (!smooth && !pts.some(hasCurve)) {
    const rounds = (i: number) =>
      round > 0 && (closed ? pts.length > 2 : i > 0 && i < pts.length - 1);
    return `M ${pts.map((p, i) => (rounds(i) ? corner(pts, i, round) : `${p[0]} ${p[1]}`)).join(" L ")}${closed ? " Z" : ""}`;
  }
  const n = pts.length,
    kind = { closed, smooth };
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = pts[i],
      q = pts[(i + 1) % n],
      a = pull(pts, i, kind, true),
      b = pull(pts, (i + 1) % n, kind, false);
    d += ` C ${p[0] + a[0]} ${p[1] + a[1]} ${q[0] - b[0]} ${q[1] - b[1]} ${q[0]} ${q[1]}`;
  }
  return d + (closed ? " Z" : "");
}
/** The line a Mirror folds across: x = at, or y = at when across. */
export type FoldLine = { across: boolean; at: number };
/** Whether these points are half an outline: they start and end on the fold. */
export const isHalf = (pts: Pt[], { across, at }: FoldLine) =>
  pts.length > 2 &&
  [pts[0], pts[pts.length - 1]].every((p) => Math.abs(p[across ? 1 : 0] - at) < 0.5);
/** Half an outline joined to its mirror image as one closed outline: a tip where it meets the fold steeply, one flat run where it meets it square on. */
export function joinMirrored(listed: Pt[], smooth: boolean, { across, at }: FoldLine): Pt[] {
  // The same point twice in a row is one point.
  let half = listed.filter(
    (p, i) => !i || Math.hypot(p[0] - listed[i - 1][0], p[1] - listed[i - 1][1]) > 0.5,
  );
  // A last side along the fold draws nothing: the rest was listed from the wrong end, so turn it round.
  if (half.length > 3 && Math.abs(half[half.length - 2][across ? 1 : 0] - at) < 0.5) {
    const turn = ([x, y, dx, dy, bx = dx, by = dy]: Pt) =>
      dx === undefined ? [x, y] : [x, y, -bx, -by, -dx, -dy];
    half = [...half.slice(1, -1).reverse().map(turn), half[half.length - 1]];
  }
  const kind = { closed: false, smooth },
    last = half.length - 1,
    flip = ([x, y]: Pt) => (across ? [x, -y] : [-x, y]),
    pts = half.map((p, i) => ({
      p: p.slice(0, 2),
      ahead: pull(half, i, kind, true) as Pt,
      behind: pull(half, i, kind, false) as Pt,
    })),
    back = (v: Pt) => flip(v).map((n) => -n),
    along = across ? 0 : 1;
  for (const [end, next, side] of [
    [0, 1, "ahead"],
    [last, last - 1, "behind"],
  ] as const) {
    if (!smooth || half[end].length >= 4) continue;
    const [a, b] = [half[end], half[next]],
      steep = Math.abs(b[along] - a[along]) / (Math.abs(b[1 - along] - a[1 - along]) || 1e-6);
    pts[end][side][along] *= Math.max(0, Math.min(1, (steep - 0.4) * 2.5)); // eased, so nothing snaps during a drag
  }
  return [
    ...pts.map(({ p, ahead, behind }, i) => [
      ...p,
      ...(i === last ? back(behind) : ahead),
      ...(i === 0 ? back(ahead) : behind),
    ]),
    ...pts
      .slice(1, -1)
      .reverse()
      .map(({ p: [x, y], ahead, behind }) => [
        ...(across ? [x, 2 * at - y] : [2 * at - x, y]),
        ...back(behind),
        ...back(ahead),
      ]),
  ];
}
/** The middle of the line from point i to the next, on the curve itself. */
export function middle(pts: Pt[], i: number, kind: PathKind): Pt {
  const j = (i + 1) % pts.length,
    p = pts[i],
    q = pts[j],
    a = pull(pts, i, kind, true),
    b = pull(pts, j, kind, false);
  return [0, 1].map((k) => (p[k] + 3 * (p[k] + a[k]) + 3 * (q[k] - b[k]) + q[k]) / 8);
}
/** One more point halfway along from point i. A curve keeps its shape: it is split, not redrawn. */
export function insertPoint(pts: Pt[], i: number, kind: PathKind): Pt[] {
  const j = (i + 1) % pts.length,
    p = pts[i],
    q = pts[j],
    mid = middle(pts, i, kind),
    round = (v: Pt) => v.map((n) => Math.round(n * 10) / 10);
  const out = [...pts];
  if (kind.smooth || hasCurve(p) || hasCurve(q)) {
    const a = pull(pts, i, kind, true),
      b = pull(pts, j, kind, false);
    mid.push(...[0, 1].map((k) => (p[k] + a[k] + 2 * (q[k] - b[k]) + q[k]) / 4 - mid[k]));
    out[i] = round([p[0], p[1], a[0] / 2, a[1] / 2, ...pull(pts, i, kind, false)]);
    out[j] = round([q[0], q[1], ...pull(pts, j, kind, true), b[0] / 2, b[1] / 2]);
  }
  out.splice(i + 1, 0, round(mid));
  return out;
}
/** Of the points kept from a hand-drawn stroke, makes the ones where the hand turned sharply true corners. */
export function markCorners(stroke: Pt[], kept: Pt[], reach: number, closed: boolean): Pt[] {
  const n = stroke.length;
  const away = (i: number, step: number) => {
    for (let c = 1; c < n; c++) {
      const k = closed ? (((i + step * c) % n) + n) % n : i + step * c;
      if (k < 0 || k >= n) return null;
      if (Math.hypot(stroke[k][0] - stroke[i][0], stroke[k][1] - stroke[i][1]) >= reach)
        return stroke[k];
    }
    return null;
  };
  return kept.map((p) => {
    const i = stroke.indexOf(p),
      a = away(i, -1),
      b = away(i, 1);
    if (!a || !b) return p;
    const u = [p[0] - a[0], p[1] - a[1]],
      v = [b[0] - p[0], b[1] - p[1]];
    const turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
    return turn > Math.PI / 3 ? [p[0], p[1], 0, 0] : p;
  });
}

/** Where a whole step sits: turned and scaled about cx,cy, then shifted by x,y. */
export type Place = { x: number; y: number; scale: number; rotate: number; cx: number; cy: number };
export const placeTransform = (p?: Place) =>
  p &&
  `translate(${p.x + p.cx} ${p.y + p.cy}) rotate(${p.rotate}) scale(${p.scale}) translate(${-p.cx} ${-p.cy})`;
export const placePoint = (p: Place, x: number, y: number): [number, number] => {
  const a = (p.rotate * Math.PI) / 180,
    dx = (x - p.cx) * p.scale,
    dy = (y - p.cy) * p.scale;
  return [
    p.x + p.cx + dx * Math.cos(a) - dy * Math.sin(a),
    p.y + p.cy + dx * Math.sin(a) + dy * Math.cos(a),
  ];
};
/** The same placement measured about another centre: nothing moves on screen. */
export function repivot(p: Place | undefined, cx: number, cy: number): Place {
  if (!p) return { x: 0, y: 0, scale: 1, rotate: 0, cx, cy };
  const [x, y] = placePoint(p, cx, cy);
  return { ...p, x: x - cx, y: y - cy, cx, cy };
}
/** Where a step ends up when the whole group it is in is moved, turned or resized. */
export function placeWithin(group: Place, p: Place = repivot(undefined, 500, 500)): Place {
  const [x, y] = placePoint(group, p.x + p.cx, p.y + p.cy),
    tidy = (n: number, by: number) => Math.round(n * by) / by;
  const turn = ((((p.rotate + group.rotate + 180) % 360) + 360) % 360) - 180;
  return {
    ...p,
    x: tidy(x - p.cx, 100),
    y: tidy(y - p.cy, 100),
    scale: tidy(p.scale * group.scale, 10000),
    rotate: tidy(turn, 100),
  };
}

/** Ramer-Douglas-Peucker: the fewest points that stay within tolerance of the stroke. */
export function simplify(pts: Pt[], tolerance: number): Pt[] {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0],
    [bx, by] = pts[pts.length - 1],
    len = Math.hypot(bx - ax, by - ay);
  let far = 0,
    at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const d = len
      ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / len
      : Math.hypot(x - ax, y - ay);
    if (d > far) {
      far = d;
      at = i;
    }
  }
  if (far <= tolerance) return [pts[0], pts[pts.length - 1]];
  return [
    ...simplify(pts.slice(0, at + 1), tolerance).slice(0, -1),
    ...simplify(pts.slice(at), tolerance),
  ];
}

/** A rectangle in canvas units. */
export type Box = { x: number; y: number; w: number; h: number };

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Angles are degrees clockwise from 12 o'clock, as in SVG rotate(), so 90 is 3 o'clock. */
export const sin = (deg: number) => Math.sin(rad(deg));
export const cos = (deg: number) => Math.cos(rad(deg));
/** The point `d` away from cx, cy at an angle. */
export const polar = (cx: number, cy: number, d: number, deg: number) =>
  [cx + d * sin(deg), cy - d * cos(deg)] as const;
