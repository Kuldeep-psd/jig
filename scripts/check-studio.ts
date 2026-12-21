// Runs every hand-written program through the real parser and checks the rules in src/lib/studio.
// Prints only what fails.
import {
  createParser,
  generateSystemPrompt,
  isElementNode,
  type ElementNode,
} from "@openuidev/lang-core";

import openuiSpec from "../src/generated/spec.json";
import spec from "../src/generated/studio-spec.json";
import {
  OPENUI_DEMOS,
  OPENUI_NOTES,
  STUDIO_DEMOS,
  STUDIO_NOTES,
} from "../src/app/studio/inside/demos";
import { POST as hear } from "../src/app/api/voice/route";
import { problems as problemsFound, withKnobsOnTheirPart } from "../src/lib/studio/check";
import { applyEdit, type Step } from "../src/lib/studio/actions";
import {
  isHalf,
  joinMirrored,
  insertPoint,
  markCorners,
  placePoint,
  repivot,
  shapePath,
  simplify,
  type Pt,
} from "../src/lib/studio/geometry";
import {
  addToTool,
  assumptions,
  controlPieces,
  drawnTool,
  handOf,
  keepDrawn,
  liveControls,
  named,
  piecesInIdeas,
  piecesOf,
  pathLines,
  withLedger,
  withoutDeadControls,
  withoutPieces,
  withSoundAssumptions,
  type HandShape,
} from "../src/lib/studio/program";
import { programIn, progressOf } from "../src/lib/studio/reply";
import { SAMPLE_TOOLS, sampleFor } from "../src/lib/studio/samples";

let passed = 0,
  failed = 0;
/** Passes when nothing was found wrong. */
const check = (name: string, found: unknown[]) => {
  if (!found.length) return passed++;
  failed++;
  console.error(`FAIL ${name}\n     ${JSON.stringify(found)}`);
};

const parser = createParser(spec.schema, spec.root);
/** The Tool or Compare in a reply. */
const uiOf = (program: string): ElementNode | undefined => {
  const ui = parser.parse(program).root?.props.ui;
  return isElementNode(ui) ? ui : undefined;
};
const problems = (program: string) => problemsFound(program, (p) => parser.parse(p));

// ---------- Samples and prompt examples ----------
for (const t of SAMPLE_TOOLS) {
  check(`sample: ${t.prompt}`, problems(t.program));
  check(
    `"${t.prompt}" finds its own sample`,
    sampleFor(t.prompt) === t ? [] : [sampleFor(t.prompt)?.prompt],
  );
}
for (const text of ["a snowman", "a handbag", "a barn", "a surface"])
  check(`"${text}" finds no sample`, sampleFor(text) ? [sampleFor(text)?.prompt] : []);
for (const [i, ex] of spec.promptOptions.examples.entries())
  check(`prompt example ${i + 1}`, problems(ex));

// ---------- What the checker rejects and accepts ----------
const LISTS = `root = Reply(t)\nt = Tool("T", "h", shapes, knobs, [], "Add")\nshapes = [c, d]\nknobs = [k]\n$r = 200\nc = Circle(500, 500, $r, "#123456")\nd = Circle(300, 300, 50, "#123456")\nk = RadiusHandle($r, 500, 500)`;
// The checker must reject replies that would render an empty or misleading comparison.
const tool = `t = Tool("T", "h", [dots, bars], [], [], "Add")\n$style = "dots"\n$c = "#111"\ndots = Show($style == "dots", [Circle(500, 500, 10, $c)])\nbars = Show($style == "bars", [Rect(490, 100, 20, 60, 0, $c)])`;
const BAD: [string, string][] = [
  ["an empty reply", ""],
  ["prose", "Sorry, I can't help with that (try again)."],
  ["a Tool that draws nothing", `root = Reply(t)\nt = Tool("T", "h", [], [], [], "Add")`],
  [
    "inline Tool",
    `root = Reply(cmp)\ncmp = Compare("C", "h", Tool("T", "h", [Circle(500, 500, 10)], [], [], "Add"), [a, b])\na = Option("A", {})\nb = Option("B", {})`,
  ],
  [
    "style no Show tests",
    `root = Reply(cmp)\ncmp = Compare("C", "h", t, [a, b])\n${tool}\na = Option("A", {style: "dots"})\nb = Option("B", {style: "stars"})`,
  ],
  [
    "identical options",
    `root = Reply(cmp)\ncmp = Compare("C", "h", t, [a, b])\n${tool}\na = Option("A", {style: "dots"})\nb = Option("B", {style: "dots", c: "#111"})`,
  ],
  [
    "knob no shape reads",
    `root = Reply(t)\nt = Tool("T", "h", [c], [h], [], "Add")\n$r = 200\n$d = 80\nc = Circle(500, 500, $r)\nh = RadiusHandle($d, 500, 500)`,
  ],
  [
    "rim knob in the middle",
    `root = Reply(t)\nt = Tool("T", "h", [c], [h], [], "Add")\n$rim = 24\nc = Circle(500, 500, 300, "#111", "#ccc", $rim)\nh = LengthHandle($rim, 500, 500, 90, "Rim")`,
  ],
  [
    "rim width knob in the middle",
    `root = Reply(t)\nt = Tool("T", "h", [c], [h], [], "Add")\n$rim = 24\nc = Circle(500, 500, 300, "#111", "#ccc", $rim)\nh = WidthHandle($rim, 500, 500, 0, "Rim")`,
  ],
  [
    "knobs on top of each other",
    `root = Reply(t)\nt = Tool("T", "h", [c], [h, k], [], "Add")\n$len = 200\n$a = 60\nc = Bar(500, 500, $a, $len, 20)\nh = LengthHandle($len, 500, 500, $a)\nk = AngleHandle($a, 500, 500, $len)`,
  ],
  [
    "undeclared variable",
    `root = Reply(cmp)\ncmp = Compare("C", "h", t, [a, b])\n${tool}\na = Option("A", {style: "dots"})\nb = Option("B", {size: 40})`,
  ],
];
for (const [name, program] of BAD)
  check(`rejects ${name}`, problems(program).length ? [] : ["passed"]);
const SOUND: [string, string][] = [
  [
    "comments inside a list",
    `root = Reply(t)\nt = Tool("T", 'h (x', [\n  c, // the big disc (main\n  d\n], [k], [], "Add") # done\n$r = 200 // radius\nc = Circle(500, 500, $r, "#111")\nd = Circle(300, 300, 50, $r > 100\n  ? "#111111"\n  : "#ff0000")\nk = RadiusHandle($r, 500, 500)`,
  ],
  ["lists passed by name", LISTS],
  [
    "a crescent cut from a circle",
    `root = Reply(t)\nt = Tool("Moon", "h", [moon], [k], [], "Add")\n$r = 200\nmoon = Cut([Circle(500, 500, $r, "#f4efd0")], [Circle(560, 470, $r * 0.9)])\nk = RadiusHandle($r, 500, 500, "Size")`,
  ],
  [
    "shapes inside the Tool line",
    `root = Reply(t)\nt = Tool("Sun", "h", [Circle(500, 500, $r, "#111")], [RadiusHandle($r, 500, 500, "Size")], [], "Add")\n$r = 200`,
  ],
  [
    "a statement over several lines",
    `root = Reply(t)\nt = Tool("T", "h", [leaf], [k], [], "Add")\n$pts = [[500, 200], [400, 400], [500, 700]]\nleaf = Mirror("vertical", 500, [\n  Shape($pts, false, true, "#111")\n])\nk = PointsHandle($pts, "Edge")`,
  ],
  [
    "knobs gated by name",
    `root = Reply(t)\nt = Tool("T", "h", [a, b], [ck, sk], [], "Add")\n$s = "a"\n$r = 200\n$w = 200\na = Show($s == "a", [Circle(500, 500, $r, "#111")])\nb = Show($s == "b", [Circle(500, 500, $w, "#111")])\nk1 = RadiusHandle($r, 500, 500)\nk2 = RadiusHandle($w, 500, 500)\nck = Show($s == "a", [k1])\nsk = Show($s == "b", [k2])`,
  ],
  [
    "a short hand tail",
    `root = Reply(t)\nt = Tool("T", "h", [hand], [k], [], "Add")\n$tail = 50\nhand = Bar(500, 500, 30, 300, 20, $tail)\nk = LengthHandle($tail, 500, 500, 210, "Tail")`,
  ],
];
for (const [name, program] of SOUND)
  check(`accepts ${name}`, [...problems(program), ...problems(named(program))]);
const good = `root = Reply(cmp)\ncmp = Compare("C", "h", t, [a, b])\n${tool}\na = Option("A", {style: "dots"})\nb = Option("B", {style: "bars"})`;
check("accepts a sound Compare", problems(good));
for (const [name, from, to] of [
  ["a comment", '$c = "#111"', '$c = "#111" // ink'],
  ["single quotes", '$c = "#111"', "$c = '#111'"],
])
  check(
    `sees identical options past ${name}`,
    problems(BAD.find(([n]) => n === "identical options")![1].replace(from, to)).length
      ? []
      : ["passed"],
  );
check(
  "sees a knob off the canvas through a function",
  problems(
    `root = Reply(t)
t = Tool("T", "h", [c], [h], [], "Add")
$o = 1200
c = Circle(500, 500, $o)
h = PointHandle(@Max([$o, 900]), $o, "Far")`,
  ).some((x) => String(x).includes("off the canvas"))
    ? []
    : ["missed"],
);

// ---------- Drawing by hand ----------
// What a person draws by hand is a tool like any other, alone or added to an open one.
const DRAWINGS: HandShape[] = [
  { kind: "rectangle", box: [200, 200, 300, 200] },
  { kind: "ellipse", box: [200, 200, 300, 200] },
  { kind: "line", from: [200, 200], to: [600, 700] },
  { kind: "text", at: [500, 500] },
  {
    kind: "pen",
    points: [
      [200, 200],
      [500, 100, 80, 0],
      [800, 600],
    ],
    closed: true,
  },
  {
    kind: "pencil",
    points: [
      [200, 200],
      [500, 100],
      [800, 600],
    ],
    closed: false,
  },
];
const add = (program: string, d: HandShape) => addToTool(program, d) ?? "could not be extended";
const shapesOf = (program: string) =>
  (uiOf(program)?.props.shapes as unknown[] | undefined)?.length;
for (const d of DRAWINGS) {
  check(`draws a ${d.kind}`, problems(drawnTool(d)));
  for (const t of SAMPLE_TOOLS)
    check(
      `adds a ${d.kind} to ${t.prompt}`,
      problems(add(add(t.program, d), d)).filter(
        (x) => !String(x).includes("on top of each other"),
      ),
    );
}
const sun = SAMPLE_TOOLS.find((t) => t.prompt === "A sunburst")!.program;
check(
  "removing the rays leaves the core's knob",
  JSON.stringify(liveControls(sun, [0])) === '{"handles":[false,false,true],"panel":[true]}'
    ? []
    : [liveControls(sun, [0])],
);
const inline = named(
  `root = Reply(Tool("T", "h (a, b)", [Circle(500, 500, $r)], [RadiusHandle($r, 500, 500)], [], "Add"))\n$r = 200`,
);
check(
  "an inline tool can be extended",
  inline.includes("Reply(asked1)") ? problems(add(inline, DRAWINGS[0])) : [inline],
);
check(
  "shapes written in place get names",
  shapesOf(inline) === 1 && /\[circle1\]/.test(inline) ? [] : [inline],
);
for (const t of SAMPLE_TOOLS)
  check(
    `naming leaves ${t.prompt} alone`,
    named(t.program) === t.program ? [] : [named(t.program)],
  );
check(
  "adding to named lists keeps what is there",
  shapesOf(add(LISTS, DRAWINGS[0])) === 3 ? [] : [add(LISTS, DRAWINGS[0])],
);
check(
  "removing from named lists keeps the knob in use",
  JSON.stringify(liveControls(LISTS, [1])) === '{"handles":[true],"panel":[]}'
    ? []
    : [liveControls(LISTS, [1])],
);
check(
  "a removed part is not sent",
  shapesOf(withoutPieces(LISTS, ["d"]).program) === 1 &&
    withoutPieces(LISTS, ["d"]).removed?.startsWith("d = ") &&
    withoutPieces(LISTS, []).program === LISTS
    ? []
    : [withoutPieces(LISTS, ["d"])],
);
// A request over a hand-drawn step never loses the drawing: what the reply leaves out comes along, under the new art, at its values.
for (const d of DRAWINGS) {
  const kept = keepDrawn(sun, drawnTool(d), {
    [`$${(drawnTool(d).match(/\[(\w+)\]/) ?? [])[1]}_weight`]: 7,
  });
  check(
    `keeps a ${d.kind} drawn by hand`,
    shapesOf(kept) === 3 &&
      /\[(path|sketch|rectangle|ellipse|line|text)1, rays, core\]/.test(kept) &&
      (d.kind === "text" || /_weight = 7$/m.test(kept))
      ? problems(kept)
      : [kept],
  );
}
check(
  "a drawing the reply kept is not doubled",
  keepDrawn(drawnTool(DRAWINGS[0]).replace('"Rectangle"', '"Red"'), drawnTool(DRAWINGS[0])) ===
    drawnTool(DRAWINGS[0]).replace('"Rectangle"', '"Red"')
    ? []
    : ["doubled"],
);
check("a part a tool made is not carried", keepDrawn(sun, LISTS) === sun ? [] : ["carried"]);
// Who drew what is code's record: the reply can neither claim a piece nor drop one.
const drawn = drawnTool(DRAWINGS[0]);
check(
  "a drawing records itself as drawn by hand",
  JSON.stringify(handOf(drawn)) === '["rectangle1"]' ? [] : [handOf(drawn)],
);
const forged =
  sun.replace("[rays, core]", "[ellipse1, rays, core]") +
  '\n$ellipse1_r = 40\nellipse1 = Circle(500, 500, $ellipse1_r, "#000")\ndrawnByHand = ["ellipse1", "rays"]';
check(
  "a reply can't claim a part was drawn by hand",
  JSON.stringify(handOf(keepDrawn(forged, sun))) === "[]" &&
    handOf(keepDrawn(forged, sun)).length === 0
    ? []
    : [keepDrawn(forged, sun)],
);
const renamedAway = keepDrawn(sun, drawn);
check(
  "a carried drawing stays on the record",
  JSON.stringify(handOf(renamedAway)) === '["rectangle1"]' && !problems(renamedAway).length
    ? []
    : [renamedAway, problems(renamedAway)],
);
check(
  "a model part named like a drawing is not carried",
  keepDrawn(
    sun,
    sun.replace("[rays, core]", "[ellipse1, rays, core]") +
      '\n$ellipse1_r = 40\nellipse1 = Circle(500, 500, $ellipse1_r, "#000")',
  ) === sun
    ? []
    : ["carried"],
);
check(
  "a ledger is only ever code's",
  JSON.stringify([
    handOf(withLedger(sun + '\ndrawnByHand = ["core"]', [])),
    handOf(withLedger(sun, ["core"])),
    withLedger(sun, []) === sun,
  ]) === '[[],["core"],true]'
    ? []
    : ["ledger"],
);
check(
  "a reply that isn't a tool keeps only the record's parts it still has",
  JSON.stringify(
    handOf(keepDrawn(sun + '\ndrawnByHand = ["rays"]', `root = Reply(x)\nx = Canvas(1000, 1000)`)),
  ) === "[]"
    ? []
    : ["kept"],
);

// ---------- Which control belongs to which part ----------
check(
  "the sunburst's controls know their parts",
  JSON.stringify(controlPieces(sun)) ===
    '{"handles":[[0],[0],[0,1]],"panel":[[0,1]],"shows":[false]}'
    ? []
    : [JSON.stringify(controlPieces(sun))],
);
check(
  "a switch that shows a part is known as one",
  controlPieces(
    `root = Reply(t)\nt = Tool("Sun", "", [disc, face], [], [tint, faceOn], "Add")\n$face = "on"\n$c = "#fc0"\ndisc = Circle(500, 500, 200, $c)\nface = Show($face == "on", [Circle(500, 500, 30, $c)])\ntint = Swatches($c, ["#fc0"], "Colour")\nfaceOn = SegmentedControl($face, [{value: "on", label: "Face"}, {value: "off", label: "Plain"}])`,
  )?.shows.join() === "false,true"
    ? []
    : ["not known"],
);
{
  const leaf = controlPieces(SAMPLE_TOOLS.find((t) => /leaf/i.test(t.prompt))!.program)!;
  for (const part of [0, 1])
    check(
      `leaf part ${part} has a knob and a colour`,
      leaf.handles.some((c) => c.includes(part)) &&
        leaf.panel.some((c) => c.length === 1 && c[0] === part)
        ? []
        : [JSON.stringify(leaf)],
    );
}

// ---------- Rounded corners ----------
{
  const square = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ];
  for (const [name, got, want] of [
    [
      "a square",
      shapePath(square, true, false, 10),
      "M 0 10 A 10 10 0 0 1 10 0 L 90 0 A 10 10 0 0 1 100 10 L 100 90 A 10 10 0 0 1 90 100 L 10 100 A 10 10 0 0 1 0 90 Z",
    ],
    [
      "more than fits",
      shapePath(square, true, false, 900),
      "M 0 50 A 50 50 0 0 1 50 0 L 50 0 A 50 50 0 0 1 100 50 L 100 50 A 50 50 0 0 1 50 100 L 50 100 A 50 50 0 0 1 0 50 Z",
    ],
    ["none", shapePath(square, true, false, 0), shapePath(square, true, false)],
    [
      "an open line's ends",
      shapePath(
        [
          [0, 0],
          [100, 0],
          [100, 100],
        ],
        false,
        false,
        10,
      ),
      "M 0 0 L 90 0 A 10 10 0 0 1 100 10 L 100 100",
    ],
    [
      "a point on a straight side, and one twice",
      shapePath(
        [
          [0, 0],
          [50, 0],
          [100, 0],
          [100, 0],
        ],
        false,
        false,
        10,
      ),
      "M 0 0 L 50 0 L 100 0 L 100 0",
    ],
  ] as const) {
    const tidy = got.replace(/-?\d+\.\d+(?:e-?\d+)?/g, (v) => String(Math.round(+v) + 0));
    check(`rounded corners: ${name}`, tidy === want ? [] : [got]);
  }
}

// ---------- Assumptions: only what code can check stands, and what the person has dealt with does not come back ----------
for (const t of SAMPLE_TOOLS.filter((t) => t.program.includes("Assumed(")))
  check(
    `assumptions stand in ${t.prompt}`,
    assumptions(t.program).length === t.program.match(/Assumed\(/g)!.length &&
      withSoundAssumptions(t.program) === t.program
      ? []
      : [assumptions(t.program)],
  );
const gear = (assumed: string, teeth = 12) =>
  `root = Reply(t)\nt = Tool("Gear", "h", [body, hole], [count, bore], [tint], "Add", ${assumed})\n$n = ${teeth}\n$bore = 60\n$c = "#444"\n$loose = 4\nbody = Radial($n, 500, 500, [Rect(480, 200, 40, 80, 0, $c)])\nhole = Circle(500, 500, $bore, "#fff")\ncount = CountHandle($n, 500, 500, 340, 6, 24, "Teeth")\nbore = RadiusHandle($bore, 500, 500, "Hole")\ntint = Swatches($c, ["#444"], "Colour")`;
const standing = (program: string) =>
  assumptions(program)
    .map((a) => a.says)
    .join("|");
check(
  "an assumption knows its control and its part",
  JSON.stringify(
    assumptions(gear('[Assumed("12 teeth", $n), Assumed("Dark grey", $c)]')).map((a) => [
      a.handles,
      a.panel,
      a.pieces,
      a.value,
    ]),
  ) === '[[[0],[],[0],12],[[],[0],[0],"#444"]]'
    ? []
    : [assumptions(gear('[Assumed("12 teeth", $n), Assumed("Dark grey", $c)]'))],
);
for (const [name, assumed] of [
  ["a value no control changes", '[Assumed("Loose", $loose)]'],
  ["a plain value", '[Assumed("12 teeth", 12)]'],
  ["an undeclared value", '[Assumed("Big", $size)]'],
  ["a number that is not what it draws", '[Assumed("16 teeth", $n)]'],
  ["something else", '[$n, "words"]'],
  ["an empty one", '[Assumed("", $n)]'],
  ["a bare value", "$n"],
  ["a shape", "body"],
  ["shapes", "[body, hole]"],
]) {
  const left = withSoundAssumptions(gear(assumed));
  check(
    `${name} is not an assumption`,
    standing(left) === "" && !/Assumed\(/.test(left)
      ? problems(left).filter((x) => !/orphaned/.test(String(x)))
      : [left],
  );
}
{
  const read = gear('[Assumed("Spur gear", ["Star", "Cog with spokes"]), Assumed("12 teeth", $n)]'),
    before = { program: read, state: {} };
  const left = (request = "", was?: typeof before) =>
    standing(withSoundAssumptions(read, was, request));
  check(
    "how the request was taken is an assumption, until they say",
    left("a gear") === "Spur gear|12 teeth" &&
      left("a spur gear") === "12 teeth" &&
      left("make it red", before) === "Spur gear|12 teeth" &&
      left("star instead of spur gear", before) === "12 teeth" &&
      left("make it red", { program: gear("[]"), state: {} }) === ""
      ? []
      : [left("a gear"), left("a spur gear"), left("star instead of spur gear", before)],
  );
}
for (const ways of ["[]", '[""]', '["a", "b", "c", "d"]', "[1]"])
  check(
    `a reading with ${ways} for other ways is not an assumption`,
    standing(gear(`[Assumed("Spur gear", ${ways})]`)) === "" ? [] : ["stands"],
  );
check(
  "at most three, each value once",
  standing(
    gear(
      '[Assumed("12 teeth", $n), Assumed("Many teeth", $n), Assumed("Dark", $c), Assumed("Small hole", $bore)]',
    ),
  ) === "12 teeth|Dark|Small hole"
    ? []
    : ["more"],
);
for (const [request, want] of [
  ["a dark gear with 12 teeth", ""],
  ["a gear, 12 Teeth!", "Dark"],
  ["12 gears", "12 teeth|Dark"],
  ["a 12-tooth gear", "Dark"],
  ["a gear", "12 teeth|Dark"],
]) {
  const left = standing(
    withSoundAssumptions(
      gear('[Assumed("12 teeth", $n), Assumed("Dark", $c)]'),
      undefined,
      request,
    ),
  );
  check(`what "${request}" asked for is not assumed`, left === want ? [] : [left]);
}
check(
  "a named assumption leaves with its statement",
  /dull/.test(
    withSoundAssumptions(
      gear("[a, dull]") + '\na = Assumed("12 teeth", $n)\ndull = Assumed("Loose", $loose)',
    ),
  )
    ? ["left behind"]
    : [],
);
{
  const both = '[Assumed("12 teeth", $n), Assumed("Dark", $c)]',
    before = { program: gear(both), state: {} as Record<string, unknown> };
  check(
    "an assumption outlives a change to something else",
    standing(withSoundAssumptions(gear(both), before)) === "12 teeth|Dark" ? [] : ["lost"],
  );
  check(
    "one they asked to change does not come back",
    standing(withSoundAssumptions(gear(both.replace("12", "16"), 16), before)) === "Dark"
      ? []
      : ["back"],
  );
  check(
    "one they changed by hand does not come back",
    standing(withSoundAssumptions(gear(both), { ...before, state: { $n: { value: 18 } } })) ===
      "Dark"
      ? []
      : ["back"],
  );
  check(
    "a value they already had is not newly assumed",
    standing(withSoundAssumptions(gear(both), { program: gear("[]"), state: {} })) === ""
      ? []
      : ["new"],
  );
  check(
    "a part taken out takes its assumptions along",
    !/Assumed\(/.test(withoutPieces(gear(both), ["body"]).program)
      ? []
      : [withoutPieces(gear(both), ["body"])],
  );
  check(
    "drawing into a tool keeps them",
    standing(add(gear(both), DRAWINGS[0])) === "12 teeth|Dark" ? [] : ["lost"],
  );
  const choose = `root = Reply(cmp)\ncmp = Compare("C", "h", t, [a, b])\n${gear(both).split("\n").slice(1).join("\n")}\na = Option("A", {n: 8})\nb = Option("B", {n: 20})`;
  check(
    "what an option sets is not assumed",
    standing(choose) === "Dark" ? [] : [standing(choose)],
  );
  const inline = choose
    .replace("[a, b]", '[Option("A", {"n": 8}), Option("B", {"n": 20})]')
    .split("\n")
    .slice(0, -2)
    .join("\n");
  check(
    "nor when the options are written in place",
    standing(inline) === "Dark" ? [] : [standing(inline)],
  );
  check(
    "a list used elsewhere stays",
    /\nkept = /.test(withSoundAssumptions(gear("kept") + "\nkept = [$loose]\nuser = @Sum(kept)"))
      ? []
      : ["gone"],
  );
}

// ---------- Knobs that point away from their part ----------
{
  const leaf = (angle: number) =>
    `$l = 580\n$w = 250\nleaf = Mirror("vertical", 500, [Shape([[500, 790], [365, 790 - $w], [500, 790 - $l]], true, true)])\nlong = LengthHandle($l, 500, 790, 0, "Length")\nwidest = LengthHandle($w, 500, 790, ${angle}, "Widest point", 60, $l - 60)`;
  const down = `$h = 300\nbox = Rect(300, 500, 200, $h)\ntall = LengthHandle($h, 400, 500, 180, "Height")`;
  check("a knob off its part is turned round", [
    ...(withKnobsOnTheirPart(leaf(180)) === leaf(0) ? [] : [withKnobsOnTheirPart(leaf(180))]),
    ...(withKnobsOnTheirPart(leaf(0)) === leaf(0) ? [] : ["one that was right moved"]),
    ...(withKnobsOnTheirPart(down) === down ? [] : ["one Jig can't judge moved"]),
  ]);
  check(
    "no sample's knobs are turned",
    SAMPLE_TOOLS.filter((t) => withKnobsOnTheirPart(t.program) !== t.program).map((t) => t.prompt),
  );
}
// ---------- Knobs that move nothing ----------
for (const t of SAMPLE_TOOLS)
  check(`nothing dead in ${t.prompt}`, withoutDeadControls(t.program).dropped);
const deadKnob =
  sun.replace(/\[howMany, reach, coreSize\]/, "[howMany, reach, coreSize, spin]") +
  '\nspin = AngleHandle($spin, 500, 500, 200, "Spin")\n$spin = 0';
check(
  "a knob that moves nothing is removed",
  JSON.stringify(withoutDeadControls(deadKnob).dropped) === '["Spin"]' &&
    !/coreSize, spin/.test(withoutDeadControls(deadKnob).program)
    ? problems(withoutDeadControls(deadKnob).program).filter((f) => !/orphaned/.test(String(f)))
    : [withoutDeadControls(deadKnob)],
);
// The eye knob writes to plain numbers, and the hint tells the person to drag it.
const cat = `root = Reply(t)\nt = Tool("Cat", "Drag the head, and the eyes to move them.", [head, eyes], [size, eye], [fur], "Add")\n$r = 280\n$s = 110\n$fur = "#e8a35a"\nhead = Circle(500, 520, $r, $fur)\neyes = Mirror("vertical", 500, [Circle(500 - $s, 500, 40, "#222")])\nsize = RadiusHandle($r, 500, 520, "Head")\neye = PointHandle(380, 500, "Eye")\nfur = Swatches($fur, ["#e8a35a", "#b0b0b0"], "Fur")`;
const mended = withoutDeadControls(cat);
check(
  "a knob tied to plain numbers is removed, and the hint stops naming it",
  JSON.stringify(mended.dropped) === '["Eye"]' &&
    mended.program.includes('"You can shape: Head."') &&
    !/PointHandle/.test(mended.program)
    ? problems(mended.program)
    : [mended],
);
const rail = cat.replace("PointHandle(380, 500,", "PointHandle($s, 500 - $r * 0.4,");
check(
  "a knob that runs along a line is live",
  withoutDeadControls(rail).program === rail
    ? problems(rail).filter((x) => !String(x).includes("off the canvas"))
    : [withoutDeadControls(rail).dropped],
);
const clock = `root = Reply(t)\nt = Tool("T", "h", [a, b], [], [now], "Add")\n$h = 1\n$m = 2\n$s = 3\na = Bar(500, 500, $h, 200, 20)\nb = Bar(500, 500, $m, 300, 10)\nnow = FollowTime($h, $m, $s, "Now")`;
check(
  "removing the hour hand keeps the clock switch",
  liveControls(clock, [0])?.panel[0] === true ? [] : ["switch gone"],
);
check(
  "a knob behind a style switch is live",
  withoutDeadControls(clock).dropped.length === 0 &&
    withoutDeadControls(SAMPLE_TOOLS.find((t) => /Show\(/.test(t.program))?.program ?? clock)
      .dropped.length === 0
    ? []
    : ["dropped"],
);

// ---------- Geometry ----------
const moved = { x: 40, y: -10, scale: 1.5, rotate: 30, cx: 300, cy: 400 };
const [ax, ay] = placePoint(moved, 700, 100),
  [bx, by] = placePoint(repivot(moved, 620, 80), 700, 100);
check("a new pivot moves nothing", Math.hypot(ax - bx, ay - by) < 1e-6 ? [] : [[ax, ay, bx, by]]);
check(
  "a straight stroke keeps two points",
  simplify(
    [
      [0, 0],
      [5, 0.2],
      [10, 0],
    ],
    1,
  ).length === 2
    ? []
    : ["kept more"],
);
const arch: Pt[] = [
    [200, 500, 100, -300],
    [800, 500, 100, 300],
  ],
  split = insertPoint(arch, 0, { closed: false, smooth: false });
// The cubic through the arch at t = 0.25 must still be on the split curve, halfway along its first half.
const cubic = (p: number[], t: number) =>
  [0, 1].map(
    (k) =>
      (1 - t) ** 3 * p[k] +
      3 * (1 - t) ** 2 * t * p[k + 2] +
      3 * (1 - t) * t ** 2 * p[k + 4] +
      t ** 3 * p[k + 6],
  );
const curves = (d: string) => {
  const n = d.match(/-?[\d.]+/g)!.map(Number);
  return Array.from({ length: (n.length - 2) / 6 }, (_, i) => n.slice(i * 6, i * 6 + 8));
};
const [whole] = curves(shapePath(arch, false, false)),
  [half, rest] = curves(shapePath(split, false, false));
check(
  "a point added to a curve keeps the curve",
  [
    [cubic(whole, 0.25), cubic(half, 0.5)],
    [cubic(whole, 0.75), cubic(rest, 0.5)],
  ].filter(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5),
);
const trace = (corners: Pt[]) =>
  corners
    .slice(1)
    .flatMap((b, i) =>
      Array.from({ length: 30 }, (_, n) => [
        corners[i][0] + ((b[0] - corners[i][0]) * n) / 30,
        corners[i][1] + ((b[1] - corners[i][1]) * n) / 30,
      ]),
    );
const stroke = trace([
    [200, 500],
    [800, 500],
    [800, 600],
    [200, 600],
    [200, 505],
  ]),
  corners = markCorners(stroke, simplify(stroke, 4), 14, true).slice(0, -1);
const reach = curves(shapePath(corners, true, true)).flatMap((c) =>
  [0.25, 0.5, 0.75].map((t) => cubic(c, t)),
);
{
  // Half a leaf in a Mirror: one outline, the same on both sides, that bends from its very first point.
  const half = [
      [500, 790],
      [365, 540],
      [500, 210],
    ],
    fold = { across: false, at: 500 },
    joined = joinMirrored(half, true, fold),
    sides = curves(shapePath(joined, true, true)),
    flat = (c: number[]) => Math.abs(cubic(c, 0.5)[0] - (c[0] + c[6]) / 2);
  check("a mirrored half is known by its ends", [
    ...(isHalf(half, fold) ? [] : ["a half is not seen"]),
    ...(isHalf(half.slice(1), fold) ? ["one that only touches is"] : []),
  ]);
  check(
    "the two halves match",
    [
      [0, 3],
      [1, 2],
    ].filter(([a, b]) =>
      [0.2, 0.5, 0.8].some((t) => {
        const p = cubic(sides[a], t),
          q = cubic(sides[b], 1 - t);
        return Math.abs(1000 - p[0] - q[0]) > 0.01 || Math.abs(p[1] - q[1]) > 0.01;
      }),
    ),
  );
  check(
    "the first and last sides bend",
    sides.filter((c) => flat(c) < 15),
  );
  const heart = [
      [500, 370],
      [360, 250],
      [220, 300],
      [500, 790],
    ],
    looped = [heart[0], heart[2], heart[1], heart[0], heart[3]];
  check(
    "a half listed from the wrong end is turned round",
    shapePath(joinMirrored(looped, true, fold), true, true) ===
      shapePath(joinMirrored(heart, true, fold), true, true)
      ? []
      : [joinMirrored(looped, true, fold)],
  );
  const flat800 = [
    [500, 800],
    [400, 800],
    [350, 600],
    [500, 200],
  ];
  const under = curves(shapePath(joinMirrored(flat800, true, fold), true, true));
  check(
    "a flat base has no dent in the middle",
    [under[0], under.at(-1)!].filter((c) => c.filter((_, i) => i % 2).some((y) => y < 799.9)),
  );
  const line = pathLines(
    `$p = [[500, 1], [400, 2], [500, 3]]\na = Mirror("vertical", 500, [Shape($p, true, true)])`,
    "$p",
  )[0];
  check("the points of a half know the fold", line?.fold?.at === 500 ? [] : [line]);
}
check(
  "a pencilled box stays a box",
  reach.filter(([x, y]) => x < 194 || x > 806 || y < 494 || y > 606),
);
check(
  "a pen path knows its closing side",
  pathLines(drawnTool(DRAWINGS[4]), "$path1_pts")[0]?.kind.closed ? [] : [drawnTool(DRAWINGS[4])],
);
const styled = pathLines(
  `a = Show($s == "soft", [Shape($p, false, true)])\nsharp = Shape(@Concat($p, [[9, 9], [0, 9]]), true, false)\nb = Show($s == "sharp", [sharp])`,
  "$p",
);
check(
  "a path knows its style and the fixed points after it",
  JSON.stringify(styled.map((l) => [l.gate?.value, l.kind.smooth, l.after.length])) ===
    '[["soft",true,0],["sharp",false,2]]'
    ? []
    : styled,
);
const blob: Pt[] = [
    [500, 200],
    [800, 500],
    [500, 800],
    [200, 500],
  ],
  outline = (p: Pt[]) => curves(shapePath(p, true, true));
check(
  "a point added to a smooth shape keeps its outline",
  [cubic(outline(blob)[0], 0.25)].filter(([x, y]) => {
    const [a, b] = cubic(outline(insertPoint(blob, 0, { closed: true, smooth: true }))[0], 0.5);
    return Math.hypot(a - x, b - y) > 0.5;
  }),
);

// ---------- The Inside page ----------
const uncovered = (components: object, ...shown: object[]) =>
  Object.keys(components).filter((c) => !shown.some((s) => c in s));
check(
  "Inside shows every Jig component",
  uncovered(spec.components, STUDIO_DEMOS, STUDIO_NOTES, { Draw: 1 }),
);
check(
  "Inside shows every OpenUI component",
  uncovered(openuiSpec.components, OPENUI_DEMOS, OPENUI_NOTES),
);
for (const [name, program] of Object.entries(STUDIO_DEMOS))
  check(
    `Inside: ${name} works`,
    program.includes(`${name}(`) ? problems(program) : ["does not use it"],
  );
const openuiParser = createParser(openuiSpec.schema, openuiSpec.root);
for (const [name, program] of Object.entries(OPENUI_DEMOS)) {
  const { root, meta } = openuiParser.parse(program);
  check(
    `Inside: OpenUI ${name} works`,
    !root || !program.includes(`${name}(`)
      ? ["does not use it"]
      : [...meta.errors, ...meta.unresolved, ...meta.orphaned],
  );
}

// ---------- Reading a reply: the model's own answer, whatever is written around it ----------
{
  const MARK = "]]>openui:content?thesys=true\n",
    END = "\n]]>openui:end",
    own = [
      'root = Reply(tool, ["a stem"], "next")',
      'tool = Tool("Petals", "Drag the tip.", [petal], [tip], [], "Add petals")',
      "$len = 300",
      'petal = Ellipse(500, 500 - $len / 2, 60, $len / 2, "#d6249f")',
      'tip = LengthHandle($len, 500, 500, 0, "Length", 100, 450)',
    ].join("\n"),
    other =
      'root = Reply(Tool("Centre", "Drag the edge.", [Circle(500, 500, 60, "#f5c542")], [], [], "Add centre"))',
    broken = "root = Reply(tool)",
    note = "The open tool is a petal's ring, so I'll make a \"next\" one.\n\n";
  const reads = (name: string, reply: string, want: string) =>
    check(name, programIn(reply) === want ? [] : [programIn(reply)]);
  reads("a bare program", own, own);
  reads("a framed program", MARK + own + END, own);
  reads("a program in a code fence", `${MARK}\`\`\`openui-lang\n${own}\n\`\`\`${END}`, own);
  reads("notes with an apostrophe before the program", MARK + note + own + END, own);
  reads("a correction that isn't needed", MARK + note + own + "\n" + MARK + other + END, own);
  reads("a correction with no line break before it", MARK + own + MARK + other + END, own);
  reads(
    "a correction of an answer that can't be used",
    MARK + broken + "\n" + MARK + other + END,
    other,
  );
  reads(
    "a last try that is worse",
    MARK + broken + "\n" + MARK + other + "\n" + MARK + broken + END,
    other,
  );
  reads("only notes", MARK + note + END, "");
  check(
    "a reply is read the same however it is cut into chunks",
    Array.from({ length: own.length }, (_, i) =>
      programIn(MARK + note + own.slice(0, i + 1)),
    ).filter((p) => p && !own.startsWith(p) && !"root".startsWith(p)),
  );
  const progress = (name: string, reply: string, want: ReturnType<typeof progressOf>) =>
    check(
      name,
      JSON.stringify(progressOf(reply)) === JSON.stringify(want) ? [] : [progressOf(reply)],
    );
  progress("a reply still arriving", MARK + own, { answered: false, ended: false });
  progress("an answer being corrected", MARK + own + "\n" + MARK, { answered: true, ended: false });
  progress("a finished reply", MARK + own + END, { answered: true, ended: true });
  progress("a reply without a frame", own, { answered: false, ended: true });
}

// ---------- One part per reply: the examples teach it, so they keep to it ----------
const { promptOptions, ...library } = spec;
check(
  "one part at a time is the rule",
  promptOptions.additionalRules.some((r) => r.startsWith("ONE PART AT A TIME"))
    ? []
    : ["the rule is gone"],
);
check(
  "the examples make one part each",
  promptOptions.examples.filter((e) => uiOf(e)?.typeName === "Tool" && piecesOf(e).length !== 1),
);
const offeredIn = (parts: string, ...ideas: string[]) =>
  piecesInIdeas(
    `root = Reply(t)\nt = Tool("T", "h", [${parts}], [], [], "Add")\n${parts
      .split(", ")
      .map((p) => `${p} = Circle(1, 1, 1)`)
      .join("\n")}`,
    ideas,
  ).join();
check(
  "a part offered as next is not made already",
  (
    [
      ["head, ears", "ears", "two pointed ears on top", "a tail"],
      ["hourHand, minuteHand, hub", "", "the red second hand with its disc"],
      ["head, eyes, nose", "eyes,nose", "eyes and a nose"],
      ["tower, stripe", "", "a door at the base", "a lamp on the stripe"],
      ["ears, head", "", "two ears"],
      ["scoop, cone", "", "a second cone"],
      ["head, leftEar, rightEar", "leftEar,rightEar", "two pointed ears"],
      ["pot, spout", "spout", "a spout pouring tea"],
      ["trunk, leaf", "leaf", "some leaves"],
    ] as const
  ).filter(([parts, want, ...ideas]) => offeredIn(parts, ...ideas) !== want),
);
check(
  "an example moves on to the next part",
  promptOptions.examples.some((e) => /^root = Reply\([^\n]*"next"\)$/m.test(e))
    ? []
    : ["none does"],
);
check("the examples work", promptOptions.examples.flatMap(problems));

// ---------- Changes to steps already in the drawing ----------
{
  const step = (id: string, title: string, program: string, state = {}): Step => ({
    id,
    title,
    program: `root = Reply(t)\nt = Tool("${title}", "h", [a], [], [], "Add")\n${program}`,
    state,
  });
  const drawing = [
    step("sky", "Sky", `$sky = "#88bbee"\na = Backdrop($sky)`),
    step(
      "face",
      "Face",
      `$r = 440\n$paper = "#ffffff"\na = Circle(500, 500, $r, $paper, "#111111", 20)`,
    ),
    step(
      "hands",
      "Hands",
      `$c = "#111111"\n$w = 20\na = Bar(500, 500, 30, 300, $w, 0, 0, $c)\ntint = Swatches($c, ["#111111", "#c00000"], "Colour")`,
      { $w: 44 },
    ),
    step("dot", "Dot", `a = Circle(700, 300, 40, "#c00000")`),
  ];
  const boxes: Record<string, { x: number; y: number; w: number; h: number }> = {
    face: { x: 60, y: 60, w: 880, h: 880 },
    dot: { x: 660, y: 260, w: 80, h: 80 },
  };
  let made = 0;
  const run = (actions: string) => {
    const ui = uiOf(`root = Reply(e)\ne = Edit([${actions}])`);
    return applyEdit(
      drawing,
      (ui?.props.actions as unknown[]).filter(isElementNode),
      (n) => drawing[n - 1]?.id,
      (id) => boxes[id],
      () => `new${++made}`,
    );
  };
  const titles = (e: ReturnType<typeof run>) => e.steps.map((s) => s.title).join();
  const untouched = (e: ReturnType<typeof run>, ...changed: string[]) =>
    drawing.every((s) => changed.includes(s.title) || e.steps.includes(s));
  const same = (got: unknown, want: unknown) =>
    JSON.stringify(got) === JSON.stringify(want) ? [] : [got];

  const set = run('Values([2], {r: 300, paper: "#000000", nothing: 4})');
  check(
    "Values changes only values the step has",
    same(set.steps[1].state, { $r: 300, $paper: "#000000" }),
  );
  check("Values leaves the other steps alone", untouched(set, "Face") ? [] : [set]);
  check(
    "a changed step is drawn again",
    set.steps[1].id !== "face" && set.now.get("face") === set.steps[1].id ? [] : [set],
  );
  check("Values ignores a value of the wrong kind", same(run('Values([2], {r: "big"})').did, []));
  check(
    "Values keeps what the person set",
    same(run('Values([3], {c: "#c00000"})').steps[2].state, { $w: 44, $c: "#c00000" }),
  );

  const red = run('Recolour([2, 3], "#111111", "#FF0000")');
  check(
    "Recolour reaches a colour written in place",
    red.steps[1].program.includes('"#FF0000", 20') ? [] : [red.steps[1]],
  );
  check(
    "Recolour reaches a value, and keeps the swatches",
    red.steps[2].state.$c === "#FF0000" && red.steps[2].program.includes('["#111111", "#c00000"]')
      ? []
      : [red.steps[2]],
  );
  check("Recolour stays inside the steps named", untouched(red, "Face", "Hands") ? [] : [red]);

  const smaller = run("Move([2, 4], 0, 0, 0.5)");
  const [cx, cy] = placePoint(smaller.steps[1].place!, 500, 500);
  check(
    "steps resize together about their shared centre",
    same([cx, cy, smaller.steps[1].place!.scale], [500, 500, 0.5]),
  );
  check("a background never moves", same(run("Move([1], 50, 0)").did, []));
  check("Delete", same(titles(run("Delete([2, 4])")), "Sky,Hands"));
  check("Delete without steps does nothing", same(run("Delete()").steps.length, 4));
  check("a step that doesn't exist is ignored", same(run("Delete([9])").did, []));
  check(
    "Order to the back stays above the background",
    same(titles(run('Order([4], "back")')), "Sky,Dot,Face,Hands"),
  );
  check(
    "Order below another step",
    same(titles(run('Order([3], "below", 2)')), "Sky,Hands,Face,Dot"),
  );
  check(
    "Order above another step",
    same(titles(run('Order([2], "above", 3)')), "Sky,Hands,Face,Dot"),
  );
  check(
    "Copy lands beside the original",
    same(
      [titles(run("Copy([4], 100, 0)")), run("Copy([4], 100, 0)").steps[4].place!.x],
      ["Sky,Face,Hands,Dot,Dot", 100],
    ),
  );
  check(
    "actions follow a step through earlier changes",
    same(run("Values([2], {r: 300}), Move([2], 10, 0), Delete([4])").did, [
      "Changed Face.",
      "Moved Face.",
      "Deleted Dot.",
    ]),
  );
}

// A recording goes to Google whole, and comes back as words or as Google's own message. Nothing is really sent.
async function checkVoice() {
  const same = (got: unknown, want: unknown) =>
    JSON.stringify(got) === JSON.stringify(want) ? [] : [got];
  const send = (type: string, body = "sound") =>
    hear(new Request("http://jig", { method: "POST", headers: { "content-type": type }, body }));
  const google = globalThis.fetch;
  let sent: { model?: string; store?: boolean; input?: { data: string; mime_type: string }[] } = {};
  const answers = (status: number, body: unknown) => {
    globalThis.fetch = async (_, init) => {
      sent = JSON.parse(String(init?.body));
      return Response.json(body, { status });
    };
  };
  delete process.env.GEMINI_API_KEY;
  check("no Google key says so", same((await send("audio/webm")).status, 503));
  process.env.GEMINI_API_KEY = "stand-in";
  check("only a recording is taken", same((await send("text/plain")).status, 415));
  answers(200, {
    steps: [
      { type: "thought", content: [{ type: "text", text: "no" }] },
      { type: "model_output", content: [{ type: "text", text: "make it red" }] },
    ],
  });
  const reply = await send("audio/webm;codecs=opus");
  check("the words come back", same(await reply.json(), { text: "make it red" }));
  check(
    "the recording is sent whole, and not stored",
    same(
      [sent.store, sent.input?.[0].mime_type, atob(sent.input?.[0].data ?? "")],
      [false, "audio/webm", "sound"],
    ),
  );
  await send("audio/mp4");
  check(
    "Safari's recording is named as Google names it",
    same(sent.input?.[0].mime_type, "audio/m4a"),
  );
  answers(429, { error: { message: "Quota exceeded" } });
  const refused = await send("audio/webm");
  check(
    "a refusal keeps Google's message",
    same([refused.status, await refused.json()], [429, { error: { message: "Quota exceeded" } }]),
  );
  globalThis.fetch = google;
}

void checkVoice().then(() => {
  const { length } = generateSystemPrompt({ cloud: true, library, promptOptions });
  console.log(
    `${passed} checks passed${failed ? `, ${failed} failed` : ""}. The system prompt is ${length} characters.`,
  );
  process.exit(failed ? 1 : 0);
});
