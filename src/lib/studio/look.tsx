// Jig's look in code: the knob colour, which SVG attributes can't read from CSS, and the icons.
import type { DrawKind } from "./program";

/** Everything you can grab is this violet, and nothing else is. */
export const KNOB = "#5b4bff",
  KNOB_HI = "#7c6fff",
  KNOB_RGB = [91, 75, 255] as const;
/** The ring outside a knob's white collar, so it reads on white paper and on light art. */
export const KNOB_EDGE = "rgba(11, 11, 14, 0.45)";

// The OpenUI controls in a tool's card, in Jig's dark: Slider and SegmentedControl read these.
export const JIG_DARK = {
  intelligentFont: "var(--font-inter), Inter, system-ui, sans-serif",
  intelligentCanvas: "#16161b",
  intelligentSurface: "#1e1e24",
  intelligentSurfaceStrong: "#27272e",
  intelligentInk: "#f4f4f6",
  intelligentInkHover: "#ffffff",
  intelligentOnInk: "#0b0b0e",
  intelligentMuted: "#a3a3af",
  intelligentFaint: "#8a8a96",
  intelligentBorder: "rgba(255, 255, 255, 0.08)",
  intelligentBorderStrong: "rgba(255, 255, 255, 0.14)",
  intelligentHover: "rgba(255, 255, 255, 0.05)",
  intelligentPressed: "rgba(255, 255, 255, 0.08)",
  intelligentRangeTrack: "#27272e",
  intelligentRangeThumb: KNOB,
  intelligentFocus: KNOB,
  intelligentRadiusSm: "6px",
  intelligentRadiusMd: "8px",
  intelligentRadiusLg: "12px",
  intelligentRadiusXl: "14px",
};

// Paths from Lucide (lucide.dev, ISC licence), on a 24 by 24 grid.
export const ICONS = {
  undo: ["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
  redo: ["m15 14 5-5-5-5", "M20 9H9.5a5.5 5.5 0 0 0 0 11H13"],
  download: ["M12 15V3", "m7 10 5 5 5-5", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"],
  send: ["m5 12 7-7 7 7", "M12 19V5"],
  mic: [
    "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z",
    "M19 10v2a7 7 0 0 1-14 0v-2",
    "M12 19v3",
  ],
  chevron: ["m9 18 6-6-6-6"],
  copy: ["M8 8h12v12H8z", "M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"],
  forward: ["M5 3h14", "m18 13-6-6-6 6", "M12 7v14"],
  back: ["M5 21h14", "m6 11 6 6 6-6", "M12 17V3"],
  trash: [
    "M3 6h18",
    "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6",
    "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
  ],
  swap: ["M8 3 4 7l4 4", "M4 7h16", "m16 21 4-4-4-4", "M20 17H4"],
  close: ["M18 6 6 18", "m6 6 12 12"],
  hide: [
    "M10.6 5.1A10 10 0 0 1 22 12a13 13 0 0 1-1.7 2.7",
    "M6.6 6.6A13 13 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.4-1.6",
    "M9.9 9.9a3 3 0 1 0 4.2 4.2",
    "m2 2 20 20",
  ],
  curve: ["M4 19C4 9 20 15 20 5", "M2 19h4", "M18 5h4"],
  alert: ["M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20", "M12 8v4", "M12 16h.01"],
} satisfies Record<string, string[]>;

export const DRAW_ICONS: Record<DrawKind, string[]> = {
  pen: [
    "M15.7 21.3a1 1 0 0 1-1.4 0l-1.6-1.6a1 1 0 0 1 0-1.4l5.6-5.6a1 1 0 0 1 1.4 0l1.6 1.6a1 1 0 0 1 0 1.4z",
    "m18 13-1.4-6.9a1 1 0 0 0-.7-.8L3.2 2a1 1 0 0 0-1.2 1.2l3.3 12.7a1 1 0 0 0 .8.7L13 18",
    "m2.3 2.3 7.3 7.3",
    "M13 11a2 2 0 1 1-4 0a2 2 0 1 1 4 0",
  ],
  pencil: ["M3 17c4-12 6 6 9-3s5-6 9-5"],
  rectangle: ["M4 5h16v14H4z"],
  ellipse: ["M3 12a9 6.5 0 1 0 18 0a9 6.5 0 1 0-18 0"],
  line: ["M5 19 19 5"],
  text: ["M4 7V4h16v3", "M9 20h6", "M12 4v16"],
};

export function Icon({ d, size = 18 }: { d: string | readonly string[]; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {(typeof d === "string" ? [d] : d).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

/** The two knob shapes as small marks: a circle turns or sizes, a diamond moves or stretches. */
export function Glyph({ shape }: { shape: "circle" | "diamond" }) {
  return (
    <svg className="ts-glyph" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
      {shape === "circle" ? (
        <circle cx="5" cy="5" r="3.5" />
      ) : (
        <rect x="2.5" y="2.5" width="5" height="5" transform="rotate(45 5 5)" />
      )}
    </svg>
  );
}

/** Two knobs on a rail: the product's own length handle. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg className="st-mark" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path
        d="M6 18 18 6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="0.01 3"
        opacity="0.7"
      />
      <circle cx="6" cy="18" r="3.75" fill={KNOB} stroke="currentColor" strokeWidth="1.5" />
      <rect
        x="14.25"
        y="2.25"
        width="7.5"
        height="7.5"
        rx="1"
        transform="rotate(45 18 6)"
        fill={KNOB}
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/** Pip's face alone, for the card's progress row. */
export function PipFace() {
  return (
    <svg className="pip-face" viewBox="-12 -12 24 24" width="16" height="16" aria-hidden="true">
      <circle r={9.5} fill="#0b0b0e" stroke="#fff" strokeWidth={2.5} />
      <ellipse cx={-3.8} cy={0.2} rx={2.55} ry={3.35} fill="#fff" />
      <ellipse cx={3.8} cy={0.2} rx={2.55} ry={3.35} fill="#fff" />
      <circle cx={-3.1} cy={0.4} r={1.55} fill="#0b0b0e" />
      <circle cx={4.5} cy={0.4} r={1.55} fill="#0b0b0e" />
    </svg>
  );
}
