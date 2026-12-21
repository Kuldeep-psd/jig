"use client";

import { library as openuiLibrary, ThemeProvider } from "@openuidev/intelligent-ui-library";
import { Renderer } from "@openuidev/react-lang";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { bounds, HOME, type CanvasSize } from "@/lib/studio/geometry";
import { library, StudioContext, type StudioHost } from "@/lib/studio/library";
import { JIG_DARK } from "@/lib/studio/look";
import { drawnTool, type DrawKind } from "@/lib/studio/program";
import { SAMPLE_TOOLS } from "@/lib/studio/samples";

import { DRAW_TOOLS, DrawLayer, type DrawControl } from "../draw";
import { BaseSheet } from "./base";
import { OPENUI_DEMOS, OPENUI_NOTES, STUDIO_DEMOS, STUDIO_NOTES } from "./demos";

type Entry = { name: string; signature: string; description?: string };
export type Catalog = { groups: { name: string; components: Entry[] }[]; functions: Entry[] };
type State = Record<string, unknown>;
const count = (c: Catalog) => c.groups.reduce((n, g) => n + g.components.length, 0);

/** Mounts its children only once they are near the screen: the page holds some eighty live programs. */
function Near({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el || near) return;
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), {
      rootMargin: "600px",
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [el, near]);
  return (
    <div ref={setEl} className="in-live">
      {near && children}
    </div>
  );
}

/** The program as it now stands: each $variable shows the value it was just dragged to. */
const current = (program: string, state: State) =>
  program.split("\n").map((line) => {
    const name = line.match(/^(\$\w+) = /)?.[1],
      value = name ? state[name] : undefined;
    if (value !== undefined) return `${name} = ${JSON.stringify(value)}`;
    return line.replace(
      /Canvas\((\d+), (\d+)\)/,
      (_, w, h) => `Canvas(${state["canvas.w"] ?? w}, ${state["canvas.h"] ?? h})`,
    );
  });

/** A canvas running one Jig program. The panel is the tool's card: all of it, only its controls, or nothing. */
function LiveCanvas({
  program,
  streaming = false,
  card = "controls",
  onState,
}: {
  program: string;
  streaming?: boolean;
  card?: "full" | "controls";
  onState?: (s: State) => void;
}) {
  const [tool, setTool] = useState<{ key: number; program: string; state: State } | null>(null); // an option that was picked
  const [preview, setPreview] = useState<SVGGElement | null>(null);
  const [handles, setHandles] = useState<SVGGElement | null>(null);
  const [options, setOptions] = useState<HTMLDivElement | null>(null);
  const [canvas, setCanvas] = useState<CanvasSize>(HOME);
  const [trial, setTrial] = useState<{ size: CanvasSize; view: CanvasSize } | null>(null);
  const [width, setWidth] = useState(300);
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  const [round, setRound] = useState(0);
  const [said, setSaid] = useState("");
  const state = useRef<State>({});
  useEffect(() => {
    if (!svg) return;
    const seen = new ResizeObserver(([e]) => {
      if (e.contentRect.width) setWidth(e.contentRect.width);
    });
    seen.observe(svg);
    return () => seen.disconnect();
  }, [svg]);
  const sizing = useCallback(
    (size: CanvasSize | null, dragging = false) =>
      setTrial(
        (was) =>
          size && {
            size,
            view: dragging && was ? was.view : { w: size.w * 1.25, h: size.h * 1.25 },
          },
      ),
    [],
  );
  const shown = tool?.program ?? program,
    canvasBox = bounds(trial?.size ?? canvas),
    view = bounds(trial?.view ?? canvas);
  const comparing = /=\s*Compare\(/.test(shown) && !tool;
  const restart = (note: string) => {
    setTool(null);
    setTrial(null);
    setRound((n) => n + 1);
    state.current = {};
    onState?.({});
    setSaid(note);
  };
  const host: StudioHost = {
    previewLayer: preview,
    handleLayer: streaming ? null : handles,
    compareLayer: options,
    canvas: trial?.size ?? canvas,
    program: shown,
    streaming,
    busy: "Arriving…",
    unit: (0.65 * Math.max(view.w, view.h)) / width,
    editing: false,
    state: {},
    drawingMarkup: () => "",
    sizing,
    apply: () => setSaid("In the studio, this adds it to the drawing as a step."),
    cancel: () => restart(""),
    resize: (size) => {
      setCanvas(size);
      setSaid(`The canvas is now ${size.w} × ${size.h}.`);
    },
    pick: (p, s) => {
      setTool({ key: round + 1, program: p, state: s });
      setSaid("Picked. It is now an ordinary tool: drag its knobs.");
    },
  };
  return (
    <div className={`in-stage is-${card}`}>
      <svg
        ref={setSvg}
        className="in-board"
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        style={{ display: comparing ? "none" : undefined }}
        role="img"
        aria-label="Live example"
      >
        <rect
          x={canvasBox.x}
          y={canvasBox.y}
          width={canvasBox.w}
          height={canvasBox.h}
          fill="#fff"
        />
        <g ref={setPreview} />
        <g ref={setHandles} className="st-handles" />
      </svg>
      <div ref={setOptions} className="in-options" />
      <StudioContext.Provider value={host}>
        <ThemeProvider mode="dark" darkTheme={JIG_DARK}>
          <div className="in-card">
            <Renderer
              key={`${tool?.key ?? 0}.${round}`}
              response={shown}
              library={library}
              initialState={tool?.state}
              isStreaming={streaming}
              onStateUpdate={(s) => {
                state.current = { ...state.current, ...s };
                onState?.(state.current);
              }}
            />
          </div>
        </ThemeProvider>
      </StudioContext.Provider>
      {(said || tool) && (
        <p className="in-said" role="status">
          {said}{" "}
          {tool && (
            <button type="button" onClick={() => restart("")}>
              Back to the options
            </button>
          )}
        </p>
      )}
    </div>
  );
}

/** Draw hands over one of the drawing tools; what is drawn becomes a program like the model's. */
function DrawDemo() {
  const [kind, setKind] = useState<DrawKind | null>(null); // none at first: a drawing tool takes the keyboard when it opens
  const [program, setProgram] = useState<string | null>(null);
  const control = useRef<DrawControl>(null);
  return (
    <div className="in-stage">
      {program ? (
        <LiveCanvas program={program} />
      ) : (
        <div className="in-board in-drawing">
          {kind && (
            <DrawLayer
              key={kind}
              control={control}
              kind={kind}
              viewBox="0 0 1000 1000"
              unit={(0.65 * 1000) / 300}
              k={1}
              onDone={(d) => setProgram(drawnTool(d, 1))}
              onCancel={() => setKind(null)}
            />
          )}
          <p>{kind ? `Draw here with the ${kind}` : "Pick a drawing tool, then draw here"}</p>
        </div>
      )}
      <div className="in-kinds">
        {DRAW_TOOLS.map((t) => (
          <button
            key={t.kind}
            type="button"
            aria-pressed={!program && kind === t.kind}
            onClick={() => {
              setKind(t.kind);
              setProgram(null);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Long unions of shapes say little; the names are in the list. */
const brief = (signature: string) =>
  signature.replace(/\((?:\w+ \| ){5,}\w+\)\[\]/g, (m) =>
    m.includes("Circle")
      ? m.includes("Handle")
        ? "(shapes and handles)[]"
        : "shapes[]"
      : "handles[]",
  );

function Component({ entry, set }: { entry: Entry; set: "studio" | "openui" }) {
  const { name, signature, description } = entry;
  const program = set === "studio" ? STUDIO_DEMOS[name] : OPENUI_DEMOS[name],
    note = set === "studio" ? STUDIO_NOTES[name] : OPENUI_NOTES[name];
  const [state, setState] = useState<State>({});
  const [said, setSaid] = useState("");
  const whole = ["Tool", "Compare", "Canvas"].includes(name);
  // For a single part the Reply and Tool around it are only wrapping.
  const lines =
    program &&
    current(program, state).filter(
      (l) => set === "openui" || whole || !/^(?:root|tool) = /.test(l),
    );
  return (
    <section className="in-row" id={`${set}-${name}`} aria-label={name}>
      {name === "Draw" && set === "studio" ? (
        <Near>
          <DrawDemo />
        </Near>
      ) : !program ? (
        <p className="in-note">{note}</p>
      ) : set === "studio" ? (
        <Near>
          <LiveCanvas program={program} card={whole ? "full" : "controls"} onState={setState} />
        </Near>
      ) : (
        <Near>
          <div className="in-openui">
            <ThemeProvider mode="light">
              <Renderer
                response={program}
                library={openuiLibrary}
                onStateUpdate={(s) => setState((was) => ({ ...was, ...s }))}
                onAction={(e) =>
                  setSaid(
                    `Sends this to the assistant: “${(e.params as { message?: string } | undefined)?.message ?? e.type}”`,
                  )
                }
              />
            </ThemeProvider>
          </div>
          {said && (
            <p className="in-said" role="status">
              {said}
            </p>
          )}
        </Near>
      )}
      <div className="in-words">
        <h4>{name}</h4>
        <p>{description}</p>
        {lines && (
          <pre className="in-code" tabIndex={0} aria-label={`${name} example`}>
            {lines.map((l, i) => (
              <span
                key={i}
                data-value={l.startsWith("$") || undefined}
                data-own={l.includes(`${name}(`) || undefined}
              >
                {l}
                {"\n"}
              </span>
            ))}
          </pre>
        )}
        <details>
          <summary>What it accepts</summary>
          <code className="in-signature">{brief(signature)}</code>
        </details>
      </div>
    </section>
  );
}

// ---------- How it works ----------
const REPLAY = SAMPLE_TOOLS.find((t) => t.prompt === "A sunburst")!;
const STAGES: [RegExp, string][] = [
  [/Tool\("/, "The tool's name and its pieces come first, so the panel can open straight away."],
  [
    /^\$/m,
    "Then the values the person will be able to change, each starting at a sensible number.",
  ],
  [/^\w+ = (?:Radial|Circle)\(.*\n/m, "Each shape is drawn as soon as its line is complete."],
  [/Handle\(.*\n/, "Knobs and controls come last, tied to those values."],
];
function Replay() {
  const full = REPLAY.program,
    [at, setAt] = useState(full.length),
    [playing, setPlaying] = useState(false),
    [state, setState] = useState<State>({});
  const running = playing && at < full.length;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setAt((n) => Math.min(full.length, n + 6)), 30);
    return () => clearInterval(timer);
  }, [running, full]);
  const ended = at >= full.length,
    text = full.slice(0, at);
  const stage = ended ? STAGES.length : STAGES.findLastIndex(([seen]) => seen.test(text));
  const go = (n: number) => {
    setAt(n);
    setState({});
  };
  return (
    <div className="in-replay">
      <div className="in-words">
        <div className="in-play">
          <button
            type="button"
            onClick={() => {
              if (running) return setPlaying(false);
              if (ended) go(0);
              setPlaying(true);
            }}
          >
            {running ? "Pause" : ended ? "Play the reply" : "Continue"}
          </button>
          <input
            type="range"
            min={0}
            max={full.length}
            value={at}
            aria-label="How much of the reply has arrived"
            onChange={(e) => {
              setPlaying(false);
              go(Number(e.target.value));
            }}
          />
        </div>
        <pre className="in-code" tabIndex={0} aria-label="The reply, in OpenUI Lang">
          {(ended ? current(full, state) : text.split("\n")).map((l, i) => (
            <span key={i} data-value={l.startsWith("$") || undefined}>
              {l}
              {"\n"}
            </span>
          ))}
        </pre>
      </div>
      <LiveCanvas
        key={ended ? "whole" : "arriving"}
        program={ended ? full : text}
        streaming={!ended}
        onState={ended ? setState : undefined}
      />
      <ul className="in-stages">
        {STAGES.map(([, words], i) => (
          <li key={i} data-on={i === stage || undefined}>
            {words}
          </li>
        ))}
        <li data-on={ended || undefined}>
          Now it is yours. Drag a knob: only the numbers in the program change, and the model is not
          asked again.
        </li>
      </ul>
    </div>
  );
}

const FILES = [
  ["src/lib/studio/library.tsx", "The component library, and the rules the model follows"],
  [
    "src/app/api/studio/route.ts",
    "Sends a request to the model through OpenUI Gateway and streams the reply back",
  ],
  ["src/app/studio/studio.tsx", "The studio: steps, undo, selection and requests"],
  ["src/app/studio/zoom.ts", "Going into one piece of a step and back out, and zooming"],
  ["src/app/studio/draw.tsx", "The drawing tools, and the frame that resizes and turns a step"],
  ["src/app/studio/select.tsx", "Dragging a box to select several steps"],
  ["src/app/studio/voice.ts", "Speaking instead of typing"],
  ["src/lib/studio/program.ts", "Reads and extends programs as text: adding or taking out pieces"],
  ["src/lib/studio/actions.ts", "Carries out changes to steps that are already in the drawing"],
  ["src/lib/studio/geometry.ts", "Curves, placement and canvas sizes"],
  [
    "src/generated/studio-spec.json",
    "The library written out for the model, made by npm run generate",
  ],
  ["scripts/check-studio.ts", "Checks every sample tool, and every example on this page"],
];

// ---------- What it can do ----------
const ABILITIES: [string, string][] = [
  [
    "Make a step",
    "Ask for anything. You get the first step of it, with the knobs and colours it needs, and ideas for the steps after it under Next.",
  ],
  [
    "Change the open step",
    "Ask again while it is open (“thinner”, “another colour”). Values you set by hand are kept unless the change is about them.",
  ],
  [
    "Change a step you finished",
    "Name it (“make the face blue”) while anything else is open. Its own step opens again with the change, and the rest stays as it was.",
  ],
  [
    "Change the whole drawing",
    "“Night colours”, “move everything up”, “put the moon behind the hills”, “remove the numerals”. One undo takes it all back.",
  ],
  [
    "Ask when it isn't clear",
    "If a request could go either way, Jig says what it did and offers the other reading, or asks before doing anything.",
  ],
  [
    "Move on to the next step",
    "Ask for something else, or click an idea under Next. The open step is kept, and the new one gets its own tool.",
  ],
  [
    "Compare versions",
    "Ask for options, and 2 to 4 of them appear on your own drawing. Pick one and it stays editable.",
  ],
  [
    "Speak instead of typing",
    "It starts on the first pause and adjusts as you add more. Works in browsers with speech recognition, such as Chrome and Safari.",
  ],
  [
    "Draw by hand",
    "Pen, pencil, rectangle, ellipse, line and text. What you draw becomes a tool too, so it gets knobs and can be changed by asking.",
  ],
  [
    "Go into a piece",
    "When a step has several pieces, such as a hand and its hub, or one you drew into it, they are listed with its controls. Go into one to see only its knobs, take it out or put it back.",
  ],
  [
    "Type exact values",
    "They are all in the panel, with the step's position under them. Click a knob to find its own.",
  ],
  [
    "Select several steps",
    "Drag a box on empty canvas, or Shift-click. Then move, resize, turn, duplicate or delete them together.",
  ],
  [
    "Reopen any step",
    "Each step keeps the tool that made it, so you can go back and drag it again.",
  ],
  [
    "Change the canvas",
    "Any size from 100 to 4000 on a side, by ratio, by number or by dragging an edge.",
  ],
  ["Undo everything", "Every change can be undone and redone, including tools you discarded."],
  ["Export", "Saves the drawing as an SVG file."],
];
const LIMITS = [
  "The drawing lives in the open tab: it survives a reload, but closing the tab loses it.",
  "One request can change the shape of one step. Colours, values, position and order can change on many at once.",
  "Fills are flat colours: no gradients or pictures.",
  "It can't open existing SVG files or images.",
  "A request can be up to 2,000 characters long.",
];
const KEYS: [string, string][] = [
  ...DRAW_TOOLS.map((t): [string, string] => [t.key, t.label]),
  ["Enter", "Finish a path, or place a shape in the middle"],
  ["Esc", "Put down the drawing tool, close the open step, or clear the selection"],
  ["⌘G", "Group the selection. ⇧⌘G takes the group apart"],
  ["Delete", "Delete the open step or the selection"],
  ["⌘Z", "Undo"],
  ["⇧⌘Z", "Redo"],
  ["Shift-click", "Select several steps"],
];

const PLAIN: Record<string, string> = {
  Reply: "Kinds of reply",
  "Changes to the drawing": "Changes to the drawing",
  "Shapes (preview)": "Shapes",
  "Handles (on the canvas)": "Knobs",
  Panel: "Panel controls",
};
const ABOUT: Record<string, string> = {
  Reply: "What a request can come back as. The model picks one of these and fills it in.",
  "Changes to the drawing":
    "What a request can do to steps that are already there. Code carries these out, so a step that isn't named can't change.",
  "Shapes (preview)": "What the tool draws. They read the tool's values, so they move as you drag.",
  "Handles (on the canvas)":
    "Each handle puts one or more knobs on the drawing. Dragging a knob writes a value.",
  Panel: "For what can't be dragged on the drawing, such as colour and line width.",
};

type Props = { studio: Catalog; openui: Catalog; rules: string[]; prompt: string; model: string };
export default function Inside({ studio, openui, rules, prompt, model }: Props) {
  const shared = useMemo(
    () =>
      ["Slider", "SegmentedControl"].filter((n) =>
        openui.groups.some((g) => g.components.some((c) => c.name === n)),
      ),
    [openui],
  );
  const own = count(studio) - shared.length;
  const toc = (set: "studio" | "openui", c: Catalog) =>
    c.groups.map((g) => (
      <details key={g.name} open={set === "studio"}>
        <summary>{PLAIN[g.name] ?? g.name}</summary>
        <ul>
          {g.components.map(({ name }) => (
            <li key={name}>
              <a href={`#${set}-${name}`}>{name}</a>
            </li>
          ))}
        </ul>
      </details>
    ));
  return (
    <div className="in-root">
      <nav className="in-nav" aria-label="On this page">
        <Link href="/studio" className="in-back">
          Open the studio
        </Link>
        <a href="#how">How it works</a>
        <a href="#can">What it can do</a>
        <a href="#base">The base</a>
        <a href="#components">Jig components</a>
        {toc("studio", studio)}
        <a href="#openui">OpenUI components</a>
        {toc("openui", openui)}
        <a href="#model">What the model is told</a>
      </nav>
      <main className="in-main">
        <header>
          <h1>Inside Jig</h1>
          <p>
            You ask for something, and the model builds the tool to make it. It does that by putting
            together the components on this page. Almost everything here is running, so try dragging
            it.
          </p>
        </header>

        <section id="how">
          <h2>How it works</h2>
          <ol className="in-steps">
            <li>
              <b>You ask.</b> By typing, by speaking or by picking an idea.
            </li>
            <li>
              <b>The studio sends the request</b> with the canvas size, every step drawn so far, and
              the open tool if there is one.
            </li>
            <li>
              <b>{model} writes a short program</b> in OpenUI Lang, using only the components below.
              It is called through OpenUI Gateway, which checks the program against the library and
              fixes mistakes on the way.
            </li>
            <li>
              <b>The program is drawn while it arrives.</b> Play one below to see it happen.
            </li>
            <li>
              <b>You make it with the tool.</b> Dragging changes values in the page, without asking
              the model again.
            </li>
            <li>
              <b>Add keeps it as a step:</b> the program plus your values. That is why any step can
              be reopened, or changed by asking.
            </li>
          </ol>
          <h3>A reply, line by line</h3>
          <p>This is the sample reply for “{REPLAY.prompt}”, slowed down.</p>
          <Replay />
          <h3>Where things live</h3>
          <dl className="in-files">
            {FILES.map(([file, does]) => (
              <div key={file}>
                <dt>
                  <code>{file}</code>
                </dt>
                <dd>{does}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="can">
          <h2>What it can do</h2>
          <dl className="in-can">
            {ABILITIES.map(([name, words]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{words}</dd>
              </div>
            ))}
          </dl>
          <h3>What it can&apos;t do yet</h3>
          <ul className="in-limits">
            {LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <h3>Keys</h3>
          <dl className="in-keys">
            {KEYS.map(([key, does]) => (
              <div key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{does}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="base">
          <h2>The base</h2>
          <p>
            Everything in the interface is made of these five things. The model never chooses a
            size, a colour or a corner for the interface, so whatever it puts together already
            belongs.
          </p>
          <BaseSheet />
        </section>

        <section id="components">
          <h2>Jig components</h2>
          <p>
            {count(studio)} components: {own} made for Jig, plus {shared.join(" and ")} from OpenUI.
            The words under each name are exactly what the model reads when it chooses one. Drag a
            knob and watch the number change in the program beside it.
          </p>
          {studio.groups.map((g) => (
            <div key={g.name}>
              <h3>{PLAIN[g.name] ?? g.name}</h3>
              {ABOUT[g.name] && <p>{ABOUT[g.name]}</p>}
              {g.components.map((c) => (
                <Component key={c.name} entry={c} set="studio" />
              ))}
            </div>
          ))}
        </section>

        <section id="openui">
          <h2>OpenUI components</h2>
          <p>
            The {count(openui)} components that come with OpenUI. Jig takes two of them,{" "}
            {shared.join(" and ")}. Its shapes and handles are its own.
          </p>
          {openui.groups.map((g) => (
            <div key={g.name}>
              <h3>{g.name}</h3>
              {g.components.map((c) => (
                <Component key={c.name} entry={c} set="openui" />
              ))}
            </div>
          ))}
        </section>

        <section id="model">
          <h2>What the model is told</h2>
          <p>
            With every request the model gets one long set of instructions,{" "}
            {prompt.length.toLocaleString("en")} characters, made from the Jig library: how to write
            OpenUI Lang, every component and function, the rules below, and a few examples.
          </p>
          <details>
            <summary>{rules.length} rules</summary>
            <ol className="in-rules">
              {rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ol>
          </details>
          <details>
            <summary>{studio.functions.length} functions it can use in a program</summary>
            <dl className="in-files">
              {studio.functions.map((f) => (
                <div key={f.name}>
                  <dt>
                    <code>@{f.signature}</code>
                  </dt>
                  <dd>{f.description}</dd>
                </div>
              ))}
            </dl>
          </details>
          <details>
            <summary>The full system prompt, word for word</summary>
            <pre className="in-code in-prompt" tabIndex={0}>
              {prompt}
            </pre>
          </details>
        </section>
      </main>
    </div>
  );
}
