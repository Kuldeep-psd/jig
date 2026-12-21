// Reading and extending tool programs as text: what a person draws by hand becomes the same kind of
// program the model writes, so it gets knobs and values and can be refined by asking.
import { split as splitStatements, tokenize } from "@openuidev/lang-core";

import { toPts, type FoldLine, type PathKind, type Pt } from "./geometry";

type Statement = { name: string; text: string };
const write = (all: Statement[]) => all.map((s) => `${s.name} = ${s.text}`).join("\n");
const STRINGS = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

/** Calls `see` for each character, saying whether it is inside a string; `see` returns true to stop. */
function scan(text: string, see: (c: string, i: number, quoted: boolean) => boolean | void) {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i],
      escaped = quote && c === "\\";
    if (see(c, i, !!quote)) return;
    if (escaped) {
      if (++i < text.length) see(text[i], i, true);
    } else if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
  }
}
/** Comments out, as the parser does it: // or # up to the end of the line, outside strings. */
function uncommented(program: string) {
  let out = "",
    skip = false,
    end = -1;
  const stop = (text: string) => {
    end = -1;
    scan(text, (c, i, quoted) =>
      !quoted && (c === "#" || (c === "/" && text[i + 1] === "/")) ? ((end = i), true) : false,
    );
  };
  for (let rest = program; rest; rest = skip ? rest.slice(end).replace(/^[^\n]*/, "") : "") {
    stop(rest);
    skip = end >= 0;
    out += skip ? rest.slice(0, end) : rest;
  }
  return out;
}
/** name = expression, split by OpenUI's own reader so both always agree on where a statement ends. */
export function statements(program: string): Statement[] {
  const src = uncommented(program),
    by = new Map<string, Statement>();
  for (const s of splitStatements(tokenize(src))) {
    const text = src
      .slice(s.start, s.end)
      .replace(/^[^=]*=/, "")
      .replace(/\s*\n\s*/g, " ")
      .trim();
    by.set(s.id, { name: s.id, text }); // a name written twice: the last one counts
  }
  return [...by.values()];
}
/** Splits on top-level commas: "1, [2, 3]" -> ["1", "[2, 3]"]. */
function commas(list: string) {
  const out: string[] = [];
  let depth = 0,
    from = 0;
  scan(list, (c, i, quoted) => {
    if (quoted) return;
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && !depth) {
      out.push(list.slice(from, i));
      from = i + 1;
    }
  });
  return [...out, list.slice(from)].map((a) => a.trim());
}
/** Top-level arguments of the call starting at `from`: "Circle(1, [2, 3])" -> ["1", "[2, 3]"]. */
export function argsOf(text: string, from = 0) {
  return commas(text.slice(text.indexOf("(", from) + 1, callEnd(text, from)));
}
/** Where the bracket that closes the call at `from` stands. */
export function callEnd(text: string, from = 0) {
  let depth = 0,
    end = text.length;
  scan(text.slice(from), (c, i, quoted) => {
    if (quoted) return;
    if (c === "(") depth++;
    else if (c === ")" && !--depth) {
      end = from + i;
      return true;
    }
  });
  return end;
}
/** The items of a list, written in place or under a name of its own. Null when it is neither. */
function itemsOf(list: string | undefined, by: Map<string, string>, hops = 4): string[] | null {
  if (!list || list === "null") return [];
  if (list.startsWith("[") && list.endsWith("]")) return commas(list.slice(1, -1)).filter(Boolean);
  return hops && by.has(list) ? itemsOf(by.get(list), by, hops - 1) : null;
}
/** The Tool statement's lists, as written: names or inline calls. Null when there is no Tool whose lists can be read. */
function toolLists(program: string) {
  const all = statements(program),
    tool = all.find((s) => /^Tool\(/.test(s.text));
  if (!tool) return null;
  const by = new Map(all.map((s) => [s.name, s.text])),
    args = argsOf(tool.text);
  const [shapes, handles, panel] = [2, 3, 4].map((i) => itemsOf(args[i], by));
  return shapes && handles && panel
    ? { all, by, tool, args, shapes, handles, panel, assumed: itemsOf(args[6], by) ?? [] }
    : null;
}
type Lists = Pick<NonNullable<ReturnType<typeof toolLists>>, "shapes" | "handles" | "panel">;
/** The program with other lists in its Tool. */
function withLists(
  { all, tool, args }: NonNullable<ReturnType<typeof toolLists>>,
  next: Lists,
  more: Statement[] = [],
) {
  const text = `Tool(${[args[0], args[1], ...[next.shapes, next.handles, next.panel].map((l) => `[${l.join(", ")}]`), ...args.slice(5, 7)].join(", ")})`;
  return write([...all.map((s) => (s === tool ? { ...s, text } : s)), ...more]);
}

/** Gives the interface and each shape written in place a statement of its own, so pieces have names that outlive a change. */
export function named(program: string) {
  const all = statements(program),
    root = all.find((s) => s.name === "root");
  const taken = new Set(all.map((s) => s.name));
  const fresh = (base: string) => {
    let n = 1;
    while (taken.has(`${base}${n}`)) n++;
    taken.add(`${base}${n}`);
    return `${base}${n}`;
  };
  let out = program;
  if (root && /^Reply\(\s*(?:Tool|Compare|Canvas|Draw)\(/.test(root.text)) {
    const ask = fresh("asked");
    const [ui, ...rest] = argsOf(root.text); // what follows the ui (the ideas) stays where it was
    out = write([
      ...all.map((s) =>
        s === root ? { name: "root", text: `Reply(${[ask, ...rest].join(", ")})` } : s,
      ),
      { name: ask, text: ui },
    ]);
  }
  const lists = toolLists(out),
    more: Statement[] = [];
  if (!lists || lists.shapes.every((s) => /^\w+$/.test(s))) return out;
  const shapes = lists.shapes.map((text) => {
    const call = text.match(/^([A-Z]\w*)\(/);
    if (!call) return text;
    const name = fresh(call[1].toLowerCase());
    more.push({ name, text });
    return name;
  });
  return withLists(lists, { ...lists, shapes }, more);
}

/** The named pieces of a tool, as the person sees them in its Pieces list. */
export const piecesOf = (program: string) =>
  toolLists(program)?.shapes.filter((sh) => /^\w+$/.test(sh)) ?? [];
/** Who drew what: the pieces drawn by hand, written by code alone. A reply can't add to it; see keepDrawn. */
export const LEDGER = "drawnByHand";
const BOUND: Record<string, number> = { PointHandle: 2, FollowTime: 3 };
/** Everything a statement draws, with what it names written out after it. */
function reachOf(by: Map<string, string>, from: string) {
  const seen = new Set<string>();
  const walk = (text: string): string =>
    text +
    (text.replace(STRINGS, "").match(/\$?\w+/g) ?? [])
      .map((w) => {
        if (seen.has(w) || !by.has(w)) return "";
        seen.add(w);
        return `\n${walk(by.get(w)!)}`;
      })
      .join("");
  return walk(from);
}
/** For each handle and panel control: the pieces it changes, by name, as the pieces list has them. `bound` is false for one with nothing to write to. */
function reaches({ by, shapes, handles, panel }: NonNullable<ReturnType<typeof toolLists>>) {
  const reach = (item: string) => {
    const seen = new Set<string>(),
      texts: string[] = [];
    const walk = (text: string) => {
      texts.push(text);
      for (const w of text.replace(STRINGS, "").match(/\$?\w+/g) ?? [])
        if (!seen.has(w)) {
          seen.add(w);
          if (by.has(w)) walk(by.get(w)!);
        }
    };
    walk(item);
    return { seen, texts };
  };
  const reads = shapes.map((sh) => reach(sh).seen);
  const gates = shapes.map((sh) => {
    const text = by.get(sh) ?? sh;
    return /^Show\(/.test(text) ? reach(argsOf(text)[0] ?? "").seen : null;
  });
  const of = (item: string) => {
    const slots = reach(item).texts.flatMap((text) =>
      [
        ...text.matchAll(/\b(\w+Handle|Slider|SegmentedControl|Swatches|TextField|FollowTime)\(/g),
      ].flatMap((m) => argsOf(text, m.index).slice(0, BOUND[m[1]] ?? 1)),
    );
    return {
      none: !slots.length,
      writes: slots.filter((v) => /^\$\w+$/.test(v)),
      changes: reads.flatMap((read, i) =>
        slots.some((v) => v.startsWith("$") && read.has(v)) ? [i] : [],
      ),
      shows: gates.some((g) => g && slots.some((v) => v.startsWith("$") && g.has(v))),
    };
  };
  return { handles: handles.map(of), panel: panel.map(of) };
}
/** Which handles and panel controls still change something once the pieces in `off` (by position) are removed. */
export function liveControls(program: string, off: number[], always = false) {
  const lists = off.length || always ? toolLists(program) : null;
  if (!lists) return null;
  const all = reaches(lists);
  // A knob tied to plain numbers has nothing to write to, so it is as dead as one no shape reads.
  const live = (c: { none: boolean; changes: number[] }) =>
    c.none || c.changes.some((i) => !off.includes(i));
  return { handles: all.handles.map(live), panel: all.panel.map(live) };
}
/** Which pieces (by position) each handle and panel control changes: what shows for the whole drawing, and what for one piece. `shows` marks the panel controls that bring pieces in and out. */
export function controlPieces(program: string) {
  const lists = toolLists(program);
  if (!lists) return null;
  const all = reaches(lists);
  return {
    handles: all.handles.map((c) => c.changes),
    panel: all.panel.map((c) => c.changes),
    shows: all.panel.map((c) => c.shows),
  };
}
type Assumption = {
  /** The call, as it stands in the list or its own statement. */
  text: string;
  /** The $variable that holds the choice. */
  name: string;
  /** What it can be. The one that matches the value now is lit, and none is while it has another value. */
  ways: { label: string; value: unknown }[];
  /** The tool draws each way as shapes of its own, so one of them always has to be chosen. */
  form: boolean;
  /** The pieces that read it. */
  pieces: number[];
};
const literal = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? "");
  } catch {
    return undefined;
  }
};
/** A value as it is now: what the person set, or else what the program starts at. */
const held = (state: Record<string, unknown> | undefined, name: string) => {
  const v = state?.[name];
  return v && typeof v === "object" && "value" in v ? v.value : v;
};
/** The program with each value the person set as the one it starts at. */
export const atValues = (program: string, state: Record<string, unknown>) =>
  statements(program).some((s) => s.name.startsWith("$") && held(state, s.name) !== undefined)
    ? write(
        statements(program).map((s) => {
          const v = s.name.startsWith("$") ? held(state, s.name) : undefined;
          return v === undefined ? s : { ...s, text: JSON.stringify(v) };
        }),
      )
    : program;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Whether each `$name == "way"` or `$name != "way"` in the text lets a way through. */
const lets = (text: string, name: string, way: unknown) =>
  [...text.matchAll(/(\$\w+)\s*([=!])=\s*("(?:[^"\\]|\\.)*")/g)].some(
    (m) => m[1] === name && (literal(m[3]) === way) === (m[2] === "="),
  );
const rowText = ({ name, form, ways }: Pick<Assumption, "name" | "form" | "ways">) =>
  `${form ? "Forms" : "Assumed"}(${name}, ${JSON.stringify(form ? ways.map((w) => w.value) : ways)})`;
/** The row as it comes back from a change, with each option where it was. A value can always be gone back to; a form only while it is drawn. */
function sameRow(was: Assumption, now: Assumption): Assumption {
  const has = (all: Assumption, w: { value: unknown }) =>
      all.ways.some((o) => same(o.value, w.value)),
    ways = [
      ...was.ways.filter((w) => !now.form || has(now, w)),
      ...now.ways.filter((w) => !has(was, w) && !was.ways.some((o) => o.label === w.label)),
    ].slice(0, 4);
  return same(ways, now.ways) ? now : { ...now, ways, text: rowText({ ...now, ways }) };
}
/** What the model chose for the person, with the other ways to have it. Only what works stands: 2 to 4 values for one $variable the shapes read, and for a form, each of them drawn. */
export function assumptions(program: string): Assumption[] {
  const lists = toolLists(program);
  if (!lists?.assumed.length) return [];
  const drawn = lists.shapes.map((sh) => reachOf(lists.by, sh)),
    found: Assumption[] = [];
  for (const item of lists.assumed) {
    const text = lists.by.get(item) ?? item,
      form = text.startsWith("Forms(");
    if (!form && !text.startsWith("Assumed(")) continue;
    const [name = "", list = ""] = argsOf(text),
      now = literal(lists.by.get(name)),
      // {value: 12, label: "12 teeth"} is JSON once its keys are quoted
      given = literal(
        (lists.by.get(list) ?? list).replace(
          /("(?:[^"\\]|\\.)*")|(\w+)(?=\s*:)/g,
          (_, string, key) => string ?? `"${key}"`,
        ),
      );
    if (!name.startsWith("$") || !Array.isArray(given) || found.some((f) => f.name === name))
      continue;
    const ways = given
      .map((w) => (form ? { label: w, value: w } : { label: w?.label, value: w?.value }))
      .filter(({ label, value }, i, all) => {
        const said = typeof label === "string" && label.match(/\d+(?:\.\d+)?/g);
        return (
          typeof label === "string" &&
          !!label.trim() &&
          label.length <= 40 &&
          typeof value === typeof now &&
          typeof value !== "object" &&
          !all.slice(0, i).some((o) => same(o.value, value) || o.label === label) &&
          (form
            ? drawn.some((d) => lets(d, name, value))
            : typeof value !== "number" || !said || said.some((n) => Number(n) === value)) // "12 teeth" that sets 16
        );
      });
    const reads = new RegExp(`\\${name}\\b`),
      pieces = drawn.flatMap((d, i) => (reads.test(d.replace(STRINGS, "")) ? [i] : []));
    if (
      ways.length > 1 &&
      ways.length <= 4 &&
      pieces.length &&
      (!form || ways.some((w) => w.value === now))
    )
      found.push({
        text: ways.length === given.length ? text : rowText({ name, form, ways }),
        name,
        ways,
        form,
        pieces,
      });
  }
  return found.slice(0, 3);
}
/** The pieces that show, at the values the tool has now. */
export function piecesNow(program: string, state: Record<string, unknown>) {
  const by = new Map(statements(program).map((s) => [s.name, s.text]));
  return piecesOf(program).filter((sh) => {
    const gate = by.get(sh)?.match(/^Show\(\s*(\$\w+)\s*[=!]=\s*"(?:[^"\\]|\\.)*"\s*,/);
    return !gate || lets(gate[0], gate[1], held(state, gate[1]) ?? literal(by.get(gate[1])));
  });
}
/** A tool with every form it drew in its shapes: the model sometimes writes one and leaves it off the list. */
export function withEveryForm(program: string) {
  const lists = toolLists(program),
    switches = lists?.assumed.map((i) => lists.by.get(i) ?? i).find((t) => t.startsWith("Forms("));
  if (!lists || !switches) return program;
  const gate = `Show(${argsOf(switches)[0]} `,
    used = usedFrom(lists.all);
  const left = lists.all.filter(
    (s) =>
      !used.has(s.name) &&
      s.text.startsWith(gate) &&
      !/\b(?:\w+Handle|Slider|SegmentedControl|Swatches|TextField|FollowTime)\(/.test(
        reachOf(lists.by, s.text),
      ),
  );
  const last = lists.shapes.findLastIndex((sh) => (lists.by.get(sh) ?? sh).startsWith(gate));
  return left.length
    ? withLists(lists, {
        ...lists,
        shapes: lists.shapes.toSpliced(last + 1, 0, ...left.map((s) => s.name)),
      })
    : program;
}
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.map((w) =>
      w
        .replace(/s$/, "")
        .replace(/^teeth$/, "tooth")
        .replace(/^gray$/, "grey")
        .replace(/^center$/, "centre")
        .replace(/^color$/, "colour"),
    ) ?? [];
/** The program with only the assumptions that stand. What the request said was asked for, not assumed. Once a tool has one, it stays through every change, so the person can always go back. */
export function withSoundAssumptions(program: string, before?: { program: string }, request = "") {
  const lists = toolLists(program);
  if (!lists) return program;
  const found = assumptions(program),
    had = before ? assumptions(before.program) : [];
  if (!lists.args[6] && !had.length) return program;
  const old = new Set(before && statements(before.program).map((s) => s.name)),
    asked = new Set(wordsOf(request)),
    named = (w: { label: string }) => wordsOf(w.label).every((x) => asked.has(x));
  const withThese = (texts: string[]) => {
    // Only its own lines go: what it wrongly lists may be a value or a shape the tool needs.
    const own = (s: Statement) =>
      (s.name === lists.args[6] &&
        s.text.startsWith("[") &&
        !lists.args.slice(0, 6).includes(s.name) &&
        !lists.all.some(
          (o) =>
            o !== s &&
            o !== lists.tool &&
            o.text
              .replace(STRINGS, "")
              .match(/\$?\w+/g)
              ?.includes(s.name),
        )) ||
      (/^(?:Assumed|Forms)\(/.test(s.text) && lists.assumed.includes(s.name));
    const args = lists.args.slice(0, 6);
    while (texts.length && args.length < 6) args.push("null");
    return withLists(
      {
        ...lists,
        all: lists.all.filter((s) => !own(s)),
        args: texts.length ? [...args, `[${texts.join(", ")}]`] : args,
      },
      lists,
    );
  };
  const keep = [
    ...had.flatMap((h) => {
      const now = found.find((a) => a.name === h.name);
      return now ? sameRow(h, now) : assumptions(withThese([h.text]));
    }),
    ...found.filter((a) => {
      const start = a.ways.find((w) => same(w.value, literal(lists.by.get(a.name))));
      return (
        !had.some((h) => h.name === a.name) &&
        !old.has(a.name) &&
        !!start &&
        // "round or square" still asks for both
        !(named(start) && !a.ways.some((w) => w !== start && named(w)))
      );
    }),
  ]
    .slice(0, 3)
    .map((a) => a.text);
  return keep.length && same(keep, lists.assumed) ? program : withThese(keep);
}

/** What a control is called on the card: its last words that are not a colour. */
const labelOf = (text: string) =>
  [...text.matchAll(STRINGS)]
    .map((m) => m[0].slice(1, -1))
    .filter((w) => w && !/^#|^none$/.test(w))
    .at(-1);
const hintFor = (handles: string[]) =>
  handles.length
    ? `You can shape: ${handles.join(", ").replace(/, ([^,]*)$/, " and $1")}.`
    : "Set it below.";
/** The names of the statements that root leads to. */
function usedFrom(all: Statement[]) {
  const by = new Map(all.map((s) => [s.name, s.text])),
    used = new Set<string>();
  const walk = (name: string) => {
    if (used.has(name)) return;
    used.add(name);
    for (const w of (by.get(name) ?? "").replace(STRINGS, "").match(/\$?\w+/g) ?? [])
      if (by.has(w)) walk(w);
  };
  walk("root");
  return used;
}
/** The tool without knobs and controls that change nothing a shape draws. Exact, from the program itself. */
export function withoutDeadControls(program: string): { program: string; dropped: string[] } {
  const lists = toolLists(program),
    live = lists && liveControls(program, [], true);
  if (!lists || !live || (live.handles.every(Boolean) && live.panel.every(Boolean)))
    return { program, dropped: [] };
  const say = (item: string) => labelOf(lists.by.get(item) ?? item) ?? item;
  const dropped = [
    ...lists.handles.filter((_, i) => !live.handles[i]),
    ...lists.panel.filter((_, i) => !live.panel[i]),
  ].map(say);
  const handles = lists.handles.filter((_, i) => live.handles[i]),
    panel = lists.panel.filter((_, i) => live.panel[i]);
  // The hint may tell the person to drag what is gone, and prose can't be edited exactly: say what is left instead.
  const hint = hintFor(handles.map(say));
  const left = statements(
    withLists(
      { ...lists, args: lists.args.with(1, JSON.stringify(hint)) },
      { shapes: lists.shapes, handles, panel },
    ),
  );
  // The statements only those controls used go with them; $values stay, so nothing the person set is lost.
  const used = usedFrom(left);
  return {
    program: write(
      left.filter((st) => st.name.startsWith("$") || st.name === LEDGER || used.has(st.name)),
    ),
    dropped,
  };
}
/** The program as the model should see it: without the pieces the person removed, which come separately so they can be asked back. */
export function withoutPieces(
  program: string,
  off: unknown,
): { program: string; removed?: string } {
  const lists = Array.isArray(off) && off.length ? toolLists(program) : null;
  if (!lists) return { program };
  const gone = lists.shapes.flatMap((s, i) =>
      (off as unknown[]).some((id) => id === s || id === `#${i}`) ? [i] : [],
    ),
    live = liveControls(program, gone);
  if (!gone.length || !live) return { program };
  const left = withSoundAssumptions(
    withLists(lists, {
      shapes: lists.shapes.filter((_, i) => !gone.includes(i)),
      handles: lists.handles.filter((_, i) => live.handles[i]),
      panel: lists.panel.filter((_, i) => live.panel[i]),
    }),
  );
  const all = statements(left),
    used = usedFrom(all);
  return {
    program: write(all.filter((s) => used.has(s.name) || s.name === LEDGER)),
    removed: write(
      all.filter((s) => !used.has(s.name) && s.name !== LEDGER && !lists.args.includes(s.name)),
    ),
  };
}
/** A reply that makes a part and also offers it as what comes next ("two pointed ears" with the ears already on the head):
 *  it comes next. Returns the names of those parts, never the first, which the rest are built on. */
export function piecesInIdeas(program: string, ideas: string[]) {
  const one = (w: string) =>
    w
      .toLowerCase()
      .replace(/^leaves$/, "leaf")
      .replace(/(?<=\w{2})s$/, "");
  // What each idea asks for: its words up to where it goes ("eyes and a nose" asks for two things). One more of something is not the one already here.
  const asked = ideas
    .filter((idea) => !/\b(?:second|third|another|extra|more|other)\b/i.test(idea))
    .flatMap((idea) => idea.split(/,|\band\b/i))
    .map(
      (s) =>
        s
          .split(
            /\b(?:on|in|at|under|underneath|behind|around|round(?= the)|between|with|of|to|for|from|over|above|below|beside|along|inside|across|down|up|near|by|against|through|either|set|low|high|(?<=\w\s)\w+ing)\b/i,
          )[0]
          .match(/[a-z]+/gi)
          ?.map(one) ?? [],
    );
  const pieces = piecesOf(program),
    form = assumptions(program).find((a) => a.form),
    forms = form?.pieces.map((i) => toolLists(program)?.shapes[i]); // versions of this part, not parts of their own
  return pieces.flatMap((name, i) => {
    if (forms?.includes(name)) return [];
    const words = name
      .replace(/\d+$/, "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .split(/[\s_]+/)
      .filter((w) => w && !/^(?:left|right|front|back|main)$/i.test(w))
      .map(one);
    return i &&
      words.length &&
      asked.some((a) => a.at(-1) === words.at(-1) && words.every((w) => a.includes(w)))
      ? [name]
      : [];
  });
}

/** The reply without those parts, and a hint that no longer talks about them. */
export function withoutOffered(program: string, ideas: string[]) {
  const less = withoutPieces(program, piecesInIdeas(program, ideas)).program,
    lists = less === program ? null : toolLists(less);
  if (!lists) return less;
  return write(
    statements(
      withLists(
        {
          ...lists,
          args: lists.args.with(
            1,
            JSON.stringify(hintFor(lists.handles.map((h) => labelOf(lists.by.get(h) ?? h) ?? h))),
          ),
        },
        lists,
      ),
    ),
  );
}

/** A length knob on the tip of something an angle knob turns about the same centre: `turns` is that knob's $variable. */
export type Tip = { length: string; angle: string; turns: string; snap: number; name?: string };
export function tips(program: string): Tip[] {
  const calls = statements(program).map(({ name, text }) => ({
    name,
    kind: text.match(/^(Angle|Length)Handle\(/)?.[1],
    args: argsOf(text),
  }));
  return calls.flatMap(({ name: angle, kind, args: [turns, cx, cy, , says, snap] }) => {
    if (kind !== "Angle" || !/^\$\w+$/.test(turns)) return [];
    const reach = calls.find(
      (l) => l.kind === "Length" && l.args[1] === cx && l.args[2] === cy && l.args[3] === turns,
    );
    if (!reach) return [];
    // "Hour hand angle" and "Hour hand length" are both about the hour hand.
    const [a, b] = [says, reach.args[4]].map((t) => (t ?? "").replace(/^"|"$/g, "").split(" "));
    const parts = a.findIndex((word, i) => word !== b[i]),
      same = parts < 0 ? a : a.slice(0, parts);
    return [
      {
        length: reach.name,
        angle,
        turns,
        snap: Number(snap) || 0,
        name: same.join(" ") || undefined,
      },
    ];
  });
}

/** A background belongs behind what is already drawn. */
export function isBackground(program: string) {
  const lists = toolLists(program),
    first = lists?.shapes[0];
  return !!first && /^(?:Show\([^[]*\[\s*)?Backdrop\(/.test(lists.by.get(first) ?? first);
}
/** Every way a line through a $variable's points is drawn, so points can be added on it: fixed points either side of them, and the style it shows for. */
export function pathLines(program: string, points: string) {
  const all = statements(program),
    by = new Map(all.map((s) => [s.name, s.text]));
  const literal = (text: string): Pt[] => {
    try {
      return toPts(JSON.parse(text));
    } catch {
      return [];
    }
  };
  const gateOf = (text: string) => {
    const m = text.match(/^Show\(\s*(\$\w+)\s*==\s*("[^"]*"|[\w.-]+)\s*,/);
    try {
      return m ? { name: m[1], value: JSON.parse(m[2]) as unknown } : undefined;
    } catch {
      return undefined;
    }
  };
  const found: {
    kind: PathKind;
    before: Pt[];
    after: Pt[];
    gate?: { name: string; value: unknown };
    fold?: FoldLine;
  }[] = [];
  for (const { name, text } of all) {
    for (const m of text.matchAll(/\b(Shape|Along)\(/g)) {
      const a = argsOf(text, m.index),
        line = by.get(a[0]) ?? a[0],
        lists = line.startsWith("@Concat(") ? argsOf(line) : [a[0]],
        at = lists.indexOf(points);
      if (at < 0) continue;
      const mirror = text.slice(0, m.index).match(/\bMirror\(\s*"(\w+)"\s*,\s*([\d.]+)\s*,/);
      const holder = gateOf(text)
        ? text
        : all.find(
            (s) => s.text.startsWith("Show(") && itemsOf(argsOf(s.text)[1], by)?.includes(name),
          )?.text;
      found.push({
        kind:
          m[1] === "Along"
            ? { closed: false, smooth: true }
            : { closed: a[1] !== "false", smooth: a[2] === "true" },
        before: lists.slice(0, at).flatMap(literal),
        after: lists.slice(at + 1).flatMap(literal),
        gate: holder ? gateOf(holder) : undefined,
        fold: mirror ? { across: mirror[1] === "horizontal", at: Number(mirror[2]) } : undefined,
      });
    }
  }
  return found;
}

/** Something the person can use: a Tool that draws, a Compare with options to pick, a canvas size or a drawing tool. */
export function isUsable(ui: { typeName?: string; props?: Record<string, unknown> } | undefined) {
  if (ui?.typeName === "Canvas")
    return typeof ui.props?.width === "number" && typeof ui.props?.height === "number";
  if (ui?.typeName === "Edit")
    return Array.isArray(ui.props?.actions) && ui.props.actions.length > 0;
  if (ui?.typeName === "Command") return typeof ui.props?.do === "string";
  if (ui?.typeName === "Ask") return !!ui.props?.question && Array.isArray(ui.props.choices);
  if (ui?.typeName === "Draw") return DRAW_KINDS.includes(ui.props?.with as DrawKind);
  const pieces =
    ui?.typeName === "Compare"
      ? ui.props?.options
      : ui?.typeName === "Tool"
        ? ui.props?.shapes
        : null;
  return Array.isArray(pieces) && pieces.some(Boolean);
}

// ---------- Drawing by hand ----------
export const DRAW_KINDS = ["pen", "pencil", "rectangle", "ellipse", "line", "text"] as const;
export type DrawKind = (typeof DRAW_KINDS)[number];
export type HandShape =
  | { kind: "pen"; points: Pt[]; closed: boolean }
  | { kind: "pencil"; points: Pt[]; closed: boolean }
  | { kind: "rectangle"; box: [x: number, y: number, w: number, h: number] }
  | { kind: "ellipse"; box: [x: number, y: number, w: number, h: number] }
  | { kind: "line"; from: Pt; to: Pt }
  | { kind: "text"; at: Pt };

const INK = "#111111";
const COLORS = `["#111111", "#e30613", "#f2a516", "#3f8f4a", "#ffffff"`;

/** A drawn shape as statements. prefix keeps its $variables apart from the tool it joins; k sizes strokes and type to the canvas. */
function handPiece(d: HandShape, prefix: string, name: string, k: number, labelled = true) {
  const r = (n: number) => (k < 0.5 ? Math.round(n * 10) / 10 : Math.round(n));
  const sized = (n: number) => Math.max(1, Math.round(n * k));
  const v = (key: string) => `$${prefix}${key}`,
    id = (key: string) => `${prefix}${key}`;
  const says = (label: string) =>
    JSON.stringify(labelled ? `${name} ${label.toLowerCase()}` : label);
  const vars: Record<string, unknown> = {},
    handles: [string, string][] = [],
    panel: [string, string][] = [];
  let shape = "",
    hint = "";
  const filled = () => {
    Object.assign(vars, { fill: INK, edge: INK, weight: 0 });
    panel.push(
      ["fillColour", `Swatches(${v("fill")}, ${COLORS}, "none"], ${says("Fill")})`],
      ["edgeColour", `Swatches(${v("edge")}, ${COLORS}], ${says("Outline")})`],
      ["edgeWidth", `Slider(${v("weight")}, 0, ${sized(60)}, 1, ${says("Outline width")})`],
    );
  };
  const stroked = () => {
    Object.assign(vars, { edge: INK, weight: sized(8) });
    panel.push(
      ["edgeColour", `Swatches(${v("edge")}, ${COLORS}], ${says("Colour")})`],
      ["edgeWidth", `Slider(${v("weight")}, 1, ${sized(80)}, 1, ${says("Width")})`],
    );
  };
  if (d.kind === "rectangle") {
    const [x, y, w, h] = d.box.map(r);
    Object.assign(vars, { x, y, w, h, round: 0 });
    shape = `Rect(${v("x")}, ${v("y")}, ${v("w")}, ${v("h")}, ${v("round")}, ${v("fill")}, ${v("edge")}, ${v("weight")})`;
    handles.push(
      ["corner", `PointHandle(${v("x")}, ${v("y")}, ${says("Corner")})`],
      [
        "wide",
        `LengthHandle(${v("w")}, ${v("x")}, ${v("y")} + ${v("h")} / 2, 90, ${says("Width")})`,
      ],
      [
        "tall",
        `LengthHandle(${v("h")}, ${v("x")} + ${v("w")} / 2, ${v("y")}, 180, ${says("Height")})`,
      ],
    );
    filled();
    panel.push([
      "rounding",
      `Slider(${v("round")}, 0, ${sized(200)}, 1, ${says("Rounded corners")})`,
    ]);
    hint = "Drag the edges to resize it, or the shape itself to move it.";
  } else if (d.kind === "ellipse") {
    const [x, y, w, h] = d.box;
    Object.assign(vars, { cx: r(x + w / 2), cy: r(y + h / 2), rx: r(w / 2), ry: r(h / 2) });
    shape = `Ellipse(${v("cx")}, ${v("cy")}, ${v("rx")}, ${v("ry")}, ${v("fill")}, ${v("edge")}, ${v("weight")})`;
    handles.push(
      ["centre", `PointHandle(${v("cx")}, ${v("cy")}, ${says("Centre")})`],
      [
        "wide",
        `LengthHandle(${v("rx")}, ${v("cx")}, ${v("cy")}, 90, ${says("Horizontal radius")})`,
      ],
      ["tall", `LengthHandle(${v("ry")}, ${v("cx")}, ${v("cy")}, 180, ${says("Vertical radius")})`],
    );
    filled();
    hint = "Drag the edges to resize it, or the shape itself to move it.";
  } else if (d.kind === "line") {
    Object.assign(vars, { x1: r(d.from[0]), y1: r(d.from[1]), x2: r(d.to[0]), y2: r(d.to[1]) });
    shape = `Line(${v("x1")}, ${v("y1")}, ${v("x2")}, ${v("y2")}, ${v("edge")}, ${v("weight")})`;
    handles.push(
      ["start", `PointHandle(${v("x1")}, ${v("y1")}, ${says("Start")})`],
      ["end", `PointHandle(${v("x2")}, ${v("y2")}, ${says("End")})`],
    );
    stroked();
    hint = "Drag either end.";
  } else if (d.kind === "text") {
    Object.assign(vars, {
      x: r(d.at[0]),
      y: r(d.at[1]),
      words: "Text",
      size: sized(96),
      fill: INK,
      weight: 600,
      font: "sans",
    });
    shape = `Text(${v("x")}, ${v("y")}, ${v("words")}, ${v("size")}, ${v("fill")}, ${v("weight")}, ${v("font")})`;
    handles.push([
      "spot",
      `PointHandle(${v("x")}, ${v("y")}, ${says(labelled ? "Position" : "Text position")})`,
    ]);
    panel.push(
      ["typed", `TextField(${v("words")}, ${says("Words")})`],
      ["fontSize", `Slider(${v("size")}, ${sized(12)}, ${sized(400)}, 1, ${says("Size")})`],
      ["fillColour", `Swatches(${v("fill")}, ${COLORS}], ${says("Colour")})`],
      ["fontWeight", `Slider(${v("weight")}, 100, 900, 100, ${says("Weight")})`],
      [
        "typeface",
        `SegmentedControl(${v("font")}, [{value: "sans", label: "Sans"}, {value: "serif", label: "Serif"}, {value: "mono", label: "Mono"}])`,
      ],
    );
    hint = "Type the words below, then drag them into place.";
  } else {
    vars.pts = d.points.map((p) => p.map(r));
    const paint = d.closed
      ? `${v("fill")}, ${v("edge")}, ${v("weight")}`
      : `"none", ${v("edge")}, ${v("weight")}`;
    shape = `Shape(${v("pts")}, ${d.closed}, ${d.kind === "pencil"}, ${paint})`;
    handles.push(["points", `PointsHandle(${v("pts")}, ${says("Point")})`]);
    if (d.closed) filled();
    else stroked();
    hint =
      "Drag the points. Double-click one to curve or straighten it; click a small dot to add one.";
  }
  const line = ([key, text]: [string, string]) => ({ name: id(key), text });
  return {
    hint,
    shape,
    vars: Object.entries(vars).map(([k, x]) => ({ name: v(k), text: JSON.stringify(x) })),
    handles: handles.map(line),
    panel: panel.map(line),
  };
}
const TITLES: Record<DrawKind, string> = {
  pen: "Path",
  pencil: "Sketch",
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  text: "Text",
};
export const titleOf = (kind: DrawKind) => TITLES[kind];
const names = (all: Statement[]) => `[${all.map((s) => s.name).join(", ")}]`;

/** A drawn shape as a tool of its own. */
export function drawnTool(d: HandShape, k = 1) {
  // Named as a piece from the start (rectangle1, $rectangle1_x), so it is still known as hand-drawn after the model changes the tool.
  const title = TITLES[d.kind],
    name = `${title.toLowerCase()}1`,
    p = handPiece(d, `${name}_`, title, k, false),
    shape = { name, text: p.shape };
  return write([
    { name: "root", text: "Reply(tool)" },
    {
      name: "tool",
      text: `Tool("${title}", ${JSON.stringify(p.hint)}, ${names([shape])}, ${names(p.handles)}, ${names(p.panel)}, "Add ${title.toLowerCase()}")`,
    },
    ...p.vars,
    shape,
    ...p.handles,
    ...p.panel,
    { name: LEDGER, text: JSON.stringify([name]) },
  ]);
}
/** The open tool with one more hand-drawn shape in it, or null when its program cannot be extended. */
export function addToTool(program: string, d: HandShape, k = 1) {
  const lists = toolLists(program);
  if (!lists) return null;
  const base = TITLES[d.kind].toLowerCase();
  let n = 1;
  while ([...lists.by.keys()].some((name) => name.replace("$", "").startsWith(`${base}${n}`))) n++;
  const p = handPiece(d, `${base}${n}_`, `${TITLES[d.kind]} ${n}`, k),
    shape = { name: `${base}${n}`, text: p.shape };
  const add = (had: string[], more: Statement[]) => [...had, ...more.map((s) => s.name)];
  const hand = { name: LEDGER, text: JSON.stringify([...handOf(program), shape.name]) };
  return withLists(
    { ...lists, all: lists.all.filter((st) => st.name !== LEDGER) },
    {
      shapes: add(lists.shapes, [shape]),
      handles: add(lists.handles, p.handles),
      panel: add(lists.panel, p.panel),
    },
    [...p.vars, shape, ...p.handles, ...p.panel, hand],
  );
}

/** The pieces drawn by hand, from the ledger code wrote. Never guessed from names: the model can write any name. */
export function handOf(program: string): string[] {
  const ledger = statements(program).find((st) => st.name === LEDGER);
  try {
    const v = ledger && JSON.parse(ledger.text);
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}
const HAND = new RegExp(
  `^(${Object.values(TITLES)
    .map((t) => t.toLowerCase())
    .join("|")})(\\d+)$`,
);
/** Renames a piece outside strings: `$old_x`, `old_x` and `old` take the new name. */
function renamed(text: string, from: string, to: string) {
  const word = new RegExp(`(\\$?)\\b${from}(?=_|\\b)`, "g");
  let out = "",
    at = 0;
  for (const m of text.matchAll(STRINGS)) {
    out += text.slice(at, m.index).replace(word, `$1${to}`) + m[0];
    at = m.index + m[0].length;
  }
  return out + text.slice(at).replace(word, `$1${to}`);
}
/** The program with code's ledger set to `names` (none: no ledger), whatever the program said before. */
export function withLedger(program: string, names: string[]) {
  const all = statements(program),
    had = all.find((st) => st.name === LEDGER)?.text,
    text = JSON.stringify(names);
  if (had === text || (!had && !names.length)) return program;
  return write([
    ...all.filter((st) => st.name !== LEDGER),
    ...(names.length ? [{ name: LEDGER, text }] : []),
  ]);
}
/**
 * The new tool, with each hand-drawn piece of the old one that it left out carried in, at the values it had.
 * What someone drew by hand is never lost to a request; only the person can take a piece out.
 */
export function keepDrawn(next: string, base: string, values: Record<string, unknown> = {}) {
  const was = toolLists(base),
    now = toolLists(next);
  if (!was || !now)
    return withLedger(next, now ? handOf(base).filter((sh) => now.shapes.includes(sh)) : []);
  const hand = handOf(base),
    lost = hand.filter((sh) => was.shapes.includes(sh) && !now.shapes.includes(sh));
  const kept = hand.filter((sh) => now.shapes.includes(sh));
  if (!lost.length) return withLedger(next, kept);
  const taken = new Set(now.all.map((st) => st.name)),
    more: Statement[] = [];
  const lists = { shapes: [...now.shapes], handles: [...now.handles], panel: [...now.panel] };
  const value = (name: string, text: string) => {
    const v = values[name],
      raw = v && typeof v === "object" && "value" in v ? (v as { value: unknown }).value : v;
    return raw === undefined ? text : JSON.stringify(raw);
  };
  for (const sh of lost) {
    const kind = sh.match(HAND)?.[1] ?? sh.replace(/\d+$/, ""),
      mine = (name: string) => name.startsWith(`${sh}_`) || name.startsWith(`$${sh}_`);
    let n = 1;
    while ([...taken].some((t) => t.replace("$", "").startsWith(`${kind}${n}`))) n++;
    const to = `${kind}${n}`;
    const carried = [
      ...was.all
        .filter((st) => st.name.startsWith(`$${sh}_`))
        .map((st) => ({ name: st.name, text: value(st.name, st.text) })),
      { name: sh, text: was.by.get(sh)! },
      ...was.all.filter((st) => !st.name.startsWith("$") && mine(st.name)),
    ];
    // Its controls now share a card with others, so each says whose it is: "Fill" becomes "Rectangle fill".
    const title = kind[0].toUpperCase() + kind.slice(1);
    const relabel = (text: string) => {
      const said = [...text.matchAll(STRINGS)].at(-1);
      if (!said) return text;
      const words = JSON.parse(said[0].replace(/^'|'$/g, '"')) as string;
      return /^#|^none$/.test(words) || words.startsWith(title)
        ? text
        : text.slice(0, said.index) +
            JSON.stringify(`${title} ${words.toLowerCase()}`) +
            text.slice(said.index + said[0].length);
    };
    for (const st of carried) {
      const name = renamed(st.name, sh, to);
      taken.add(name);
      more.push({
        name,
        text:
          st.name.startsWith("$") || st.name === sh
            ? renamed(st.text, sh, to)
            : relabel(renamed(st.text, sh, to)),
      });
    }
    lists.shapes.unshift(to); // it was there first, so it stays underneath
    kept.push(to);
    lists.handles.push(...was.handles.filter(mine).map((h) => renamed(h, sh, to)));
    lists.panel.push(...was.panel.filter(mine).map((c) => renamed(c, sh, to)));
  }
  return withLists({ ...now, all: now.all.filter((st) => st.name !== LEDGER) }, lists, [
    ...more,
    { name: LEDGER, text: JSON.stringify(kept) },
  ]);
}
