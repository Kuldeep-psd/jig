// What a request can do to steps that are already in the drawing. The model names the steps and the actions,
// and this code carries them out, so a step it doesn't name can't change.
import type { ElementNode } from "@openuidev/lang-core";

import { placeWithin, repivot, type Box, type Place } from "./geometry";
import {
  clearOf,
  grouped,
  newGroupName,
  ownGroups,
  regrouped,
  ungrouped,
  type Group,
} from "./groups";
import { assumptions, isBackground, statements } from "./program";

export type Step = {
  id: string;
  title: string;
  program: string;
  state: Record<string, unknown>;
  place?: Place;
  /** Kept in the drawing, but not drawn. */
  hidden?: boolean;
  group?: Group;
};

/** The steps after an Edit, in the order they are drawn. */
export type Edited = {
  steps: Step[];
  /** What was done, as sentences for the person. */
  did: string[];
  /** Where each step went: its id changes when its values do, which redraws it. */
  now: Map<string, string>;
};

const listed = (names: string[]) => {
  const all = [...new Set(names)];
  return all.length < 3
    ? all.join(" and ")
    : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
};
const number = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? v : or);
/** The renderer keeps some values as { value }. */
const plain = (v: unknown) => (v && typeof v === "object" && "value" in v ? v.value : v);
const literal = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? "");
  } catch {
    return undefined;
  }
};
const kind = (v: unknown) => (Array.isArray(v) ? "list" : typeof v);

/** Each $variable the program declares, at the value the person sees. */
function valuesOf({ program, state }: Step) {
  return new Map(
    statements(program)
      .filter((l) => l.name.startsWith("$"))
      .map((l) => [l.name, l.name in state ? plain(state[l.name]) : literal(l.text)]),
  );
}

/** Gives a step new values. Names it doesn't have, and values of the wrong kind, are ignored. */
function withValues(step: Step, values: unknown): Step {
  const has = valuesOf(step),
    form = assumptions(step.program).find((a) => a.form);
  const fits = Object.entries(values && typeof values === "object" ? values : {})
    .map(([k, v]): [string, unknown] => [k.startsWith("$") ? k : `$${k}`, v])
    .filter(([k, v]) => {
      const old = has.get(k);
      return (
        has.has(k) &&
        v != null &&
        (old === undefined || kind(old) === kind(v)) &&
        (k !== form?.name || form.ways.some((w) => w.value === v)) && // it can only draw the forms it has
        JSON.stringify(old) !== JSON.stringify(v)
      );
    });
  return fits.length ? { ...step, state: { ...step.state, ...Object.fromEntries(fits) } } : step;
}

/** Swaps one colour for another, both in the values and where the program writes the colour itself. */
function recoloured(step: Step, from: string, to: string): Step {
  const same = (v: unknown) => typeof v === "string" && v.toLowerCase() === from.toLowerCase();
  const values = [...valuesOf(step)].filter(([, v]) => same(v)).map(([k]) => [k, to]);
  // Swatches and options offer colours rather than using them, and a default belongs to its value above.
  const program = step.program
    .split("\n")
    .map((line) =>
      /^\s*\$|\bTool\(|Assumed\(|Swatches\(|SegmentedControl\(/.test(line)
        ? line
        : line.replace(/"([^"\\]*)"/g, (all, text) => (same(text) ? JSON.stringify(to) : all)),
    )
    .join("\n");
  return values.length || program !== step.program
    ? { ...step, program, state: { ...step.state, ...Object.fromEntries(values) } }
    : step;
}

const around = (boxes: (Box | null | undefined)[]): [number, number] => {
  const all = boxes.filter((b): b is Box => !!b);
  if (!all.length) return [500, 500];
  const x = Math.min(...all.map((b) => b.x)),
    y = Math.min(...all.map((b) => b.y));
  return [
    (x + Math.max(...all.map((b) => b.x + b.w))) / 2,
    (y + Math.max(...all.map((b) => b.y + b.h))) / 2,
  ];
};

/**
 * Carries out an Edit. `idOf` turns a step's number, as the model was given it, into its id;
 * `boxOf` is where that step was measured on the canvas.
 */
export function applyEdit(
  before: Step[],
  actions: ElementNode[],
  idOf: (step: number) => string | undefined,
  boxOf: (id: string) => Box | null | undefined,
  newId: () => string,
): Edited {
  let steps = before;
  const now = new Map(before.map((s) => [s.id, s.id]));
  const done: { verb: string; titles: string[] }[] = [];
  const did = (verb: string, what: Step[]) => {
    if (!what.length) return;
    const same = done.find((d) => d.verb === verb);
    if (same) same.titles.push(...what.map((s) => s.title));
    else done.push({ verb, titles: what.map((s) => s.title) });
  };
  const oldId = (id: string) => [...now].find(([, v]) => v === id)?.[0] ?? id;
  /** The steps an action names, in drawing order. No list at all means every step. */
  const named = (list: unknown) => {
    if (list == null) return steps;
    const ids = (Array.isArray(list) ? list : [list]).map(
      (n) => now.get(idOf(Number(n)) ?? "") ?? "",
    );
    return steps.filter((s) => ids.includes(s.id));
  };
  /** Changes steps one by one. A changed program or value needs a fresh id, so the step is drawn again. */
  const change = (which: Step[], how: (s: Step) => Step, redraw: boolean) => {
    const changed: Step[] = [];
    steps = steps.map((s) => {
      if (!which.includes(s)) return s;
      const next = how(s);
      if (next === s) return s;
      changed.push(next);
      if (!redraw) return next;
      const id = newId();
      now.set(oldId(s.id), id);
      return { ...next, id };
    });
    return changed;
  };

  for (const { typeName, props } of actions) {
    const which = named(props.steps),
      loose = which.filter((s) => !isBackground(s.program)); // a background always fills the canvas
    const group = (): Place => {
      const [cx, cy] = around(loose.map((s) => boxOf(oldId(s.id))));
      return {
        x: number(props.dx, 0),
        y: number(props.dy, 0),
        scale: Math.min(10, Math.max(0.05, number(props.scale, 1))),
        rotate: number(props.rotate, 0),
        cx,
        cy,
      };
    };
    if (typeName === "Values") {
      did(
        "Changed",
        change(which, (s) => withValues(s, props.values), true),
      );
    } else if (typeName === "Recolour") {
      const { from, to } = props;
      if (typeof from === "string" && typeof to === "string" && from !== to)
        did(
          "Recoloured",
          change(which, (s) => recoloured(s, from, to), true),
        );
    } else if (typeName === "Move") {
      const by = group();
      if (by.x || by.y || by.scale !== 1 || by.rotate % 360)
        did(
          by.x || by.y ? "Moved" : by.scale !== 1 ? "Resized" : "Turned",
          change(loose, (s) => ({ ...s, place: placeWithin(by, s.place) }), false),
        );
    } else if (typeName === "Copy") {
      const by = group(),
        copies = ownGroups(
          loose.map((s) => ({
            ...s,
            id: newId(),
            place: placeWithin(by, s.place ?? repivot(undefined, 500, 500)),
          })),
          newId,
        );
      const after = steps.findLastIndex((s) => loose.includes(s)) + 1;
      steps = regrouped(
        [...steps.slice(0, after), ...copies, ...steps.slice(after)],
        copies.map((s) => s.id),
      );
      did("Copied", copies);
    } else if (typeName === "Order") {
      const rest = steps.filter((s) => !loose.includes(s)),
        [other] = props.other == null ? [] : named(props.other),
        ref = rest.findIndex((s) => s === other);
      const under = rest.findLastIndex((s) => isBackground(s.program)) + 1;
      const to = {
        front: rest.length,
        back: under,
        above: ref + 1,
        below: Math.max(under, ref),
      }[String(props.to)];
      // A whole group stays a group: it goes past another one, not into it.
      const whole =
        !!loose[0]?.group &&
        loose.every((s) => s.group?.id === loose[0].group?.id) &&
        !rest.some((s) => s.group?.id === loose[0].group?.id);
      const at = to !== undefined && whole ? clearOf(rest, to) : to;
      if (at === undefined || (ref < 0 && /above|below/.test(String(props.to)))) continue;
      const next = [...rest.slice(0, at), ...loose, ...rest.slice(at)];
      if (next.some((s, i) => s !== steps[i])) did("Reordered", loose);
      steps = regrouped(
        next,
        loose.map((s) => s.id),
      );
    } else if (typeName === "Hide") {
      const hidden = props.hidden !== false;
      did(
        hidden ? "Hid" : "Showed",
        change(which, (s) => (!!s.hidden === hidden ? s : { ...s, hidden }), false),
      );
    } else if (typeName === "GroupSteps") {
      const name = typeof props.name === "string" ? props.name.trim() : null;
      if (name === null) {
        const out = which.filter((s) => s.group);
        steps = ungrouped(
          steps,
          out.map((s) => s.id),
        );
        did("Ungrouped", out);
      } else {
        const next = grouped(
          steps,
          which.map((s) => s.id),
          { id: newId(), name: name || newGroupName(steps) },
        );
        if (next !== steps) did("Grouped", loose);
        steps = regrouped(next, []);
      }
    } else if (typeName === "Delete" && props.steps != null) {
      steps = steps.filter((s) => !which.includes(s));
      did("Deleted", which);
    }
  }
  return { steps, did: done.map(({ verb, titles }) => `${verb} ${listed(titles)}.`), now };
}
