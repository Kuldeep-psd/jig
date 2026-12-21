"use client";

import { useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";

// Pip: the logo's knob come alive. The knob is its body, the dotted rail its arm, the diamond its hand.
// The hand is the cursor: it goes to whatever is being made, the eyes follow it, and the tag says what it is doing.
// It works in ink and white, so violet still means "you can grab this"; it turns violet only when it listens,
// and when it hands over the tool by tapping each knob into place.

export type PipMode =
  | "asleep"
  | "awake"
  | "listening"
  | "writing"
  | "wait"
  | "card"
  | "draw"
  | "knobs"
  | "options"
  | "canvas"
  | "rework"
  | "tour"
  | "done"
  | "stopped"
  | "oops";
/** Where the agent is, from 0 to 1 across the canvas. The Field leads while the tool is worked out, Pip after. */
export type Lead = { x: number; y: number; lead: "field" | "pip" };
type Face = "open" | "wide" | "happy" | "sleep" | "dizzy" | "blink";
type Pt = [number, number];

const FACE: Partial<Record<PipMode, Face>> = {
  asleep: "sleep",
  listening: "wide",
  canvas: "wide",
  done: "happy",
  tour: "happy",
  stopped: "blink",
  oops: "dizzy",
};
const toneOf = (m: PipMode) =>
  m === "asleep" ? "asleep" : m === "listening" || m === "tour" ? "lit" : "ink";
const AT_BAR = new Set<PipMode>(["asleep", "awake", "listening", "writing", "stopped"]);
const HELD: Partial<Record<PipMode, number>> = { done: 1200, stopped: 360, oops: 1600 }; // then back to the bar
const DWELL = 300,
  MAKING = new Set<PipMode>(["wait", "card", "draw"]);
// Rounded, so the server and the browser draw the same ticks.
const r2 = (n: number) => Math.round(n * 100) / 100;
const KNURL = Array.from({ length: 12 }, (_, i) => {
  const a = (i * Math.PI) / 6;
  return `M${r2(Math.cos(a) * 13.1)} ${r2(Math.sin(a) * 13.1)}L${r2(Math.cos(a) * 15.1)} ${r2(Math.sin(a) * 15.1)}`;
});

function Eyes({ face }: { face: Face }) {
  const eye = (s: number) => {
    const cx = s * 3.8,
      cy = 0.2;
    if (face === "blink")
      return (
        <path
          key={s}
          d={`M${cx - 2.3} ${cy + 0.4}h4.6`}
          stroke="#fff"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      );
    if (face === "happy")
      return (
        <path
          key={s}
          d={`M${cx - 2.4} ${cy + 1.2}q2.4 -3.6 4.8 0`}
          fill="none"
          stroke="#fff"
          strokeWidth={1.7}
          strokeLinecap="round"
        />
      );
    if (face === "sleep")
      return (
        <path
          key={s}
          d={`M${cx - 2.3} ${cy}q2.3 2.4 4.6 0`}
          fill="none"
          stroke="#a3a3af"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      );
    if (face === "dizzy")
      return (
        <path
          key={s}
          d={`M${cx - 1.9} ${cy - 1.9}l3.8 3.8M${cx + 1.9} ${cy - 1.9}l-3.8 3.8`}
          stroke="#fff"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      );
    const wide = face === "wide";
    return (
      <ellipse key={s} cx={cx} cy={cy} rx={wide ? 2.9 : 2.55} ry={wide ? 3.9 : 3.35} fill="#fff" />
    );
  };
  const pupils = face === "open" || face === "wide";
  return (
    <>
      {eye(-1)}
      {eye(1)}
      {pupils && (
        <g className="pip-pupils">
          <circle cx={-3.8} cy={0.2} r={face === "wide" ? 1.25 : 1.55} />
          <circle cx={3.8} cy={0.2} r={face === "wide" ? 1.25 : 1.55} />
        </g>
      )}
    </>
  );
}

const rectOf = (q: string | Element | null | undefined) => {
  const el = typeof q === "string" ? document.querySelector(q) : q;
  const r = el?.getBoundingClientRect();
  return r && r.width + r.height > 0 ? r : null;
};

export function Pip({
  mode,
  say,
  at,
  previewG,
  onSettled,
}: {
  mode: PipMode;
  say: string;
  at: MutableRefObject<Lead>;
  previewG: SVGGElement | null;
  onSettled: () => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    body = useRef<SVGGElement>(null),
    hand = useRef<SVGGElement>(null),
    rail = useRef<SVGPathElement>(null);
  const frame = useRef<SVGRectElement>(null),
    tag = useRef<HTMLSpanElement>(null),
    squash = useRef<SVGGElement>(null);
  const live = useRef({ mode, settle: onSettled, previewG });
  useLayoutEffect(() => {
    live.current = { mode, settle: onSettled, previewG };
  });
  const wake = useRef(() => {});
  const tagSize = useRef([0, 0]);
  useLayoutEffect(() => {
    const t = tag.current;
    if (t) tagSize.current = [t.offsetWidth, t.offsetHeight];
  }, [say, mode]);
  useEffect(() => wake.current(), [mode]);
  // What the hand is going to: shapes as they arrive (each held long enough to read), or a knob on the tour.
  const goal = useRef<{
    queue: { pt: Pt; box?: DOMRect }[];
    now?: { pt: Pt; box?: DOMRect };
    since: number;
    knob?: { pt: Pt; el: Element };
  }>({ queue: [], since: 0 });

  // Shapes arriving: OpenUI's Renderer streams them into the preview layer, one statement at a time.
  useEffect(() => {
    if (!previewG) return;
    const seen = { n: 0 };
    const look = () => {
      const n = previewG.childElementCount,
        last = previewG.lastElementChild;
      if (n <= seen.n || !last || !MAKING.has(live.current.mode)) {
        seen.n = n;
        return;
      }
      seen.n = n;
      const box = rectOf(last),
        canvas = rectOf(".st-board");
      if (!box || !canvas) return;
      // The corner farthest from the middle of the canvas, so Pip stands off the drawing, not on it.
      const backdrop = last.closest("[data-backdrop]") || last.querySelector("[data-backdrop]");
      const mx = canvas.left + canvas.width / 2,
        my = canvas.top + canvas.height / 2;
      const x = backdrop ? canvas.left + 24 : box.left + box.width / 2 >= mx ? box.right : box.left;
      const y = backdrop ? canvas.top + 24 : box.top + box.height / 2 >= my ? box.bottom : box.top;
      const q = goal.current.queue;
      q.push({
        pt: [
          Math.min(canvas.right - 8, Math.max(canvas.left + 8, x)),
          Math.min(canvas.bottom - 8, Math.max(canvas.top + 8, y)),
        ],
        box: backdrop ? undefined : box,
      });
      if (q.length > 3) q.splice(0, q.length - 1); // behind the stream: go to the newest
    };
    const watch = new MutationObserver(look);
    watch.observe(previewG, { childList: true });
    return () => watch.disconnect();
  }, [previewG]);

  // The hand-off: tap each knob, nearest first; each one springs up as it is touched.
  useEffect(() => {
    if (mode !== "tour") return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let ended = false,
      start = 0;
    const knobs = () => [...document.querySelectorAll<SVGGElement>(".st-handles .ts-knob")];
    const end = () => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(start);
      timers.forEach(clearTimeout);
      knobs().forEach((k) => k.classList.add("is-dropped"));
      goal.current.knob = undefined;
      live.current.settle();
    };
    const centre = (k: Element): Pt => {
      const r = k.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    };
    // A frame later: the new tool fills in its values after its first render, which puts the knobs where they belong.
    start = requestAnimationFrame(() => {
      const left = knobs().map((k) => ({ k, pt: centre(k) })),
        order: typeof left = [];
      let from = goal.current.now?.pt ?? left[0]?.pt;
      while (from && left.length && order.length < 6) {
        const f = from,
          i = left.reduce(
            (best, k, j) =>
              Math.hypot(k.pt[0] - f[0], k.pt[1] - f[1]) <
              Math.hypot(left[best].pt[0] - f[0], left[best].pt[1] - f[1])
                ? j
                : best,
            0,
          );
        order.push(left[i]);
        from = left[i].pt;
        left.splice(i, 1);
      }
      // Each knob pops the moment the hand reaches it (see the loop); the first hop is the long one.
      const at = (i: number) => (i ? 320 + (i - 1) * 260 : 0);
      order.forEach(({ k }, i) =>
        timers.push(
          setTimeout(() => {
            goal.current.knob?.el.classList.add("is-dropped");
            goal.current.knob = { pt: centre(k), el: k };
          }, at(i)),
        ),
      );
      timers.push(setTimeout(end, at(order.length) + 120));
    });
    timers.push(setTimeout(end, 2000)); // whatever happens, the knobs are all out by now
    window.addEventListener("pointerdown", end, true);
    return () => {
      window.removeEventListener("pointerdown", end, true);
      end();
    };
  }, [mode]);

  // Done, stopped, oops: a short flourish, a beat to read it, then back to the bar.
  useEffect(() => {
    const hold = HELD[mode];
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches,
      el = squash.current;
    if (!still && el) {
      if (mode === "done")
        el.animate(
          [
            { rotate: "0deg" },
            { rotate: "-14deg", translate: "0 -4px" },
            { rotate: "12deg" },
            { rotate: "-8deg", translate: "0 -4px" },
            { rotate: "6deg" },
            { rotate: "0deg" },
          ],
          { duration: 480, easing: "ease-in-out" },
        );
      if (mode === "oops")
        el.animate(
          [
            { translate: "0 0" },
            { translate: "-4px 0" },
            { translate: "4px 0" },
            { translate: "-3px 0" },
            { translate: "3px 0" },
            { translate: "0 0" },
          ],
          { duration: 320 },
        );
      if (mode === "awake" || mode === "wait")
        el.animate([{ scale: "1 1" }, { scale: "1.1 0.88" }, { scale: "1 1" }], {
          duration: 300,
          easing: "cubic-bezier(0.3, 1.9, 0.5, 1)",
        });
    }
    if (hold === undefined) return;
    const t = setTimeout(() => live.current.settle(), hold);
    return () => clearTimeout(t);
  }, [mode]);

  // One loop: the hand springs to its goal, the body follows on its rail, the eyes look at the hand.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const s = {
      h: [0, 0] as Pt,
      v: [0, 0] as Pt,
      b: [0, 0] as Pt,
      ready: false,
      last: performance.now(),
    };
    let raf = 0;
    // The loop stops while Pip rests. A new mode, a resize or the prompt moving wakes it.
    wake.current = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    addEventListener("resize", wake.current);
    const moved = new ResizeObserver(() => wake.current());
    const ask = document.querySelector(".st-ask");
    if (ask) moved.observe(ask);
    const tick = () => {
      raf = 0;
      const m = live.current.mode,
        now = performance.now(),
        dt = Math.min(0.05, (now - s.last) / 1000),
        main = el.getBoundingClientRect();
      s.last = now;
      const U = innerWidth < 900 ? 1.06 : 1.25,
        rel = (p: Pt): Pt => [p[0] - main.left, p[1] - main.top];
      const bar = rectOf(".st-bar"),
        canvas = rectOf(".st-board"),
        field = rectOf(".st-field") ?? canvas;
      let handTo: Pt | null = null,
        bodyTo: Pt | null = null,
        box: DOMRect | undefined;
      const g = goal.current;
      if (AT_BAR.has(m) && bar) {
        const B: Pt = [bar.left + 30, bar.top - 2]; // low enough to stay off the canvas above
        const off: Pt =
          m === "asleep"
            ? [18, 4]
            : m === "listening"
              ? [0, -25]
              : m === "writing"
                ? [23 + (still ? 0 : 14 * Math.sin(now / 190)), 7]
                : m === "stopped"
                  ? [22, 0]
                  : [22, -22];
        bodyTo = rel(B);
        handTo = rel([B[0] + off[0] * U, B[1] + off[1] * U]);
      } else if (m === "wait" && field) {
        handTo = rel([
          field.left + at.current.x * field.width,
          field.top + at.current.y * field.height,
        ]);
      } else if (m === "card" && innerWidth >= 900) {
        const t = rectOf(".st-card-wrap .ts-card-title");
        if (t) handTo = rel([t.left - 12, t.top + t.height / 2]);
      } else if (m === "draw") {
        if (g.queue.length && (!g.now || now - g.since > DWELL)) {
          g.now = g.queue.shift();
          g.since = now;
        }
        if (g.now) {
          handTo = rel(g.now.pt);
          box = g.now.box;
        }
      } else if (m === "knobs" || m === "rework") {
        const p = rectOf(live.current.previewG);
        if (p) handTo = rel([p.right, p.top]);
      } else if (m === "options") {
        const o =
          rectOf(".ts-option.is-waiting .ts-option-art") ??
          rectOf(".st-compare-layer .ts-option:last-child .ts-option-art");
        if (o) handTo = rel([o.right, o.top]);
      } else if (m === "canvas" && canvas) handTo = rel([canvas.right, canvas.bottom]);
      else if (m === "tour" && g.knob) handTo = rel(g.knob.pt);
      else if (m === "oops") handTo = [s.b[0] - 24 * U, s.b[1] + 6 * U]; // limp, and off the words in the prompt
      if (!MAKING.has(m)) {
        g.now = undefined;
        g.queue.length = 0;
      }
      if (!handTo) handTo = s.ready ? s.h : bar ? rel([bar.left + 52, bar.top - 32]) : [0, 0];
      if (!bodyTo) {
        // Off to the side of the work, away from the middle of the canvas.
        const c: Pt = canvas
          ? rel([canvas.left + canvas.width / 2, canvas.top + canvas.height / 2])
          : handTo;
        const dx = handTo[0] - c[0],
          dy = handTo[1] - c[1],
          d = Math.hypot(dx, dy) || 1;
        bodyTo =
          m === "oops" || m === "done"
            ? s.b
            : [handTo[0] + (dx / d) * 38, handTo[1] + (dy / d) * 38];
        if (m === "card") bodyTo = [handTo[0] - 34, handTo[1] + 10];
      }
      if (!s.ready) {
        s.h = [...handTo] as Pt;
        s.b = [...bodyTo] as Pt;
        s.ready = true;
      }
      if (still) {
        s.h = handTo;
        s.b = bodyTo;
      } else {
        const w = m === "tour" ? 24 : 16; // critically damped: settles in about 300ms however far it goes
        for (const i of [0, 1]) {
          s.v[i] += (w * w * (handTo[i] - s.h[i]) - 2 * w * s.v[i]) * dt;
          s.h[i] += s.v[i] * dt;
        }
        const k = 1 - Math.exp(-(AT_BAR.has(m) ? 12 : 8) * dt);
        s.b = [s.b[0] + (bodyTo[0] - s.b[0]) * k, s.b[1] + (bodyTo[1] - s.b[1]) * k];
        const dx = s.b[0] - s.h[0],
          dy = s.b[1] - s.h[1],
          d = Math.hypot(dx, dy) || 1,
          keep = Math.min(80, Math.max(18 * U, d));
        if (!AT_BAR.has(m)) s.b = [s.h[0] + (dx / d) * keep, s.h[1] + (dy / d) * keep];
      }
      // Kept on the stage: never off the edge, never under the card.
      const pad = 16 * U;
      s.b = [
        Math.min(main.width - pad, Math.max(pad, s.b[0])),
        Math.min(main.height - pad, Math.max(pad, s.b[1])),
      ];

      if (m === "tour" && g.knob && Math.hypot(s.h[0] - handTo[0], s.h[1] - handTo[1]) < 10)
        g.knob.el.classList.add("is-dropped");
      const [hx, hy] = s.h,
        [bx, by] = s.b,
        ax = hx - bx,
        ay = hy - by,
        d = Math.hypot(ax, ay) || 1,
        ux = ax / d,
        uy = ay / d;
      body.current?.setAttribute("transform", `translate(${bx} ${by}) scale(${U})`);
      hand.current?.setAttribute("transform", `translate(${hx} ${hy}) scale(${U}) rotate(45)`);
      el.querySelector(".pip-pupils")?.setAttribute(
        "transform",
        `translate(${ux * 1.05} ${uy * 1.05})`,
      );
      const a0 = 12.7 * U,
        a1 = d - 7.2 * U,
        sag = m === "oops" ? 5 * U : 0;
      rail.current?.setAttribute(
        "d",
        a1 > a0
          ? `M${bx + ux * a0} ${by + uy * a0}Q${bx + (ux * (a0 + a1)) / 2} ${by + (uy * (a0 + a1)) / 2 + sag} ${bx + ux * a1} ${by + uy * a1}`
          : "",
      );
      rail.current?.setAttribute("stroke-dasharray", `0.01 ${3.4 * U}`);
      rail.current?.setAttribute("stroke-width", String(2 * U));
      if (frame.current) {
        if (box) {
          const [fx, fy] = rel([box.left, box.top]);
          frame.current.setAttribute("x", String(fx));
          frame.current.setAttribute("y", String(fy));
          frame.current.setAttribute("width", String(box.width));
          frame.current.setAttribute("height", String(box.height));
        }
        frame.current.style.opacity = box ? "1" : "0";
      }
      const t = tag.current;
      if (t) {
        const [tw, th] = tagSize.current;
        const right = ux <= 0 || bx + 20 * U + tw > main.width - 8;
        const tx = right && !(bx - 20 * U - tw < 8) ? bx - 20 * U - tw : bx + 20 * U;
        t.style.transform = `translate(${Math.round(Math.max(8, tx))}px, ${Math.round(by - th / 2)}px)`;
      }
      // The canvas's guides and dots follow Pip once it is drawing.
      if (AT_BAR.has(m)) at.current = { x: 0.5, y: 1, lead: "field" };
      else if (field && m !== "wait")
        at.current = {
          x: (s.h[0] + main.left - field.left) / field.width,
          y: (s.h[1] + main.top - field.top) / field.height,
          lead: "pip",
        };
      else if (m === "wait") at.current.lead = "field";
      const resting =
        AT_BAR.has(m) &&
        m !== "writing" &&
        Math.hypot(...s.v) < 0.05 &&
        Math.hypot(s.h[0] - handTo[0], s.h[1] - handTo[1]) < 0.5 &&
        Math.hypot(s.b[0] - bodyTo[0], s.b[1] - bodyTo[1]) < 0.5;
      if (!resting) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", wake.current);
      moved.disconnect();
    };
  }, [at]);

  const face = FACE[mode] ?? "open",
    words = AT_BAR.has(mode) ? "" : say;
  return (
    <div ref={root} className="st-pip" data-mode={mode} data-tone={toneOf(mode)} aria-hidden="true">
      <svg>
        <rect ref={frame} className="pip-frame" rx={2} />
        <path ref={rail} className="pip-rail" />
        <g ref={body}>
          <g className="pip-knurl">
            {KNURL.map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
          <g ref={squash} className="pip-squash">
            <circle r={11.25} fill="none" stroke="rgba(11,11,14,.45)" strokeWidth={1} />
            <circle className="pip-fill" r={9.5} strokeWidth={2.5} />
            <path
              className="pip-glint"
              d="M-5.89 -2.85a6.46 6.46 0 0 1 4.75-3.8"
              fill="none"
              stroke="#fff"
              strokeWidth={1.4}
              strokeLinecap="round"
            />
            <Eyes face={face} />
          </g>
        </g>
        <g ref={hand}>
          <rect
            x={-5.6}
            y={-5.6}
            width={11.2}
            height={11.2}
            rx={1.6}
            fill="none"
            stroke="rgba(11,11,14,.45)"
            strokeWidth={1}
          />
          <rect
            className="pip-fill"
            x={-4.5}
            y={-4.5}
            width={9}
            height={9}
            rx={1.2}
            strokeWidth={2.25}
          />
        </g>
      </svg>
      <span
        ref={tag}
        className={mode === "oops" ? "st-pip-tag is-error" : "st-pip-tag"}
        data-on={words ? "" : undefined}
      >
        {words}
      </span>
    </div>
  );
}
