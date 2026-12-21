// Steps that are kept together. A group is not a thing of its own: each step says which one it is in,
// and the steps of one group always stand next to each other in the drawing.
import type { Step } from "./actions";
import { isBackground } from "./program";

export type Group = { id: string; name: string };

const same = (a: Step | undefined, b: Step | undefined) =>
  !!a?.group && a.group.id === b?.group?.id;

/** The nearest place at or above `at` that doesn't split a group. */
export function clearOf(steps: Step[], at: number) {
  while (same(steps[at - 1], steps[at])) at++;
  return at;
}

/** After steps were moved: one that landed inside a group joins it, and one that left its group is out of it. */
export function regrouped(steps: Step[], moved: string[]): Step[] {
  const isMoved = (s: Step) => moved.includes(s.id);
  const joined = steps.map((s, i) => {
    if (!isMoved(s) || isBackground(s.program)) return s;
    const under = steps.slice(0, i).findLast((x) => !isMoved(x)),
      over = steps.slice(i + 1).find((x) => !isMoved(x));
    return same(under, over) && !same(s, under) ? { ...s, group: under!.group } : s;
  });
  const runs: Step[][] = [];
  joined.forEach((s, i) => (same(joined[i - 1], s) ? runs.at(-1)!.push(s) : runs.push([s])));
  const rank = (run: Step[]) => run.filter((s) => !isMoved(s)).length * 1000 + run.length;
  // A group in two places is the run most of it stayed in.
  const lost = runs.filter((run) => {
    const all = runs.filter((r) => same(r[0], run[0])),
      best = Math.max(...all.map(rank));
    return all.length > 1 && run !== all.find((r) => rank(r) === best);
  });
  return joined.map((s) => (lost.some((run) => run.includes(s)) ? { ...s, group: undefined } : s));
}

/** Where steps land when `to` others are to be under them: never inside a group, and a background stays under everything else. */
export function landing(steps: Step[], ids: string[], to: number) {
  const rest = steps.filter((s) => !ids.includes(s.id)),
    back = rest.findLastIndex((s) => isBackground(s.program)) + 1;
  return steps.some((s) => ids.includes(s.id) && isBackground(s.program))
    ? Math.min(back, to)
    : clearOf(rest, Math.max(back, to));
}

/** Where a new step goes: on top, or right under the first of `above` that is still there. Never inside a group, and a background goes under everything. */
export function spotFor(steps: Step[], program: string, above: string[] = []) {
  if (isBackground(program)) return 0;
  let at = above.map((id) => steps.findIndex((s) => s.id === id)).find((i) => i >= 0);
  if (at === undefined) return steps.length;
  while (same(steps[at - 1], steps[at])) at--;
  return Math.max(at, steps.findLastIndex((s) => isBackground(s.program)) + 1);
}

/** Moves steps so that `to` others are under them. `into` is the group they land in, null for none; left out, they stay as they are. */
export function placed(steps: Step[], ids: string[], to: number, into?: string | null): Step[] {
  const rest = steps.filter((s) => !ids.includes(s.id)),
    group = steps.find((s) => into && s.group?.id === into)?.group,
    at = group ? to : landing(steps, ids, to);
  const moved = steps
    .filter((s) => ids.includes(s.id))
    .map((s) =>
      into === undefined || s.group?.id === (group?.id ?? undefined)
        ? s
        : { ...s, group: isBackground(s.program) ? undefined : group },
    );
  return regrouped([...rest.slice(0, at), ...moved, ...rest.slice(at)], []);
}

/** One place forward or back. In a group it stays there, and outside one it passes a whole group at once. Null when it can go no further. */
export function nudged(steps: Step[], i: number, by: number): Step[] | null {
  const step = steps[i],
    next = steps[i + by];
  if (!next || (step.group && !same(step, next))) return null;
  if (isBackground(step.program) !== isBackground(next.program)) return null; // it stays at the back
  let to = i + by;
  if (!step.group) while (same(next, steps[to + by])) to += by;
  const all = steps.filter((s) => s !== step);
  all.splice(to, 0, step);
  return all;
}

/** Brings steps together as one group, where the topmost of them is. A background stays at the back. */
export function grouped(steps: Step[], ids: string[], group: Group): Step[] {
  const now = steps.filter((s) => ids.includes(s.id) && !isBackground(s.program));
  if (now.length < 2) return steps;
  const rest = steps.filter((s) => !now.includes(s)),
    at = clearOf(
      rest,
      steps.slice(0, steps.indexOf(now.at(-1)!)).filter((s) => !now.includes(s)).length,
    );
  return [...rest.slice(0, at), ...now.map((s) => ({ ...s, group })), ...rest.slice(at)];
}

/** Takes steps out of their groups. One from the middle of a group goes just above it, so the rest stay together. */
export function ungrouped(steps: Step[], ids: string[]): Step[] {
  const stays = (s: Step, of: Step) => same(s, of) && !ids.includes(s.id),
    leaves = (s: Step) => !!s.group && ids.includes(s.id),
    within = (s: Step, i: number) =>
      leaves(s) &&
      steps.slice(0, i).some((x) => stays(x, s)) &&
      steps.slice(i + 1).some((x) => stays(x, s));
  const out = (s: Step) => ({ ...s, group: undefined });
  return steps.flatMap((s, i) => {
    if (leaves(s)) return within(s, i) ? [] : [out(s)];
    if (!s.group || steps.slice(i + 1).some((x) => stays(x, s))) return [s];
    return [s, ...steps.filter((x, n) => same(x, s) && within(x, n)).map(out)];
  });
}

/** Copies of steps that were together are a group of their own. A copy of one alone is in none. */
export function ownGroups(copies: Step[], newId: () => string): Step[] {
  const fresh = new Map<string, Group>();
  return copies.map((c) => {
    if (!c.group) return c;
    if (copies.filter((o) => same(o, c)).length < 2) return { ...c, group: undefined };
    if (!fresh.has(c.group.id)) fresh.set(c.group.id, { id: newId(), name: c.group.name });
    return { ...c, group: fresh.get(c.group.id) };
  });
}

/** "Group 1", or the next number that isn't taken. */
export function newGroupName(steps: Step[]) {
  let n = 1;
  while (steps.some((s) => s.group?.name === `Group ${n}`)) n++;
  return `Group ${n}`;
}
