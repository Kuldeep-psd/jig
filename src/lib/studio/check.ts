// Checks on the programs the model writes, so the prompt doesn't have to ask the model to check itself.
// Everything here is exact: which values a shape reads, and where each knob sits at its default.
import {
  evaluate,
  parseExpression,
  tokenize,
  type ElementNode,
  type EvaluationContext,
  type ParseResult,
} from "@openuidev/lang-core";
import { z } from "zod/v4";

import { functions } from "./functions";
import { polar } from "./geometry";
import {
  argsOf,
  callEnd,
  isUsable,
  LEDGER,
  statements,
  withoutDeadControls,
  withEveryForm,
  withSoundAssumptions,
} from "./program";

type Edges = { x: number; y: number; w: number; h: number };
const HOME_EDGES: Edges = { x: 0, y: 0, w: 1000, h: 1000 };
/** Reads a program with a library's parser. */
type Parse = (program: string) => ParseResult;

const callable = Object.fromEntries(
  functions.map(({ name, fn, params, returns }) => [
    name,
    { fn, params: z.toJSONSchema(params), returns: z.toJSONSchema(returns ?? z.unknown()) },
  ]),
) as EvaluationContext["functions"];
/** What an expression comes to at the tool's defaults, following names and $variables. */
function reader(lines: { name: string; text: string }[]) {
  const source = new Map(lines.map((l) => [l.name, l.text]));
  const run = (expr: string, seen: string[] = []): unknown => {
    const next = (name: string) =>
      source.has(name) && !seen.includes(name) ? run(source.get(name)!, [...seen, name]) : NaN;
    return evaluate(parseExpression(tokenize(expr)), {
      getState: next,
      resolveRef: next,
      functions: callable,
    });
  };
  return run;
}
/** Turns a length knob round when it runs away from its part: a point of a Shape is where it would land the other way, and none is where it lands now. */
export function withKnobsOnTheirPart(program: string): string {
  const lines = statements(program),
    run = reader(lines);
  const points = lines.flatMap(({ text }) =>
    [...text.matchAll(/\bShape\(/g)].flatMap((m) => {
      const pts = run(argsOf(text, m.index)[0]);
      return Array.isArray(pts) ? pts.filter(Array.isArray) : [];
    }),
  ) as number[][];
  let turned = false;
  const lands = (cx: number, cy: number, length: number, deg: number) => {
    const axis = deg % 180 ? 0 : 1,
      at = polar(cx, cy, length, deg)[axis];
    return points.some((p) => Math.abs(p[axis] - at) < 0.5);
  };
  const out = lines.map(({ name, text }) => {
    // On its own, or inside a Show. From the last one back, so the places of the others hold.
    for (const { index } of [...text.matchAll(/\bLengthHandle\(/g)].reverse()) {
      const a = argsOf(text, index),
        [length, cx, cy, angle] = a.slice(0, 4).map((e) => run(e)) as number[];
      if (![length, cx, cy].every(Number.isFinite) || ![0, 90, 180, 270].includes(angle)) continue;
      const other = (angle + 180) % 360;
      if (lands(cx, cy, length, angle) || !lands(cx, cy, length, other)) continue;
      turned = true;
      text = `${text.slice(0, index)}LengthHandle(${a.with(3, String(other)).join(", ")}${text.slice(callEnd(text, index))}`;
    }
    return { name, text };
  });
  return turned ? out.map((s) => `${s.name} = ${s.text}`).join("\n") : program;
}
/** Each knob's place on the canvas at the tool's default values: [label, x, y]. PointsHandle is left out (it sits on its points). */
function knobProblems(program: string, canvas: Edges) {
  const found: string[] = [];
  const lines = statements(program);
  const source = new Map(lines.map((l) => [l.name, l.text]));
  const run = reader(lines);
  const value = (expr: string | undefined, fallback: number) => {
    const result = expr ? run(expr) : fallback;
    return typeof result === "number" ? result : NaN; // not a number we can place
  };
  const shapes = lines
    .filter(
      (l) =>
        !l.name.startsWith("$") &&
        !/^(?:Reply|Tool|Assumed|Forms|Compare|Option|Slider|SegmentedControl|Swatches|TextField|FollowTime|Canvas|Draw)\(|^(?:Show\(.*\[)?\w*Handle\(/.test(
          l.text,
        ),
    )
    .map((l) => l.text)
    .concat(lines.filter((l) => l.text.startsWith("Tool(")).map((l) => argsOf(l.text)[2] ?? ""))
    .join("\n");
  // Show($style == "dots", [sizeKnob]) gates a knob declared elsewhere.
  const gates = new Map(
    lines.flatMap(({ text }) => {
      const m = text.match(/^Show\(([^,]+),\s*\[([\w\s,]+)\]/);
      return m ? m[2].split(",").map((n) => [n.trim(), m[1].trim()] as const) : [];
    }),
  );
  const knobs: { name: string; gate: string; x: number; y: number }[] = [];
  for (const { name, text } of lines) {
    for (const m of text.matchAll(/\b(Point|Points|Radius|Angle|Length|Width|Count)Handle\(/g)) {
      const a = argsOf(text, m.index),
        kind = m[1];
      for (const v of kind === "Point" ? a.slice(0, 2) : a.slice(0, 1)) {
        if (kind === "Point" && !source.has(v) && a.slice(0, 2).some((o) => source.has(o)))
          continue; // runs along one line
        if (!source.has(v)) found.push(`${name} drives ${v}, which is not a declared $variable`);
        else if (!new RegExp(`\\${v}\\b`).test(shapes))
          found.push(`${name} drives ${v}, which no shape reads`);
      }
      if (kind === "Points") continue;
      const n = (i: number, d = 0) => value(a[i], d);
      const [x, y] =
        kind === "Point"
          ? [n(0), n(1)]
          : kind === "Radius"
            ? polar(n(1), n(2), n(0), n(6, 135))
            : kind === "Angle"
              ? polar(n(1), n(2), n(3), n(0))
              : kind === "Length"
                ? polar(n(1), n(2), n(0), n(3))
                : kind === "Width"
                  ? polar(n(1), n(2), n(0) / 2, n(3))
                  : polar(n(1), n(2), n(3), ((n(0) - n(4)) / Math.max(1, n(5) - n(4))) * 300);
      if (Number.isNaN(x + y)) continue; // an expression this script can't work out
      if (x < canvas.x || x > canvas.x + canvas.w || y < canvas.y || y > canvas.y + canvas.h)
        found.push(`${name} starts off the canvas (${Math.round(x)}, ${Math.round(y)})`);
      // A short length from the centre is right for a pivoting Bar's own length or tail; a rim's thickness never is.
      const v = `\\${a[0]}\\b`,
        ofBar = new RegExp(`Bar\\(500, 500,[^\\n]*${v}`).test(shapes),
        ofStroke = new RegExp(`(?:Circle|Polygon)\\([^\\n]*,\\s*${v}\\s*\\)`).test(shapes);
      if (
        n(1) === 500 &&
        n(2) === 500 &&
        n(0) < 60 &&
        ((kind === "Length" && !ofBar) || (kind === "Width" && ofStroke))
      )
        found.push(
          `${name} measures a small length from the centre, so its knob sits in the middle of the drawing`,
        );
      const gate = text.match(/^Show\(([^,]+),/)?.[1] ?? gates.get(name) ?? "";
      for (const k of knobs)
        if ((!gate || !k.gate || k.gate === gate) && Math.hypot(k.x - x, k.y - y) < 26)
          found.push(`${name} and ${k.name} start on top of each other`);
      knobs.push({ name, gate, x, y });
    }
  }
  return found;
}
export const problems = (program: string, parse: Parse, canvas: Edges = HOME_EDGES) => {
  const { root, meta, stateDeclarations = {} } = parse(program);
  const found: unknown[] = [
    ...(meta.errors ?? []),
    ...(meta.unresolved ?? []).map((u) => `unresolved ${u}`),
    ...(meta.orphaned ?? []).filter((o) => o !== LEDGER).map((o) => `orphaned ${o}`),
  ];
  found.push(...knobProblems(program, canvas));
  // An Option may only set $variables its Tool declares, or picking it changes nothing.
  const ui = root?.props.ui as ElementNode | undefined;
  if (!isUsable(ui))
    found.push(
      "nothing to use: no tool with shapes, no options, no canvas size and no drawing tool",
    );
  if (ui?.typeName === "Compare") {
    const tool = ui.props.tool as ElementNode | undefined;
    if (!tool?.statementId)
      found.push(
        "Compare's Tool is inline: it must be its own statement so options can preview it",
      );
    // The parser also lists variables that are only read, so keep the ones the program declares.
    const declared = new Set(statements(program).map((l) => l.name));
    const defaults = Object.fromEntries(
      Object.entries(stateDeclarations).filter(([k]) => declared.has(k)),
    );
    // Values a $variable is compared against, e.g. $style == "dots": an option must use one of them.
    const compared = (k: string) =>
      new Set(
        [...program.matchAll(new RegExp(`\\$${k}\\s*==\\s*("[^"]*"|'[^']*'|[\\w.-]+)`, "g"))].map(
          (m) => m[1].replace(/^["']|["']$/g, ""),
        ),
      );
    const seen = new Map<string, string>();
    for (const o of (ui.props.options as ElementNode[] | undefined) ?? []) {
      const label = String(o.props.label);
      const values = (o.props.values as Record<string, unknown>) ?? {};
      for (const [raw, v] of Object.entries(values)) {
        const k = raw.replace(/^\$/, "");
        if (!(`$${k}` in defaults)) {
          found.push(`option "${label}" sets undeclared ${raw}`);
          continue;
        }
        const allowed = compared(k);
        if (allowed.size && !allowed.has(String(v)))
          found.push(`option "${label}" sets ${k} to "${v}", which no Show tests for`);
      }
      const set = Object.entries(values).map(([k, v]) => [`$${k.replace(/^\$/, "")}`, v]);
      const full = JSON.stringify(
        Object.entries({ ...defaults, ...Object.fromEntries(set) }).sort(),
      );
      if (seen.has(full))
        found.push(`options "${seen.get(full)}" and "${label}" would preview the same`);
      else seen.set(full, label);
    }
  }
  return found;
};

/** Cleans up a finished reply. `fixed` says what was removed, in words for the person; `found` lists what code can't fix. */
export function tidied(
  program: string,
  parse: Parse,
  canvas: Edges = HOME_EDGES,
  before?: { program: string },
  request = "",
) {
  const { program: live, dropped } = withoutDeadControls(withEveryForm(program));
  const what = dropped.length === 1 ? "a knob" : `${dropped.length} knobs`;
  const fixed = dropped.length ? `Removed ${what} that moved nothing (${dropped.join(", ")}).` : "";
  const sound = withSoundAssumptions(withKnobsOnTheirPart(live), before, request);
  return { program: sound, fixed, found: problems(sound, parse, canvas).map(String) };
}
