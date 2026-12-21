"use client";

import { useEffect, useRef, type MutableRefObject } from "react";

import type { CanvasSize } from "@/lib/studio/geometry";
import { KNOB, KNOB_RGB } from "@/lib/studio/look";

import type { Lead } from "./pip";

// The wait, in the studio's own terms: a dot grid sweeps up from the prompt, Pip roams it looking for what
// to build, and when the tool is ready the grid clears outward from wherever Pip was. While the tool is worked
// out the field leads and Pip follows its path; once shapes arrive Pip leads and the guides cross where it works.
export type FieldPhase = "idle" | "wait" | "draw";

const STEP = 40,
  SPEED = 1700,
  RING_EVERY = 1.7,
  RING_LIFE = 1.6;
const GREY = [196, 198, 204],
  HOT = KNOB_RGB;
const smooth = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return c * c * (3 - 2 * c);
};

function roam(t: number, W: number, H: number, START: number[]) {
  const x = W / 2 + (290 * Math.sin(t * 0.95) + 80 * Math.sin(t * 2.3)) * (W / 1000),
    y = H * 0.48 + (250 * Math.sin(t * 1.3 + 0.9) + 70 * Math.cos(t * 2.05)) * (H / 1000);
  const k = smooth(t / 0.9); // flies in from the prompt
  return [START[0] + (x - START[0]) * k, START[1] + (y - START[1]) * k];
}

export function Field({
  phase,
  size,
  at,
}: {
  phase: FieldPhase;
  size: CanvasSize;
  at: MutableRefObject<Lead>;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const run = useRef<{ born: number; left: number; quiet: number; leftAt?: number[] }>({
    born: 0,
    left: 0,
    quiet: 0,
  }); // seconds; 0 means "not started"

  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const r = run.current;
    const now = () => performance.now() / 1000;
    if (phase === "idle") {
      if (!r.born) return;
      r.left = now();
    } else {
      if (!r.born || r.left) {
        r.born = now();
        r.quiet = 0;
      }
      r.left = 0;
    }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0,
      last = now();
    // Any canvas is drawn at the same area, so the grid keeps its density and the sweep its pace.
    const u = Math.sqrt(size.w * size.h) / 1000,
      W = size.w / u,
      H = size.h / u,
      START = [W / 2, H + 10];
    const cols = Math.round(W / STEP),
      rows = Math.round(H / STEP);
    const DOTS = Array.from({ length: cols * rows }, (_, i) => [
      ((i % cols) + 0.5) * (W / cols),
      (Math.floor(i / cols) + 0.5) * (H / rows),
    ]);

    const frame = () => {
      const t = now(),
        age = t - r.born,
        gone = r.left ? t - r.left : 0;
      const box = canvas.getBoundingClientRect(),
        dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(canvas.clientWidth * dpr),
        h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if ((r.left && (still || gone > 0.95)) || !box.width) {
        if (r.left) r.born = r.left = 0;
        else raf = requestAnimationFrame(frame);
        return;
      }
      const s = w / W;
      ctx.setTransform(s, 0, 0, s, 0, 0);

      // Once shapes arrive the grid steps back so the drawing leads.
      r.quiet += ((phase === "draw" ? 1 : 0) - r.quiet) * (still ? 1 : Math.min(1, (t - last) * 4));
      last = t;
      let [kx, ky] = roam(r.left ? r.left - r.born : age, W, H, START);
      const a = at.current;
      if (r.left) {
        // The clearing wave stays where Pip finished.
        if (!r.leftAt) r.leftAt = [a.x * W, a.y * H];
        if (a.lead === "pip") [kx, ky] = r.leftAt;
      } else if (a.lead === "pip") {
        r.leftAt = undefined;
        kx = a.x * W;
        ky = a.y * H;
      } else {
        r.leftAt = undefined;
        a.x = kx / W;
        a.y = ky / H;
      }
      const leads = a.lead === "field",
        onPaper = kx >= 0 && kx <= W && ky >= 0 && ky <= H;
      const rings = [0, 1].map((i) => {
        const at = (Math.floor(age / RING_EVERY) - i) * RING_EVERY,
          a = age - at;
        return leads && at > 0 && a < RING_LIFE && !r.left
          ? { from: roam(at, W, H, START), radius: a * 260, power: 1 - a / RING_LIFE }
          : null;
      });

      for (const [x, y] of DOTS) {
        let heat = 0,
          px = x,
          py = y,
          shown = 1;
        if (!still) {
          const dx = x - kx,
            dy = y - ky,
            d = Math.hypot(dx, dy) || 1;
          const arrive = age * SPEED - Math.hypot(x - START[0], y - START[1]);
          shown = smooth(arrive / 160);
          heat = Math.exp(-((arrive - 60) ** 2) / 9000) * 0.8;
          const near = Math.exp(-(d * d) / 15000) * (r.left ? 1 - smooth(gone / 0.3) : 1);
          heat = Math.max(heat, near);
          px += (dx / d) * near * 24;
          py += (dy / d) * near * 24;
          for (const ring of rings)
            if (ring)
              heat = Math.max(
                heat,
                Math.exp(
                  -((Math.hypot(x - ring.from[0], y - ring.from[1]) - ring.radius) ** 2) / 1100,
                ) *
                  ring.power *
                  0.75,
              );
          if (r.left) {
            // the clearing wave
            const wave = gone * SPEED - d;
            heat = Math.max(heat, Math.exp(-(wave ** 2) / 5000) * 0.9);
            shown *= 1 - smooth(wave / 120);
          }
        }
        if (shown < 0.02) continue;
        const [cr, cg, cb] = GREY.map((g, i) => Math.round(g + (HOT[i] - g) * heat));
        ctx.globalAlpha = shown * (0.85 - 0.5 * r.quiet * (1 - heat));
        ctx.fillStyle = `rgb(${cr} ${cg} ${cb})`;
        ctx.beginPath();
        ctx.arc(px, py, 2.2 + heat * 4.6, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!still && onPaper) {
        const size = r.left ? 1 - smooth(gone / 0.22) : smooth(age / 0.25);
        ctx.strokeStyle = KNOB;
        ctx.globalAlpha = 0.35 * size;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 8]);
        ctx.beginPath();
        ctx.moveTo(kx, 0);
        ctx.lineTo(kx, H);
        ctx.moveTo(0, ky);
        ctx.lineTo(W, ky);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (!still || r.left) raf = requestAnimationFrame(frame);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [phase, size.w, size.h, at]);

  return <canvas ref={ref} className="st-field" aria-hidden="true" />;
}
