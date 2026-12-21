// What code checks in every tool the model writes, so the prompt doesn't have to ask the model to check itself.
// Exact answers only: liveness from the program's own references, positions from its own numbers.
import { argsOf, isUsable, LEDGER, statements, withoutDeadControls, withSoundAssumptions } from "./program";

type Edges = { x: number; y: number; w: number; h: number };
const HOME_EDGES: Edges = { x: 0, y: 0, w: 1000, h: 1000 };
type Node = { typeName?: string; props?: Record<string, unknown> };
type Parsed = { root?: Node; meta: { errors?: unknown[]; unresolved?: unknown[]; orphaned?: unknown[] } };

const rad = (d: number) => (d * Math.PI) / 180;
const polar = (cx: number, cy: number, d: number, a: number): [number, number] => [cx + d * Math.sin(rad(a)), cy - d * Math.cos(rad(a))];
/** Each knob's place on the artboard at the tool's default values: [label, x, y]. PointsHandle is left out (it sits on its points). */
function knobProblems(program: string, board: Edges = HOME_EDGES) {
  const found: string[] = [];
  const lines = statements(program);
  const defaults = new Map(lines.filter((l) => l.name.startsWith("$")).map((l) => [l.name, l.text]));
  const fns = { PolarX: (cx: number, d: number, a: number) => polar(cx, 0, d, a)[0], PolarY: (cy: number, d: number, a: number) => polar(0, cy, d, a)[1], Sin: (d: number) => Math.sin(rad(d)), Cos: (d: number) => Math.cos(rad(d)), Min: Math.min, Max: Math.max };
  const value = (expr: string | undefined, fallback: number): number => {
    if (!expr) return fallback;
    const js = expr.replace(/\$\w+/g, (v) => `(${defaults.get(v) ?? "NaN"})`).replace(/@(\w+)/g, (_, f) => `fns.${f}`);
    // Arithmetic only: anything else (strings, unknown calls) is not a number we can place.
    if (!/^[\d\s.+\-*/%(),]*$/.test(js.replace(/fns\.(?:PolarX|PolarY|Sin|Cos|Min|Max)|NaN/g, ""))) return NaN;
    try { return Number(new Function("fns", `return ${js}`)(fns)); } catch { return NaN; }
  };
  const shapes = lines.filter((l) => !l.name.startsWith("$") && !/^(?:Reply|Tool|Assumed|Compare|Option|Slider|SegmentedControl|Swatches|TextField|FollowTime|Canvas|Draw)\(|^(?:Show\(.*\[)?\w*Handle\(/.test(l.text)).map((l) => l.text)
    .concat(lines.filter((l) => l.text.startsWith("Tool(")).map((l) => argsOf(l.text)[2] ?? "")).join("\n");
  // Show($style == "dots", [sizeKnob]) gates a knob declared elsewhere.
  const gates = new Map(lines.flatMap(({ text }) => {
    const m = text.match(/^Show\(([^,]+),\s*\[([\w\s,]+)\]/);
    return m ? m[2].split(",").map((n) => [n.trim(), m[1].trim()] as const) : [];
  }));
  const knobs: { name: string; gate: string; x: number; y: number }[] = [];
  for (const { name, text } of lines) {
    for (const m of text.matchAll(/\b(Point|Points|Radius|Angle|Length|Width|Count)Handle\(/g)) {
      let depth = 0, end = m.index!;
      for (; end < text.length; end++) { if (text[end] === "(") depth++; if (text[end] === ")" && !--depth) break; }
      const a = argsOf(text.slice(m.index, end + 1)), kind = m[1];
      for (const v of kind === "Point" ? a.slice(0, 2) : a.slice(0, 1)) {
        if (kind === "Point" && !defaults.has(v) && a.slice(0, 2).some((o) => defaults.has(o))) continue; // runs along one line
        if (!defaults.has(v)) found.push(`${name} drives ${v}, which is not a declared $variable`);
        else if (!new RegExp(`\\${v}\\b`).test(shapes)) found.push(`${name} drives ${v}, which no shape reads`);
      }
      if (kind === "Points") continue;
      const n = (i: number, d = 0) => value(a[i], d);
      const [x, y] = kind === "Point" ? [n(0), n(1)]
        : kind === "Radius" ? polar(n(1), n(2), n(0), n(6, 135))
        : kind === "Angle" ? polar(n(1), n(2), n(3), n(0))
        : kind === "Length" ? polar(n(1), n(2), n(0), n(3))
        : kind === "Width" ? polar(n(1), n(2), n(0) / 2, n(3))
        : polar(n(1), n(2), n(3), ((n(0) - n(4)) / Math.max(1, n(5) - n(4))) * 300);
      if (Number.isNaN(x + y)) continue; // an expression this script can't work out
      if (x < board.x || x > board.x + board.w || y < board.y || y > board.y + board.h) found.push(`${name} starts off the artboard (${Math.round(x)}, ${Math.round(y)})`);
      // A short length from the centre is right for a pivoting Bar's own length or tail; a rim's thickness never is.
      const v = `\\${a[0]}\\b`, ofBar = new RegExp(`Bar\\(500, 500,[^\\n]*${v}`).test(shapes), ofStroke = new RegExp(`Circle\\([^\\n]*,\\s*${v}\\s*\\)`).test(shapes);
      if (n(1) === 500 && n(2) === 500 && n(0) < 60 && ((kind === "Length" && !ofBar) || (kind === "Width" && ofStroke))) found.push(`${name} measures a small length from the centre, so its knob sits in the middle of the drawing`);
      const gate = text.match(/^Show\(([^,]+),/)?.[1] ?? gates.get(name) ?? "";
      for (const k of knobs) if ((!gate || !k.gate || k.gate === gate) && Math.hypot(k.x - x, k.y - y) < 26) found.push(`${name} and ${k.name} start on top of each other`);
      knobs.push({ name, gate, x, y });
    }
  }
  return found;
}
export const problems = (program: string, parse: (program: string) => unknown, board: Edges = HOME_EDGES) => {
  const { root, meta } = parse(program) as Parsed;
  const found: unknown[] = [...(meta.errors ?? []), ...(meta.unresolved ?? []).map((u) => `unresolved ${u}`), ...(meta.orphaned ?? []).filter((o) => o !== LEDGER).map((o) => `orphaned ${o}`)];
  found.push(...knobProblems(program, board));
  // An Option may only set $variables its Tool declares, or picking it changes nothing.
  const ui = root?.props?.ui as Node | undefined;
  if (!isUsable(ui)) found.push("nothing to use: no tool with shapes, no options, no canvas size and no drawing tool");
  if (ui?.typeName === "Compare") {
    const tool = ui.props?.tool as (Node & { statementId?: string }) | undefined;
    if (!tool?.statementId) found.push("Compare's Tool is inline: it must be its own statement so options can preview it");
    const defaults = Object.fromEntries([...program.matchAll(/^\s*\$(\w+)\s*=\s*(.+?)\s*$/gm)].map((m) => [m[1], m[2]]));
    // Values a $variable is compared against, e.g. $style == "dots": an option must use one of them.
    const compared = (k: string) => new Set([...program.matchAll(new RegExp(`\\$${k}\\s*==\\s*("[^"]*"|[\\w.-]+)`, "g"))].map((m) => m[1].replace(/^"|"$/g, "")));
    const seen = new Map<string, string>();
    for (const o of (ui.props?.options as Node[] | undefined) ?? []) {
      const label = String(o.props?.label);
      const values = (o.props?.values as Record<string, unknown>) ?? {};
      for (const [raw, v] of Object.entries(values)) {
        const k = raw.replace(/^\$/, "");
        if (!(k in defaults)) { found.push(`option "${label}" sets undeclared ${raw}`); continue; }
        const allowed = compared(k);
        if (allowed.size && !allowed.has(String(v))) found.push(`option "${label}" sets ${k} to "${v}", which no Show tests for`);
      }
      const full = JSON.stringify(Object.entries({ ...defaults, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k.replace(/^\$/, ""), JSON.stringify(v)])) }).sort());
      if (seen.has(full)) found.push(`options "${seen.get(full)}" and "${label}" would preview the same`);
      else seen.set(full, label);
    }
  }
  return found;
};

/** A finished reply, governed: what code fixed (in words the person can read) and what it found but cannot fix exactly. */
export function govern(program: string, parse: (program: string) => unknown, board: Edges = HOME_EDGES, before?: { program: string; state: Record<string, unknown> }, request = "") {
  const decided: string[] = [];
  const dead = withoutDeadControls(program);
  if (dead.dropped.length) decided.push(`removed ${dead.dropped.length === 1 ? "a knob" : `${dead.dropped.length} knobs`} that moved nothing (${dead.dropped.join(", ")})`);
  const sound = withSoundAssumptions(dead.program, before, request);
  return { program: sound, decided, found: problems(sound, parse, board).map(String) };
}
