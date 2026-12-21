// What to say while a reply streams in, read from the lines that have arrived so far.

const SHAPES =
  "Circle|Ellipse|Polygon|Rect|Backdrop|Along|Line|Path|Text|Bar|Shape|Group|Cut|Radial|RadialLabels|Mirror|Repeat";
const SHAPE_TYPE = new RegExp(`^(?:${SHAPES})$`);
const HAS_CARD = /[=(]\s*(?:Tool|Compare)\(\s*"[^"]+"\s*,\s*"[^"]+"/;
const HAS_SHAPE = new RegExp(`\\b(?:${SHAPES})\\([^\\n]*\\n`);
const HAS_KNOB = /\b\w+Handle\([^\n]*\n/;

export const hasShape = (program: string) => HAS_SHAPE.test(program);
export const hasKnob = (program: string) => HAS_KNOB.test(program);

export const STAGES = {
  wait: "Working out your tool",
  card: "Setting up the tool",
  draw: "Drawing the shapes",
  knobs: "Placing the knobs",
  options: "Setting out the options",
  canvas: "Sizing the canvas",
  rework: "Reworking it",
  edit: "Changing the drawing",
} as const;
export type Stage = keyof typeof STAGES;

/** How far a new reply has got. */
export function stageOf(program: string): Stage {
  if (/[=(]\s*Canvas\(/.test(program)) return "canvas";
  if (/[=(]\s*(?:Edit|Command|Ask)\(/.test(program)) return "edit";
  if (!HAS_CARD.test(program)) return "wait";
  if (/[=(]\s*Compare\(/.test(program)) return "options";
  if (!hasShape(program)) return "card";
  return hasKnob(program) ? "knobs" : "draw";
}

/** The lines that have arrived whole. */
const complete = (program: string) => program.slice(0, program.lastIndexOf("\n")).split("\n");

/** An identifier in the program as words: "leftEar" and "left_ear" are both "left ear". */
export const words = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();

/** The newest piece in words, such as "Drawing rays" or "Placing the core knob". Undefined when its name says nothing, like c1. */
export function newestPiece(program: string) {
  for (const line of complete(program).reverse()) {
    const [, name, type] = /^\s*(\w+)\s*=\s*(\w+)\(/.exec(line) ?? [];
    if (!type) continue;
    if (type.endsWith("Handle")) {
      const label = /"([^"]+)"/.exec(line)?.[1];
      return label && `Placing the ${label.toLowerCase()} knob`;
    }
    if (SHAPE_TYPE.test(type))
      return name.length >= 3 && !/\d/.test(name) ? `Drawing ${words(name)}` : undefined;
  }
}

/** "3 shapes" or "1 knob". Only whole lines count, so the number never runs ahead of the drawing. */
export function counted(program: string, what: "shape" | "knob") {
  const lines = complete(program);
  const n =
    what === "knob"
      ? (lines.join("\n").match(/\b\w+Handle\(/g) ?? []).length
      : lines.filter((l) => SHAPE_TYPE.test(/^\s*\w+\s*=\s*(\w+)\(/.exec(l)?.[1] ?? "")).length;
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}
