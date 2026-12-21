// Reading a reply from the model: which interface it holds, what it offers next, and what carries over from the tool it replaces.
import { createParser, parseMessage } from "@openuidev/react-lang";

import { bounds, type Board } from "./geometry";
import { library, PARTS_OFF } from "./library";
import { withoutParts } from "./program";

export type State = Record<string, unknown>;

type Parsed = {
  stateDeclarations?: State;
  root?: {
    props?: {
      ui?: { typeName?: string; props?: Record<string, unknown> };
      next?: unknown;
      step?: unknown;
    };
  };
};
const parser = createParser(library.toJSONSchema(), library.root);
export const parse = (program: string) => parser.parse(program);
const read = (program: string) => parse(program) as unknown as Parsed;

/**
 * The program inside a reply. Gateway marks up its messages and appends corrected versions as later content
 * sections, of which parseMessage keeps the last. A code fence is dropped if the model wrote one.
 */
export function programIn(text: string, streaming = false) {
  const body = parseMessage(text, { streaming }).content;
  return (body.match(/```[\w-]*\n([\s\S]*?)(?:```|$)/)?.[1] ?? body).trim();
}

/** The interface the reply picked: a Tool, a Compare, a Canvas or a Draw. */
export const uiOf = (program: string) => read(program).root?.props?.ui;
export const isTool = (program: string) => uiOf(program)?.typeName === "Tool";
export const titleIn = (program: string, fallback: string) =>
  String(uiOf(program)?.props?.title ?? fallback);

/** Whether the reply makes another part. Its first line says so while the rest is still arriving. */
export const isNextPart = (program: string) =>
  /^\s*root\s*=\s*Reply\([^\n]*,\s*"next"\s*\)/m.test(program) ||
  read(program).root?.props?.step === "next";

/** Up to three parts the reply suggests making next. */
export function ideasOf(program: string) {
  const next = read(program).root?.props?.next;
  return Array.isArray(next)
    ? next.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 3)
    : [];
}

/** The values a person set, kept when a tool is revised, except where the model changed the default on purpose. */
export function carryOver(oldProgram: string, newProgram: string, state: State) {
  const before = read(oldProgram).stateDeclarations ?? {};
  const after = read(newProgram).stateDeclarations ?? {};
  return Object.fromEntries(
    Object.entries(state).filter(
      ([k]) => k in after && JSON.stringify(before[k]) === JSON.stringify(after[k]),
    ),
  );
}

/** A tool as the model is shown it. Parts the person removed are listed apart, so it doesn't bring them back. */
export function asSent(program: string, { [PARTS_OFF]: off, ...state }: State) {
  const removed = (off as { value?: unknown } | undefined)?.value ?? off; // the renderer stores it as { value }
  return { ...withoutParts(program, removed), state };
}

/** The artboard as the model is shown it. */
export function edgesOf(board: Board) {
  const { x, y, w, h } = bounds(board);
  return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h };
}
