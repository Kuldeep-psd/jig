// Reading a reply from the model: which interface it holds, what it offers next, and what carries over from the tool it replaces.
import { createParser } from "@openuidev/react-lang";

import { bounds, type CanvasSize } from "./geometry";
import { library, PIECES_OFF } from "./library";
import { atValues, isUsable, withoutPieces } from "./program";

export type State = Record<string, unknown>;

type Parsed = {
  stateDeclarations?: State;
  root?: {
    props?: {
      ui?: { typeName?: string; props?: Record<string, unknown> };
      next?: unknown;
      step?: unknown;
      on?: unknown;
      unsure?: unknown;
    };
  };
};
const parser = createParser(library.toJSONSchema(), library.root);
export const parse = (program: string) => parser.parse(program);
const read = (program: string) => parse(program) as unknown as Parsed;

/** Gateway frames a reply with lines that start like this. A reply it corrects gets one more content section per try. */
const MARK = "]]>openui:";

/** The program in one section: from its root line on, without anything the model wrote around it. */
function programOf(section: string) {
  const body = section.split("]]>")[0]; // also cuts a marker that is still arriving
  // Notes before the program can hold an apostrophe, which the parser reads as a string that never ends.
  const at = body.search(/^[ \t]*root\s*=/m);
  const from = at < 0 ? body.search(/^[ \t]*\$?[A-Za-z_]\w*\s*=[^=]/m) : at;
  return from < 0
    ? ""
    : body
        .slice(from)
        .split(/^[ \t]*```/m)[0]
        .trim();
}

/**
 * The program inside a reply, whole or still arriving. The model's own answer counts whenever it can be used:
 * Gateway writes its corrections without knowing what was asked, so they can be for another shape altogether.
 */
export function programIn(text: string) {
  const [own = "", ...corrected] = text
    .split(/\]\]>openui:content[^\n]*(?:\n|$)/)
    .map(programOf)
    .filter(Boolean);
  if (!corrected.length || isUsable(uiOf(own))) return own;
  return corrected.findLast((p) => isUsable(uiOf(p))) ?? corrected[corrected.length - 1];
}

/** How far a reply has got: `answered` once the model's own answer is whole, `ended` once nothing more is coming. */
export function progressOf(text: string) {
  const framed = text.startsWith(MARK);
  return {
    answered: framed && text.indexOf(MARK, MARK.length) > 0,
    ended: !framed || text.includes(`${MARK}end`),
  };
}

/** The interface the reply picked: a Tool, a Compare, a Canvas or a Draw. */
export const uiOf = (program: string) => read(program).root?.props?.ui;
export const isTool = (program: string) => uiOf(program)?.typeName === "Tool";
export const titleIn = (program: string, fallback: string) =>
  String(uiOf(program)?.props?.title ?? fallback);

/** Which step a reply is about, and whether it was a close call. `under` is the number of the step a new one goes under, when it doesn't go on top. */
type Aim = { step?: "next" | "change"; on?: number; under?: number; unsure: boolean };

/** Its first line says so while the rest is still arriving. */
export function aimOf(program: string): Aim {
  const first = program.match(
    /^\s*root\s*=\s*Reply\([^\n]*?,\s*"(next|change|under)"([^\n]*)\)[ \t]*$/m,
  );
  if (first) {
    const [, step, rest] = first;
    return aim(step, Number(rest.match(/^\s*,\s*(\d+)/)?.[1]), /,\s*true\s*$/.test(rest));
  }
  const { step, on, unsure } = read(program).root?.props ?? {};
  return aim(step, Number(on), unsure === true);
}
function aim(step: unknown, n: number, unsure: boolean): Aim {
  const on = n || undefined;
  if (step === "under") return { step: "next", under: on ?? 1, unsure }; // under everything, if it didn't say what
  return { step: step === "next" || step === "change" ? step : undefined, on, unsure };
}

/** Up to three steps the reply suggests making next. */
export function ideasOf(program: string) {
  const next = read(program).root?.props?.next;
  return Array.isArray(next)
    ? next.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 3)
    : [];
}

/** The values a person set, kept when a tool is revised, except where the model changed them on purpose. It was shown each one as the value the tool starts at. */
export function carryOver(oldProgram: string, newProgram: string, state: State) {
  const before = read(atValues(oldProgram, state)).stateDeclarations ?? {};
  const after = read(newProgram).stateDeclarations ?? {};
  return Object.fromEntries(
    Object.entries(state).filter(
      ([k]) => k in after && JSON.stringify(before[k]) === JSON.stringify(after[k]),
    ),
  );
}

/** A tool as the model is shown it. Pieces the person removed are listed apart, so it doesn't bring them back. */
export function asSent(program: string, { [PIECES_OFF]: off, ...state }: State) {
  const removed = (off as { value?: unknown } | undefined)?.value ?? off; // the renderer stores it as { value }
  return { ...withoutPieces(atValues(program, state), removed), state };
}

/** The canvas as the model is shown it. */
export function edgesOf(canvas: CanvasSize) {
  const { x, y, w, h } = bounds(canvas);
  return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h };
}
