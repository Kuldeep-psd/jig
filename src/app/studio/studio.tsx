"use client";

import { ThemeProvider } from "@openuidev/intelligent-ui-library";
import { createParser, parseMessage, Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";

import { bounds, HOME, placeTransform, placeWithin, repivot, type Board, type Place } from "@/lib/studio/geometry";
import { Header } from "@/lib/studio/bar";
import { library, PARTS_OFF, StudioContext, toBoard, TOOL_HERE, type Detail, type StudioHost } from "@/lib/studio/library";
import { addToTool, drawnTool, handOf, isBackground, isUsable, keepDrawn, named, partsOf, titleOf, withLedger, withoutOffered, withoutParts, type Drawing, type DrawKind } from "@/lib/studio/program";
import { offerFor, type Answers, type DecideState, type Offer } from "@/lib/studio/decide";
import { SAMPLE_TOOLS, sampleFor } from "@/lib/studio/samples";
import { Glyph, Icon, ICONS, JIG_DARK, KNOB, Mark, PipFace } from "@/lib/studio/look";
import { STREAM_ERROR } from "@/lib/studio/stream";
import { govern } from "@/lib/studio/check";

import { DRAW_TOOLS, DrawLayer, Frame, useListeners, useOutline, type DrawControl } from "./draw";
import { Field, type FieldPhase } from "./field";
import { Pip, type Lead, type PipMode } from "./pip";
import { linesOf, measured, SelectionCard, touches, useGroupBox, type Box } from "./select";
import { useQuickWrite, useQuickWriteLabel } from "./quickwrite";
import { sameWords, useVoice } from "./voice";

type State = Record<string, unknown>;
type Layer = { id: string; title: string; program: string; state: State; place?: Place };
type Active = { key: number; program: string; state: State; editing: number | null; place?: Place; /** Brought back by undoing a discard, so redo discards it again. */ discarded?: boolean };
/** Everything undo goes back through. */
type Doc = { layers: Layer[]; board: Board };
/** One step back inside the open tool; follow says whether its clock was running. */
type Snap = Pick<Active, "program" | "state" | "place"> & { follow?: boolean };
/** A request in flight. Refining keeps the open tool on screen until its replacement is whole. */
type Job = { text: string; refine: boolean };
type Base = Omit<Active, "key" | "discarded"> & Snap;
/** An open tool that was put away, with its own steps and the drawing it was put away from. */
type Dropped = { tool: Base; past: Snap[]; future: Snap[]; doc: Doc; by: "undo" | "discard"; discarded?: boolean };

/** A press on the artboard: on empty canvas it draws a box to select with, on a part it moves that part, or all that are selected. */
type Press = { id: number; at: readonly [number, number]; from: [number, number]; ids: string[] | null; moved: boolean; lines: [string, ReturnType<typeof linesOf>][] };
const OPEN = "open"; // stands for the open tool in a selection, until it is saved

const noop = () => {};
const discards = (all: Dropped[]) => all.filter((d) => d.by === "discard");
// Gateway replies are marked messages, and its error correction appends fixed versions as later
// content sections: parseMessage keeps the last one. Then drop a code fence if the model wrote one.
const clean = (text: string, streaming = false) => {
  const body = parseMessage(text, { streaming }).content;
  return (body.match(/```[\w-]*\n([\s\S]*?)(?:```|$)/)?.[1] ?? body).trim();
};
let nextKey = 1;

const parser = createParser(library.toJSONSchema(), library.root);
type Parsed = { stateDeclarations?: Record<string, unknown>; root?: { props?: { ui?: { typeName?: string; props?: Record<string, unknown> }; next?: unknown; step?: unknown } } };
const uiOf = (program: string) => (parser.parse(program) as unknown as Parsed).root?.props?.ui;
const STARTS_FOLLOWING = /FollowTime\([^\n]*true\s*\)/;

// What has really arrived so far, read from the program itself.
const HAS_CARD = /[=(]\s*(?:Tool|Compare)\(\s*"[^"]+"\s*,\s*"[^"]+"/;
const HAS_SHAPE = /\b(?:Circle|Ellipse|Rect|Backdrop|Along|Line|Path|Text|Bar|Shape|Group|Cut|Radial|RadialLabels|Mirror|Repeat)\([^\n]*\n/;
const HAS_KNOB = /\b\w+Handle\([^\n]*\n/;
function stageOf(job: Job, program: string) {
  if (job.refine) return "Reworking it";
  if (/[=(]\s*Canvas\(/.test(program)) return "Sizing the canvas";
  if (!HAS_CARD.test(program)) return "Working out your tool";
  if (/[=(]\s*Compare\(/.test(program)) return "Setting out the options";
  if (!HAS_SHAPE.test(program)) return "Setting up the card";
  return HAS_KNOB.test(program) ? "Placing the knobs" : "Drawing the shapes";
}
// The part that just arrived, in words: "Drawing rays", "Placing the core knob". Names like c1 say nothing, so those fall back.
const SHAPE_TYPE = /^(?:Circle|Ellipse|Rect|Backdrop|Along|Line|Path|Text|Bar|Shape|Group|Cut|Radial|RadialLabels|Mirror|Repeat)$/;
function partOf(program: string) {
  const lines = program.slice(0, program.lastIndexOf("\n")).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const [, name, type] = /^\s*(\w+)\s*=\s*(\w+)\(/.exec(lines[i]) ?? [];
    if (!type) continue;
    if (type.endsWith("Handle")) { const label = /"([^"]+)"/.exec(lines[i])?.[1]; return label ? `Placing the ${label.toLowerCase()} knob` : undefined; }
    if (SHAPE_TYPE.test(type)) return name.length >= 3 && !/\d/.test(name) ? `Drawing ${name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase()}` : undefined;
  }
}
/** "3 shapes", "1 knob": complete lines only, so the count never runs ahead of what is drawn. */
function counted(program: string, what: "shape" | "knob") {
  const done = program.slice(0, program.lastIndexOf("\n"));
  const n = what === "knob" ? (done.match(/\b\w+Handle\(/g) ?? []).length : done.split("\n").filter((l) => SHAPE_TYPE.test(/^\s*\w+\s*=\s*(\w+)\(/.exec(l)?.[1] ?? "")).length;
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}
const STAGE_MODE: Record<string, PipMode> = { "Working out your tool": "wait", "Setting up the card": "card", "Drawing the shapes": "draw", "Placing the knobs": "knobs", "Setting out the options": "options", "Sizing the canvas": "canvas", "Reworking it": "rework" };
const STEPS = ["Working out your tool", "Drawing the shapes", "Placing the knobs", "Ready to drag"];
const stillMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const isTool = (program: string) => uiOf(program)?.typeName === "Tool";
/** Where the reply says the person could go next. */
/** The reply says it makes another part: its first line as soon as that is in, and, however it was written, the whole once it parses. */
const isNextPart = (program: string) => /^\s*root\s*=\s*Reply\([^\n]*,\s*"next"\s*\)/m.test(program) || (parser.parse(program) as unknown as Parsed).root?.props?.step === "next";
const ideasOf = (program: string) => { const n = (parser.parse(program) as unknown as Parsed).root?.props?.next; return Array.isArray(n) ? n.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 3) : []; };
const defaults = (program: string) => (parser.parse(program) as unknown as Parsed).stateDeclarations ?? {};
// When the model revises a tool, keep what the person set, except values whose default the model changed on purpose.
// Parts they removed are left out of what the model is sent, so one in its reply is one they asked to have back.
function carryOver(oldProgram: string, newProgram: string, state: State) {
  const before = defaults(oldProgram), after = defaults(newProgram);
  return Object.fromEntries(Object.entries(state).filter(([k]) => k in after && JSON.stringify(before[k]) === JSON.stringify(after[k])));
}
/** A tool as the model should see it: { program, removed?, state }. */
function asSent(program: string, { [PARTS_OFF]: off, ...state }: State) {
  return { ...withoutParts(program, (off as { value?: unknown } | undefined)?.value ?? off), state }; // the renderer stores it as { value }
}

const edges = (b: Board) => { const { x, y, w, h } = bounds(b); return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h }; };

export default function Studio() {
  const [history, setHistory] = useState<{ past: Doc[]; doc: Doc; future: Doc[] }>({ past: [], doc: { layers: [], board: HOME }, future: [] });
  const { layers, board } = history.doc;
  const [toolPast, setToolPast] = useState<Snap[]>([]);
  const [toolFuture, setToolFuture] = useState<Snap[]>([]);
  const lastEdit = useRef(0);
  const [active, setActive] = useState<Active | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  /** How the last job ended, while Pip shows it: handing over the knobs, a small jig, a stop or an error. */
  const [after, setAfter] = useState<"tour" | "done" | "stopped" | "oops" | null>(null);
  const settle = useCallback(() => setAfter(null), []);
  /** Somewhere to go next: the reply's ideas, and Jev's "did you mean" when it reads the request the other way. */
  const [ideasFor, setIdeas] = useState<{ key: number; list: string[] } | null>(null);
  const [offer, setOffer] = useState<(Offer & { text: string; base: Base | null; /** The layer it moved on from. */ from?: string; key: number }) | null>(null);
  const queued = useRef<{ text: string; base: Base | null; asChange?: boolean } | null>(null);
  const [askedAgain, setAskedAgain] = useState(0);
  const askAgain = (q: { text: string; base: Base | null; asChange?: boolean }) => { queued.current = q; setAskedAgain((n) => n + 1); };
  const lead = useRef<Lead>({ x: 0.5, y: 1, lead: "field" });
  const streaming = job !== null;
  const [prompt, setPrompt] = useState("");
  const [status, setStatusText] = useState("");
  const [failed, setFailed] = useState(false); // the status is an error, shown as it came
  const setStatus = (text: string, error = false) => { setStatusText(text); setFailed(error); };
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  const [trial, setTrial] = useState<{ size: Board; view: Board } | null>(null); // a canvas size being tried out
  const [drawing, setDrawing] = useState<{ kind: DrawKind; into: boolean } | null>(null);
  const [drawOpen, setDrawOpen] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [previewG, setPreviewG] = useState<SVGGElement | null>(null);
  const [handleG, setHandleG] = useState<SVGGElement | null>(null);
  const [slots, setSlots] = useState<Record<string, SVGGElement | null>>({});
  const [compareEl, setCompareEl] = useState<HTMLDivElement | null>(null);
  const artRef = useRef<SVGGElement>(null);
  const liveState = useRef<State>({});
  const abort = useRef<AbortController | null>(null);
  const follow = useRef<boolean | undefined>(undefined);
  const ticking = useRef(false);
  const jobEnded = useRef(0);
  const [dropped, setDropped] = useState<Dropped[]>([]); // undo brings back a discarded tool, redo an undone one
  const grab = useRef<{ id: number; x: number; y: number; place: Place; moved: boolean } | null>(null); // the step being dragged
  const press = useRef<"new" | "noted" | null>(null); // the pointer held down, and whether its change has been noted
  const [picked, setPicked] = useState<string[]>([]); // the steps selected together
  const [box, setBox] = useState<(Box & { hits: string[] }) | null>(null); // being dragged out to select with
  const [moving, setMoving] = useState<{ ids: string[]; place: Place } | null>(null); // steps on their way somewhere, saved on release
  const [grip, setGrip] = useState(0); // a new one makes the selection's frame forget a drag
  const pressed = useRef<Press | null>(null);
  const dragged = useRef(false); // the click that ends a drag opens nothing
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  // Overview, then into a part, then its details. Looking is not a change: none of it is saved, exported or undone.
  const [part, setPart] = useState<string | null>(null);
  const [near, setNear] = useState<{ view: Box; away: number[]; of: string } | null>(null); // the view of that part, once measured
  const [detail, setDetail] = useState<Detail>(undefined);
  const tap = useRef<{ part: string | null; at: [number, number] } | null>(null);
  const tagRef = useRef<HTMLSpanElement>(null);
  const go = (to: string | null) => {
    // The button that removes a part goes with it: hand its focus to the tool's name.
    if (document.activeElement?.closest(".ts-out")) cardRef.current?.querySelector<HTMLElement>(".ts-card-title button")?.focus({ preventScroll: true });
    setPart(to); setDetail(undefined); setArranging(false); if (!to) setNear(null);
  };
  /** Puts the details away, and the focus they held back on the button that opens them. */
  const opener = useRef<Element | null>(null);
  const show = (d: Detail) => { if (d) opener.current = document.activeElement; setDetail(d); };
  const shut = () => {
    if (document.activeElement?.closest(".ts-details, .ts-more")) {
      const back = opener.current?.isConnected && opener.current.closest(".ts-bar") ? (opener.current as HTMLElement) : cardRef.current?.querySelector<HTMLElement>(".ts-bar .ts-actions [aria-expanded]");
      back?.focus({ preventScroll: true });
    }
    setArranging(false);
    setDetail(detail === "more" || arranging ? undefined : null);
  };
  const drawControl = useRef<DrawControl>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  // The drawing as plain markup for option previews: no focus stops, roles or labels from the live layers.
  const snapshot = useCallback(() => {
    if (!artRef.current) return "";
    const copy = artRef.current.cloneNode(true) as SVGGElement;
    copy.querySelector(".st-preview")?.replaceWith(document.createComment(TOOL_HERE)); // each option shows its own version there
    copy.querySelectorAll("[data-layer]").forEach((el) => ["tabindex", "role", "aria-label", "class"].forEach((a) => el.removeAttribute(a)));
    return copy.innerHTML.replace(/\b(id="|url\((?:&quot;|")?#)/g, "$1copy-"); // the originals are hidden, and a hidden mask hides what it cuts
  }, []);

  const onSlot = useCallback((id: string, el: SVGGElement | null) => setSlots((prev) => (prev[id] === el ? prev : { ...prev, [id]: el })), []);

  function open(program: string, state: State, editing: number | null, place?: Place) {
    liveState.current = state;
    lastEdit.current = 0; // typing right after opening is a change of its own
    setActive({ key: nextKey++, program, state, editing, place });
    setToolPast([]);
    setToolFuture([]);
    go(null);
    setPicked([]);
  }
  function commit(next: Partial<Doc>) {
    setHistory((h) => ({ past: [...h.past.slice(-99), h.doc], doc: { ...h.doc, ...next }, future: [] }));
    setDropped(discards); // like the rest of redo, an undone tool is gone once something new is done
  }

  const openTool = (): Base | null => active && { program: active.program, state: { ...active.state, ...liveState.current }, editing: active.editing, place: active.place, follow: follow.current };
  /** Call before a change to the open tool: the moment undo returns to. */
  function note(snap = openTool()) {
    if (!snap) return;
    setToolPast((p) => [...p.slice(-99), snap]);
    setToolFuture([]);
    setActive((a) => (a?.discarded ? { ...a, discarded: false } : a));
  }
  /** The same tool, showing other values or parts. */
  function reopen({ program, state, place, follow: following }: Snap) {
    liveState.current = state;
    follow.current = following;
    lastEdit.current = 0;
    const key = nextKey++, was = active?.key;
    setActive((a) => a && { ...a, key, program, state, place });
    // The same part, so what could come next and what was offered still stand.
    setIdeas((f) => (f && f.key === was ? { ...f, key } : f));
    setOffer((o) => (o && o.key === was ? { ...o, key } : o));
    if (part && !partsOf(program).includes(part)) go(null);
    else if (program !== active?.program) setDetail(undefined); // another program can have other knobs in the same places
  }
  /** One drag is one step back, however long it pauses; typing is one until it rests. */
  function noteEdit() {
    const t = Date.now();
    if (press.current ? press.current === "new" : t - lastEdit.current > 500) note();
    if (press.current) press.current = "noted";
    lastEdit.current = t;
  }
  function track(state: State) {
    if (!ticking.current) noteEdit(); // the clock moving its hands is not an edit
    liveState.current = state;
  }
  useEffect(() => {
    const down = () => { press.current = "new"; lastEdit.current = 0; }, up = (e: PointerEvent) => { press.current = null; if (grab.current?.id === e.pointerId) grab.current = null; };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", up, true); };
  }, []);
  /** The steps with the open tool's work saved, so moving on to something else never loses it. */
  function settled(now = openTool()): Layer[] {
    // With options open, the work to keep is the tool they were made from.
    const tool = now && (isTool(now.program) ? now : toolPast.findLast((s) => isTool(s.program)));
    if (!now || !tool) return layers;
    const { program, state, place } = tool, { editing } = now, was = editing == null ? null : layers[editing];
    if (was && JSON.stringify([was.program, was.state, was.place]) === JSON.stringify([program, state, place])) return layers;
    // A fresh id remounts the layer's renderer, so it picks up the new values.
    const layer: Layer = { id: `l${nextKey++}`, title: String(uiOf(program)?.props?.title ?? "Step"), program, state, place };
    return was ? layers.map((l, i) => (i === editing ? layer : l)) : isBackground(program) ? [layer, ...layers] : [...layers, layer];
  }
  function save() {
    const next = settled();
    if (next !== layers) commit({ layers: next });
    return next;
  }

  // An unfinished pen path is kept before anything else happens, which then runs on the drawing as it now is.
  type Acts = { openStep: typeof openStep; openCanvas: () => void; toggle: (i: number) => void; pickUp: typeof pickUp; ask: (text: string, base?: Base | null) => void; listen: () => void; apply: () => void; close: () => void; remove: () => void; duplicate: () => void; reorder: typeof reorder };
  const acts = useRef<Acts>(null);
  function kept(next?: (now: Acts) => void) {
    if (!drawControl.current?.finish()) return false;
    if (acts.current) next?.(acts.current);
    return true;
  }
  const putDown = () => { if (!kept()) setDrawing(null); };
  /** The same for what happens to the open tool: only a path being drawn into it goes with it. */
  function joining(next: (now: Acts) => void) {
    if (!drawing?.into) return false;
    if (kept(next)) return true;
    setDrawing(null);
    return false;
  }

  function undo() {
    if (streaming) return;
    if (drawing) return drawControl.current?.undo();
    setStatus("");
    const now = openTool();
    if (now && toolPast.length) {
      setToolFuture((f) => [now, ...f]);
      setToolPast((p) => p.slice(0, -1));
      return reopen(toolPast[toolPast.length - 1]);
    }
    setActive(null);
    if (sizing) return;
    // The open tool leaves with the edits already taken back in it, for redo.
    if (now && (now.editing == null || toolFuture.length)) putAway({ tool: now, past: [], future: toolFuture, doc: history.doc, by: "undo", discarded: active?.discarded });
    if (now && now.editing == null) return; // the step before a tool not yet added is not having asked
    const back = lastDropped("discard");
    if (back) return restore(back);
    if (history.past.length) setHistory(({ past, doc, future }) => ({ past: past.slice(0, -1), doc: past[past.length - 1], future: [doc, ...future] }));
  }
  const putAway = (d: Dropped) => setDropped((all) => [...all.slice(-49), d]);
  const lastDropped = (by: Dropped["by"], doc = history.doc) => dropped.findLast((d) => d.by === by && d.doc === doc);
  function restore(d: Dropped) {
    const { tool, past, future } = d;
    open(tool.program, tool.state, tool.editing, tool.place);
    if (d.discarded || d.by === "discard") setActive((a) => a && { ...a, discarded: true });
    follow.current = tool.follow;
    setToolPast(past);
    setToolFuture(future);
    setDropped((all) => all.filter((x) => x !== d));
  }
  // A step that is open but unchanged does not stand in the way of redo.
  const canRedo = !!(active && (toolFuture.length || active.discarded)) || ((!active || (active.editing != null && !toolPast.length)) && !!(lastDropped("undo") || history.future.length));
  function redo() {
    if (streaming || drawing || !canRedo) return;
    const now = openTool();
    setStatus("");
    if (now && toolFuture.length) {
      setToolPast((p) => [...p, now]);
      setToolFuture((f) => f.slice(1));
      return reopen(toolFuture[0]);
    }
    setActive(null);
    if (now && active?.discarded) return putAway({ tool: now, past: toolPast, future: [], doc: history.doc, by: "discard" });
    const undone = lastDropped("undo");
    if (undone) return restore(undone);
    const [next] = history.future, step = dropped.findLast((d) => d.by === "undo" && d.doc === next && d.tool.editing != null);
    setHistory(({ past, doc, future }) => ({ past: [...past, doc], doc: next, future: future.slice(1) }));
    if (step) restore(step); // it was open, with edits still to redo
  }

  // ---------- Canvas size ----------
  const sizing = !!active && /=\s*Canvas\(/.test(active.program);
  const trySize = useCallback((size: Board | null, dragging = false) => setTrial((was) => {
    if (!size) return null;
    // The view holds still while an edge is dragged, so the edge stays under the pointer.
    return { size, view: dragging && was ? was.view : { w: size.w * 1.25, h: size.h * 1.25 } };
  }), []);
  function openCanvas(size = board) {
    if (kept((now) => now.openCanvas())) return;
    save();
    setDrawing(null);
    open(`root = Reply(size)\nsize = Canvas(${size.w}, ${size.h})`, {}, null);
    setStatus("");
  }
  function resize(size: Board) {
    if (size.w !== board.w || size.h !== board.h) commit({ board: size });
    setActive(null);
    setTrial(null);
  }
  /** Moving on to something else keeps the size being tried out; only Cancel and undo drop it. */
  const keepSize = () => { if (sizing && trial) resize(trial.size); };
  const paper = bounds(trial?.size ?? board), whole = bounds(trial?.view ?? board), inside = active && !drawing && !arranging ? part : null;
  const view = inside && near ? near.view : whole;
  const viewBox = `${view.x} ${view.y} ${view.w} ${view.h}`;
  // Guides of a close-up stop just past where it is cut off. Where it ends with the canvas, a knob can be further out, as in the overview.
  const cut = `inset(${[view.y - whole.y, whole.x + whole.w - view.x - view.w, whole.y + whole.h - view.y - view.h, view.x - whole.x].map((d) => (d > 0.5 ? "-24px" : "-100vmax")).join(" ")})`;
  const [boardWidth, setBoardWidth] = useState(650);
  useEffect(() => {
    if (!svg) return;
    const seen = new ResizeObserver(([e]) => { if (e.contentRect.width) setBoardWidth(e.contentRect.width); });
    seen.observe(svg);
    return () => seen.disconnect();
  }, [svg]);
  const unit = (0.65 * view.w) / boardWidth; // knobs keep one size on screen

  // ---------- Going into a part ----------
  /** Measures the part and its knobs where they are now, and frames them in the canvas's own shape. */
  function fit(onlyIfLost = false) {
    if (!inside) return;
    const el = previewG?.querySelector<SVGGElement>(`[data-part="${CSS.escape(inside)}"]`), box = el && measured([{ el, place: active?.place }]);
    const frame = svg?.parentElement;
    if (!svg || !box) { if (frame) delete frame.dataset.flying; return; }
    const all = [...(handleG?.querySelectorAll<SVGGElement>("[data-handle]") ?? [])].map((h) => ({ i: Number(h.dataset.handle), own: !!h.dataset.own, at: [...h.querySelectorAll(".ts-hit")].map((k) => { const b = k.getBoundingClientRect(); return toBoard(svg, { clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 }); }) }));
    const own = all.filter((h) => h.own), mine = own.length ? own : all, at = mine.flatMap((h) => h.at);
    const within = (b: Box, [x, y]: readonly [number, number], m: number) => x > b.x + b.w * m && x < b.x + b.w * (1 - m) && y > b.y + b.h * m && y < b.y + b.h * (1 - m);
    if (onlyIfLost && near && at.every((p) => within(near.view, p, 0.02))) return;
    const xs = [box.x, box.x + box.w, ...at.map((p) => p[0])], ys = [box.y, box.y + box.h, ...at.map((p) => p[1])];
    const x0 = Math.max(whole.x, Math.min(...xs)), x1 = Math.min(whole.x + whole.w, Math.max(...xs)), y0 = Math.max(whole.y, Math.min(...ys)), y1 = Math.min(whole.y + whole.h, Math.max(...ys));
    // Room round it, never closer than eight times, and never past the canvas.
    const w = Math.min(whole.w, Math.max(whole.w / 8, 1.4 * Math.max(x1 - x0, ((y1 - y0) * whole.w) / whole.h))), h = (w * whole.h) / whole.w;
    const to = { x: Math.min(whole.x + whole.w - w, Math.max(whole.x, (x0 + x1 - w) / 2)), y: Math.min(whole.y + whole.h - h, Math.max(whole.y, (y0 + y1 - h) / 2)), w, h };
    if (frame && [to.x, to.y, to.w].join() === [view.x, view.y, view.w].join()) delete frame.dataset.flying; // already there
    setNear({ view: to, away: all.filter((h) => !mine.includes(h) && !h.at.some((p) => within(to, p, 0))).map((h) => h.i), of: inside });
  }
  const fitNow = useRef(fit);
  useLayoutEffect(() => { fitNow.current = fit; }); // before the next frame, or a check still due would use the view they just left
  // A frame later: the part's own knobs have to be on the art before they can be measured. They stay hidden until the view arrives.
  useLayoutEffect(() => {
    if (!inside || !svg?.parentElement) return;
    const frame = svg.parentElement;
    frame.dataset.flying = "";
    const f = requestAnimationFrame(() => fitNow.current());
    return () => { cancelAnimationFrame(f); delete frame.dataset.flying; };
  }, [inside, active?.key, svg]);
  // Let go of a knob that has left the view, and the view catches up with it.
  useEffect(() => {
    const up = () => requestAnimationFrame(() => fitNow.current(true));
    window.addEventListener("pointerup", up);
    window.addEventListener("change", up); // a typed value can send it off just as far
    return () => { window.removeEventListener("pointerup", up); window.removeEventListener("change", up); };
  }, []);
  // The view flies rather than jumps, so it is always clear where the part is.
  const flown = useRef({ box: view, near });
  useLayoutEffect(() => {
    const frame = svg?.parentElement, was = flown.current, to = { x: view.x, y: view.y, w: view.w, h: view.h };
    const layers = () => frame?.querySelectorAll<SVGSVGElement>(":scope > svg") ?? [];
    const put = (b: Box) => { flown.current.box = b; layers().forEach((l) => l.setAttribute("viewBox", `${b.x} ${b.y} ${b.w} ${b.h}`)); };
    flown.current = { box: was.box, near };
    if (!frame || was.near === near || stillMotion() || ([0, 1, 2, 3] as const).every((i) => Math.abs([to.x - was.box.x, to.y - was.box.y, to.w - was.box.w, to.h - was.box.h][i]) < 0.5)) { put(to); if (frame && was.near !== near) delete frame.dataset.flying; return; }
    const from = was.box, t0 = performance.now();
    let f = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 380), q = 1 - (1 - k) ** 3, mix = (a: number, b: number) => a + (b - a) * q;
      put({ x: mix(from.x, to.x), y: mix(from.y, to.y), w: mix(from.w, to.w), h: mix(from.h, to.h) });
      if (k < 1) f = requestAnimationFrame(step); else { delete frame.dataset.flying; setLanded((n) => n + 1); }
    };
    frame.dataset.flying = "";
    put(from);
    f = requestAnimationFrame(step);
    return () => cancelAnimationFrame(f);
  }, [near, svg, view.x, view.y, view.w, view.h]);
  const [, setLanded] = useState(0); // what stands beside a knob is placed again once the view is still

  // ---------- Drawing by hand ----------
  function pickUp(kind: DrawKind, into = false) {
    if (streaming || kept((now) => now.pickUp(kind, into))) return;
    const openIsTool = !!active && isTool(active.program);
    svg?.scrollIntoView({ block: "nearest" }); // on a phone the card may have pushed the artboard away
    setDrawOpen(true);
    go(null);
    setPicked([]);
    setStatus("");
    // From the card it joins that tool. Otherwise it is a step of its own, unless a tool not yet added is open.
    setDrawing({ kind, into: openIsTool && (into || active.editing == null) });
    if (active && !openIsTool) { keepSize(); save(); setActive(null); }
  }
  const drawInto = drawing?.into ? active?.place : undefined;
  const drawScale = Math.min(board.w, board.h) / 1000 / (drawInto?.scale ?? 1); // strokes and type sized to the canvas
  function drawn(d: Drawing) {
    const into = drawing?.into && openTool(), joined = into && addToTool(into.program, d, drawScale);
    flushSync(() => {
      setDrawing(null);
      if (into && joined) {
        note(into);
        reopen({ ...into, program: joined });
      } else {
        const saved = save(), program = drawnTool(d, drawScale);
        commit({ layers: [...saved, { id: `l${nextKey++}`, title: titleOf(d.kind), program, state: {}, place: drawInto }] });
        follow.current = undefined;
        open(program, {}, saved.length, drawInto);
      }
    });
    if (d.kind === "text") { flushSync(() => { if (joined) go(partsOf(joined).at(-1) ?? null); setDetail("all"); }); const boxes = cardRef.current?.querySelectorAll<HTMLInputElement>(".ts-text input"); boxes?.[boxes.length - 1]?.select(); }
  }

  // ---------- Moving the whole step ----------
  const outline = useOutline(arranging ? previewG : null);
  const placed = outline && repivot(active?.place, outline.x + outline.w / 2, outline.y + outline.h / 2);
  const setPlace = (place: Place) => setActive((a) => a && { ...a, place });
  const typedPlace = (place: Place) => { noteEdit(); setPlace(place); };
  const several = () => (previewG?.querySelectorAll("[data-part]").length ?? 0) > 1; // parts on show, not every part there is
  useListeners(previewG, {
    pointerdown: (e: PointerEvent) => {
      tap.current = e.button ? null : { part: (e.target as Element).closest("[data-part]")?.getAttribute("data-part") ?? null, at: [e.clientX, e.clientY] };
      if (e.button || grab.current || !svg || !previewG || streaming || (e.target as Element).closest("[data-backdrop]")) return; // a background stays at the edges
      const [x, y] = toBoard(svg, e), b = previewG.getBBox();
      grab.current = { id: e.pointerId, x, y, place: repivot(active?.place, b.x + b.width / 2, b.y + b.height / 2), moved: false };
      previewG.setPointerCapture(e.pointerId);
    },
    pointermove: (e: PointerEvent) => {
      const g = grab.current;
      const over = !e.buttons && e.pointerType === "mouse" && !streaming && several() ? (e.target as Element).closest("[data-part]") : null, tag = tagRef.current;
      if (tag) {
        tag.textContent = over && over.getAttribute("data-part") !== inside ? over.getAttribute("data-name") : "";
        const s = stage?.getBoundingClientRect();
        if (s) tag.style.translate = `${e.clientX - s.left + 14}px ${e.clientY - s.top + 16}px`;
      }
      if (!g || g.id !== e.pointerId || !svg || inside) return; // inside a part, only its knobs move
      const [x, y] = toBoard(svg, e), dx = x - g.x, dy = y - g.y;
      if (!g.moved) { if (Math.hypot(dx, dy) < 6 * unit) return; g.moved = true; note(); }
      setPlace({ ...g.place, x: Math.round(g.place.x + dx), y: Math.round(g.place.y + dy) });
    },
    pointerleave: () => { if (tagRef.current) tagRef.current.textContent = ""; },
    // A click goes into the part; on the part they are in, or the only one, it opens the details. The second of a double click would land on whatever the view has moved there.
    click: (e: MouseEvent) => {
      const t = tap.current;
      tap.current = null;
      if (!t?.part || streaming || drawing || arranging || comparing || e.shiftKey || e.detail > 1 || Math.hypot(e.clientX - t.at[0], e.clientY - t.at[1]) > 5) return;
      if (tagRef.current) tagRef.current.textContent = "";
      if (t.part === inside || !several()) setDetail((d) => (d === "all" ? null : "all"));
      else go(t.part);
    },
  });
  function reorder(by: 1 | -1) {
    const i = active?.editing;
    if (i == null) return;
    if (joining((now) => now.reorder(by))) return;
    const ls = [...save()];
    [ls[i], ls[i + by]] = [ls[i + by], ls[i]];
    commit({ layers: ls });
    open(ls[i + by].program, ls[i + by].state, i + by, ls[i + by].place);
    setArranging(true);
  }
  function duplicate() {
    const i = active?.editing;
    if (i == null) return;
    if (joining((now) => now.duplicate())) return;
    const by = (40 * Math.min(board.w, board.h)) / 1000;
    const ls = save(), { program, state, title } = ls[i], from = ls[i].place ?? placed ?? repivot(undefined, 500, 500);
    const copy: Layer = { id: `l${nextKey++}`, title, program, state, place: { ...from, x: from.x + by, y: from.y + by } };
    commit({ layers: [...ls, copy] });
    open(program, state, ls.length, copy.place);
    setArranging(true);
  }

  // ---------- Several steps at once ----------
  const group = useMemo(() => {
    const now = active || drawing || streaming ? [] : layers.filter((l) => picked.includes(l.id));
    return now.length > 1 ? now : []; // undo can take back all but one
  }, [active, drawing, streaming, layers, picked]);
  const movable = useMemo(() => group.filter((l) => !isBackground(l.program)).map((l) => ({ el: slots[l.id] ?? null, place: l.place })), [group, slots]);
  const some = group.length > 0;
  useEffect(() => (some ? () => setMoving(null) : undefined), [some]); // a drag cut short by a shortcut leaves nothing behind
  const groupBox = useGroupBox(movable);
  const still = groupBox && repivot(undefined, groupBox.x + groupBox.w / 2, groupBox.y + groupBox.h / 2);
  /** Saves the open tool and closes it. Gives the steps as they now are, and which of them it was. */
  function putBack() {
    const ls = save(), was = active?.editing != null ? ls[active.editing] : ls.find((l) => !layers.includes(l));
    setActive(null);
    return { ls, was: active ? was?.id : undefined };
  }
  function select(ids: string[], ls = layers) {
    const one = ids.length === 1 ? ls.findIndex((l) => l.id === ids[0]) : -1;
    if (one >= 0) return open(ls[one].program, ls[one].state, one, ls[one].place); // a single part is its tool, ready to change
    setPicked(ids);
    setStatus("");
  }
  /** Shift-click: adds a step to the selection, or takes it out. */
  function toggle(i: number) {
    if (kept((now) => now.toggle(i)) || active?.editing === i) return;
    keepSize();
    setDrawing(null);
    follow.current = false;
    const { id } = layers[i], { ls, was } = putBack(), now = was ? [was] : group.map((l) => l.id);
    select(now.includes(id) ? now.filter((x) => x !== id) : [...now, id], ls);
  }
  /** Backgrounds stay at the canvas edges, so they are never moved with the rest. */
  const moved = (ls: Layer[], ids: string[], place: Place) => ls.map((l) => (ids.includes(l.id) && !isBackground(l.program) ? { ...l, place: placeWithin(place, l.place) } : l));
  function moveGroup(place: Place | undefined = moving?.place) {
    setMoving(null);
    if (place) commit({ layers: moved(layers, group.map((l) => l.id), place) });
  }
  function duplicateGroup() {
    if (!movable.length) return;
    const by = (40 * Math.min(board.w, board.h)) / 1000, across = { ...repivot(undefined, 500, 500), x: by, y: by };
    const copies = group.filter((l) => !isBackground(l.program)).map((l) => ({ ...l, id: `l${nextKey++}`, place: placeWithin(across, l.place) })); // a second background would cover everything
    const ls = [...layers, ...copies];
    commit({ layers: ls });
    select(copies.map((l) => l.id), ls);
  }
  function removeGroup() {
    commit({ layers: layers.filter((l) => !group.includes(l)) });
    setStatus(`Deleted ${group.length}. Undo brings them back.`);
  }
  function letGo() {
    pressed.current = null;
    setBox(null);
    setMoving(null);
    setGrip((n) => n + 1); // a corner of the frame still held lets go too
  }
  /** The selection's card takes the focus with it when it closes: hand it to a step first. */
  const focusStep = (l: Layer | undefined) => { if (l) stepsRef.current?.querySelectorAll<HTMLElement>("button.st-step")[layers.indexOf(l)]?.focus({ preventScroll: true }); };
  const carried = ([ax, ay]: readonly [number, number], e: PointerEvent): Place => { const [x, y] = toBoard(svg!, e); return { ...(still ?? repivot(undefined, 500, 500)), x: Math.round(x - ax), y: Math.round(y - ay) }; };
  const boxed = (p: Press, e: PointerEvent) => {
    const [x, y] = toBoard(svg!, e), [ax, ay] = p.at, b = { x: Math.min(x, ax), y: Math.min(y, ay), w: Math.abs(x - ax), h: Math.abs(y - ay) };
    return { ...b, hits: [...new Set([...(!e.shiftKey ? [] : active ? [OPEN] : group.map((l) => l.id)), ...p.lines.flatMap(([id, lines]) => (touches(lines, b) ? [id] : []))])] };
  };
  useListeners(stage, {
    pointerdown: (e: PointerEvent) => {
      const el = e.target as Element, id = el.closest("[data-layer]")?.getAttribute("data-layer"), now = group.map((l) => l.id);
      // A background is canvas to draw a box on, not a part to drag.
      const part = layers.find((l) => l.id === id && !el.closest("[data-backdrop]") && (now.includes(l.id) || !isBackground(l.program)))?.id;
      if (pressed.current) return; // a second finger
      if (svg?.parentElement?.hasAttribute("data-flying")) return; // what they are reaching for is still on its way
      dragged.current = false;
      if (e.button || !svg || streaming || drawing || sizing || comparing || el.closest(".st-card-wrap, .st-over") || (!part && el.closest(".st-preview") && !el.closest("[data-backdrop]"))) return;
      if (e.pointerType === "touch" && !el.closest(".st-board")) return; // a finger beside the artboard scrolls
      pressed.current = { id: e.pointerId, at: toBoard(svg, e), from: [e.clientX, e.clientY], ids: part ? (now.includes(part) ? now : [part]) : null, moved: false, lines: [] };
    },
    pointermove: (e: PointerEvent) => {
      const p = pressed.current;
      if (!p || p.id !== e.pointerId || !svg || !stage) return;
      if (!e.buttons) return letGo(); // let go of outside the window
      if (!p.moved) {
        if (inside) return; // no box to select with from in there
        if (Math.hypot(e.clientX - p.from[0], e.clientY - p.from[1]) < (e.pointerType === "touch" ? 10 : 4)) return; // a finger is never quite still
        p.moved = dragged.current = true;
        stage.setPointerCapture(e.pointerId);
        const openTool = active && previewG && !isBackground(active.program) ? [[OPEN, previewG] as const] : [];
        if (!p.ids) p.lines = [...openTool, ...layers.flatMap((l, i) => { const g = slots[l.id]; return g && active?.editing !== i && !isBackground(l.program) ? [[l.id, g] as const] : []; })].map(([id, g]) => [id, linesOf(g, svg)]);
      }
      if (p.ids) return setMoving({ ids: p.ids, place: carried(p.at, e) });
      setBox(boxed(p, e));
    },
    pointerup: (e: PointerEvent) => {
      const p = pressed.current;
      if (!p || p.id !== e.pointerId) return;
      letGo();
      if (!p.moved) {
        if (p.ids || e.shiftKey) return;
        // On empty canvas: first the details close, then the view goes back out.
        if (!(e.target as Element).closest(".st-preview")) { if (detail) shut(); else if (inside) go(null); }
        return setPicked([]);
      }
      if (p.ids) {
        // From where it was let go: the last move may not have been drawn yet.
        const place = carried(p.at, e), { ls } = putBack(), next = moved(ls, p.ids, place);
        commit({ layers: next });
        return p.ids.length > 1 ? undefined : select(p.ids, next);
      }
      const { hits } = boxed(p, e);
      if (hits.length === 1 && hits[0] === OPEN) return;
      if (!hits.length) return setPicked([]);
      const { ls, was } = putBack();
      follow.current = false;
      select(hits.flatMap((id) => (id !== OPEN ? [id] : was ? [was] : [])), ls);
    },
    pointercancel: (e: PointerEvent) => { if (pressed.current?.id === e.pointerId) letGo(); },
  });

  // Voice: each pause starts the request with the words so far; more words restart it with the longer sentence.
  // What they are changing is settled by the first words, so a restart never builds on its own half-made tool.
  const spoken = useRef<{ sent: string; base: Base | null }>({ sent: "", base: null });
  const speak = (text: string) => {
    if (sameWords(text, spoken.current.sent)) return;
    if (!spoken.current.sent) spoken.current.base = openTool();
    spoken.current.sent = text;
    ask(text, spoken.current.base);
  };
  const voice = useVoice({
    onText: setPrompt,
    onPause: speak,
    onEnd: (text) => { speak(text); setPrompt(""); },
    onError: (message) => { setPrompt(""); setStatus(message, true); },
  });
  function listen() {
    if (kept((now) => now.listen())) return;
    if (voice.listening) return voice.stop();
    spoken.current = { sent: "", base: null };
    setPrompt("");
    setStatus("");
    voice.start();
  }
  const { listening, cancel: cancelVoice } = voice;
  // Claude's quick write types into the box; what it types is asked for at once, as if Enter were pressed.
  const askBox = useRef<HTMLInputElement>(null);
  const quickKey = useQuickWriteLabel();
  const quick = useQuickWrite(askBox, (text) => { setPrompt(""); void ask(text); }, !streaming && !listening);
  // A knob on the art and its row in the card light up together, so either one shows where the other is.
  useEffect(() => {
    let on = "";
    const light = (e: Event) => {
      const id = (e.target as Element | null)?.closest?.("[data-knob]")?.getAttribute("data-knob") ?? "";
      if (id === on) return;
      document.querySelectorAll(".is-linked").forEach((el) => el.classList.remove("is-linked"));
      on = id;
      if (id) document.querySelectorAll(`[data-knob="${CSS.escape(id)}"]`).forEach((el) => el.classList.add("is-linked"));
    };
    document.addEventListener("pointerover", light);
    document.addEventListener("focusin", light);
    return () => { document.removeEventListener("pointerover", light); document.removeEventListener("focusin", light); };
  }, []);

  const refining = job?.refine ?? false;
  const comparing = !!active && uiOf(active.program)?.typeName === "Compare";
  /** The tool the open options were made from, as a place in toolPast. */
  const origin = comparing ? toolPast.findLastIndex((s) => isTool(s.program)) : -1;
  /** A new part that never came: back to the one it was moving on from, or to nothing open. */
  const movedFrom = useRef<Base | null>(null);
  const stepBack = () => { const b = movedFrom.current; movedFrom.current = null; if (b) open(b.program, b.state, b.editing, b.place); else setActive(null); };
  /** Stop, Discard, Back and Escape. Nothing here loses work: a saved step keeps its edits, and undo brings a discarded tool back. */
  function close() {
    // Stop and Discard share a spot: a click meant for Stop must not close the tool just after the job ends.
    if (!streaming && Date.now() - jobEnded.current < 600) return;
    if (streaming) jobEnded.current = Date.now();
    cancelVoice();
    abort.current?.abort();
    setJob(null);
    if (streaming) { setPrompt(""); setAfter("stopped"); if (!refining) stepBack(); return; }
    if (joining((now) => now.close())) return;
    const tool = openTool();
    if (origin >= 0) {
      if (tool) setToolFuture((f) => [tool, ...f]);
      setToolPast(toolPast.slice(0, origin));
      return reopen(toolPast[origin]);
    }
    if (active?.editing != null) save();
    else if (tool && !sizing) { setDropped(discards); putAway({ tool, past: toolPast, future: toolFuture, doc: history.doc, by: "discard" }); setStatus("Discarded. Undo brings it back."); }
    setActive(null);
  }
  const making = job ? stageOf(job, active?.program ?? "") : "";
  /** What is being made right now, in words: one string for Pip's tag, the card and screen readers. */
  const busy = making && !refining && /^(Drawing|Placing)/.test(making) ? partOf(active?.program ?? "") ?? making : making;
  const pipMode: PipMode = after ?? (job ? STAGE_MODE[making] ?? "wait" : quick === "writing" ? "writing" : quick === "listening" || listening ? "listening" : prompt ? "awake" : "asleep");
  const pipSays = after === "oops" ? "That didn't work" : after ? (comparing ? "Pick one" : after === "done" && active && isTool(active.program) && partsOf(active.program).length > 1 ? "Click a part" : /Handle\(/.test(active?.program ?? "") ? "Drag the knobs" : "Ready") : busy;
  // The card shows the same progress while OpenUI renders it, first in the placeholder, then inside the real card.
  const stepAt = Math.max(0, ["wait", "card"].includes(pipMode) ? 0 : pipMode === "knobs" ? 2 : 1);
  const progress = job && !refining && !comparing && STAGE_MODE[making] !== "options" && STAGE_MODE[making] !== "canvas" && (
    <ol className="ts-progress">
      {STEPS.map((step, i) => (
        <li key={step} className={i < stepAt ? "is-done" : i === stepAt ? "is-now" : undefined}>
          {i === stepAt ? <PipFace /> : <i />}
          <span className={i === stepAt ? "ts-busy" : undefined}>{i === stepAt ? busy : i < stepAt ? step.replace(/^Working out/, "Worked out").replace(/^Drawing/, "Drew") : step}</span>
          {i === stepAt && i > 0 && <small>{counted(active?.program ?? "", i === 1 ? "shape" : "knob")}</small>}
        </li>
      ))}
    </ol>
  );

  const host: StudioHost = {
    previewLayer: previewG,
    handleLayer: streaming || drawing || arranging ? null : handleG, // knobs arrive together, once they can be dragged
    board: trial?.size ?? board,
    unit: unit / (active?.place?.scale ?? 1),
    turn: -(active?.place?.rotate ?? 0),
    place: active?.place,
    zoom: { part: inside, away: near?.of === inside ? near.away : [], go, detail, show },
    sizing: trySize,
    resize,
    addPart: (kind) => pickUp(kind, true),
    arrange: {
      on: arranging, toggle: () => { if (!arranging) putDown(); go(null); setArranging(!arranging); if (arranging) setDetail("more"); if (!arranging) svg?.scrollIntoView({ block: "nearest" }); }, place: placed, set: typedPlace, order: reorder, duplicate,
      canRaise: active?.editing != null && active.editing < layers.length - 1, canLower: !!active?.editing,
    },
    busy: busy && `${busy}…`,
    progress,
    editing: active?.editing != null,
    follow,
    ticking,
    note: () => note(),
    back: origin >= 0,
    cancel: close,
    program: active?.program,
    compareLayer: compareEl,
    streaming,
    state: active ? { ...active.state, ...liveState.current } : undefined,
    drawing: snapshot,
    // Picking an option opens its Tool with that option's values (already merged over the person's), still fully editable.
    pick: (program, state) => {
      if (streaming) return;
      note(); // undo goes back to the options, then to the tool they were made from
      // The option's program is cut from the Compare, without its ledger: the hand-drawn parts it kept stay on the record.
      const kept = withLedger(program, handOf(active?.program ?? "").filter((sh) => partsOf(program).includes(sh)));
      reopen({ program: kept, state, place: active?.place });
      setStatus("");
    },
    apply,
    remove,
  };
  function apply() {
    if (kept((now) => now.apply())) return;
    save();
    setActive(null);
    setStatus("");
  }
  function remove() {
    if (active?.editing == null || joining((now) => now.remove())) return;
    const ls = save(); // edits are a step of their own, so undo brings the part back as it was last seen
    commit({ layers: ls.filter((_, i) => i !== active.editing) });
    setActive(null);
    setStatus("Deleted. Undo brings it back.");
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e) => {
      const el = e.target as HTMLElement | null, typing = !!el?.closest?.("input:not([type=checkbox], [type=range], [type=color]), textarea, select, [contenteditable]");
      if (e.key === "Escape") {
        if (listening && !streaming) { cancelVoice(); setPrompt(""); } // only listening: leave the open tool alone
        else if (typing && !streaming) { if (el?.closest(".ts-details, .ts-more")) shut(); else el?.blur(); } // leave the box; press again to close the tool
        else if (pressed.current?.moved || moving) letGo(); // never mind the drag
        else if ((detail || arranging) && active && !streaming) shut(); // one step back out at a time
        else if (inside && !streaming) go(null);
        else if (active || streaming) close();
        else setPicked([]);
        return;
      }
      if (typing || listening || streaming) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === "Delete" || e.key === "Backspace") && active?.editing != null && !drawing) { e.preventDefault(); return remove(); }
      if ((e.key === "Delete" || e.key === "Backspace") && group.length) { e.preventDefault(); return removeGroup(); }
      const tool = DRAW_TOOLS.find((t) => t.key === e.key.toUpperCase());
      if (tool && !e.repeat) { e.preventDefault(); pickUp(tool.kind); }
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function openStep(i: number) {
    if (kept((now) => now.openStep(i))) return;
    keepSize();
    follow.current = false; // a saved step keeps the time it was saved with
    const { id } = layers[i], ls = save(), moved = ls.findIndex((l) => l.id === id); // saving can add a background beneath it
    if (moved >= 0) i = moved;
    const { program, state, place } = ls[i];
    setDrawing(null);
    setStatus("");
    open(program, state, i, place);
  }

  // Whatever held focus is replaced or hidden as tools open and close: hand it to the card, then back to the step.
  const wasOpen = useRef<Active | null>(null);
  useEffect(() => {
    if (streaming) return;
    const at = document.activeElement, was = wasOpen.current;
    wasOpen.current = active;
    if (at !== document.body && !at?.closest(".st-layer")) return;
    if (active) return cardRef.current?.querySelector<HTMLElement>(".ts-bar")?.focus({ preventScroll: true });
    const steps = stepsRef.current?.querySelectorAll<HTMLElement>("button.st-step");
    if (was) (steps?.[was.editing ?? steps.length - 1] ?? steps?.[steps.length - 1])?.focus({ preventScroll: true });
  }, [streaming, active]);

  /** base: the tool to change, or null to make a new one. */
  async function ask(text: string, base = openTool(), asChange = false) {
    // What is being changed was settled before the path was kept, unless the path is part of it.
    if (!text.trim() || kept((now) => now.ask(text, drawing?.into ? undefined : base))) return;
    let past = toolPast; // undo history of the tool being changed
    if (base && base.editing !== (active ? active.editing : undefined)) { open(base.program, base.state, base.editing, base.place); past = []; }
    // A request while a canvas size is being tried out keeps that size and moves on.
    let size = board;
    if (base && uiOf(base.program)?.typeName === "Canvas") { if (trial) { size = trial.size; resize(size); } base = null; }
    setDrawing(null);
    // A request made inside a part is about that part, unless it turned out to be about another step.
    let within = base && inside && base.editing === active?.editing && partsOf(base.program).includes(inside) ? inside : null;
    if (within) setDetail(undefined); else go(null);
    setPicked([]);
    letGo(); // they can be dragging while they speak
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setStatus("");
    setAfter(null);
    setIdeas(null);
    setOffer(null);
    // Asked alongside the model, never waited on: Jev only decides whether to offer the other reading afterwards.
    const reading: DecideState = { request: text, openTool: base && isTool(base.program) ? { title: String(uiOf(base.program)?.props?.title ?? "Tool"), parts: partsOf(base.program) } : null, steps: base ? [] : layers.map((l) => l.title) };
    const verdict = fetch("/api/studio/decide", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(reading), signal: ctrl.signal })
      .then((r) => (r.status === 200 ? (r.json() as Promise<Answers>) : null)).catch(() => null);
    setJob({ text, refine: !!base });
    if (!base) { liveState.current = {}; follow.current = undefined; setActive(null); }
    const key = nextKey++;
    let saved: Layer | null = null; // what this request moved on from, now a layer of its own
    movedFrom.current = null;
    const show = (program: string) => { if (!base) setActive({ key, program, state: {}, editing: null }); };
    // With options open, a request is about the options; one they meant as a change stays one.
    const canMoveOn = () => !!base && !asChange && isTool(base.program);
    /** It asks for another part: keep the open one as its layer, and make this one on its own. */
    const moveOn = () => {
      const next = settled(base), i = next === layers ? base?.editing ?? -1 : next.findIndex((l) => !layers.includes(l));
      if (next !== layers) commit({ layers: next });
      saved = next[i] ?? null;
      const back = saved && { program: saved.program, state: saved.state, editing: i, place: saved.place };
      movedFrom.current = back;
      if (spoken.current.base === base) spoken.current.base = back; // they may still be talking: what they say next is about the same part
      base = null; within = null; past = [];
      liveState.current = {}; follow.current = undefined;
      setActive(null);
      go(null);
      setJob({ text, refine: false });
    };
    // Where things really are, measured on the artboard: the model reads positions instead of working them out.
    const round = (b: Box | null) => b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), centre: [Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2)] };
    const scene = {
      steps: layers.flatMap((l, i) => { const b = round(measured([{ el: slots[l.id] ?? null, place: l.place }])); return b ? [{ step: i + 1, title: l.title, ...b }] : []; }),
      openTool: base ? round(measured([{ el: base.editing != null && active?.editing !== base.editing ? slots[layers[base.editing]?.id] ?? null : previewG, place: base.place }])) : null,
    };
    try {
      const res = await fetch("/api/studio", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: text, canvas: edges(size), scene, drawing: layers.map(({ title, program, state, place }) => ({ title, ...asSent(program, state), place })), current: base && asSent(base.program, base.state), inside: within || undefined, change: asChange || undefined }),
        signal: ctrl.signal,
      });
      let program = "";
      if (res.status === 503 && /THESYS_API_KEY/.test((await res.clone().json().catch(() => null))?.error?.message ?? "")) {
        const sample = sampleFor(text);
        if (!sample) { setStatus("No API key yet, so only the sample tools work. Try \"a clock face\", or add THESYS_API_KEY to .env and restart."); return; }
        // A sample for another part moves on, as the model's would; the samples themselves don't say.
        if (canMoveOn() && uiOf(sample.program)?.props?.title !== reading.openTool?.title) moveOn();
        setStatus("No API key yet: this is a hand-written tool.");
        // A line at a time, as a model would send it, so every stage of making the tool can be seen.
        await new Promise((r) => setTimeout(r, 700));
        for (const line of sample.program.split(/(?<=\n)/)) {
          if (ctrl.signal.aborted) return;
          program += line;
          show(program);
          await new Promise((r) => setTimeout(r, 160));
        }
      } else {
        if (!res.ok || !res.body) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
        }
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          program += value;
          const failed = program.indexOf(STREAM_ERROR);
          if (failed >= 0) { // the rest is the message, perhaps in more than one chunk
            for (let more = await reader.read(); !more.done; more = await reader.read()) program += more.value;
            throw new Error(program.slice(failed + 1));
          }
          const soFar = clean(program, true);
          if (canMoveOn() && isNextPart(soFar)) moveOn();
          show(soFar);
        }
      }
      if (ctrl.signal.aborted) return;
      program = named(clean(program));
      if (canMoveOn() && isNextPart(program)) moveOn();
      if (!isUsable(uiOf(program))) throw new Error("That reply couldn't be turned into a tool. Ask again, or say it another way.");
      const ui = uiOf(program);
      if (ui?.typeName === "Draw" || ui?.typeName === "Canvas") {
        // Not about the open tool: keep its work, then hand over what they asked for.
        const next = settled(base);
        if (next !== layers) commit({ layers: next });
        flushSync(() => {
          setJob(null);
          setAfter("done");
          if (ui.typeName === "Canvas") open(program, {}, null);
          else { setActive(null); setDrawOpen(true); setDrawing({ kind: ui.props?.with as DrawKind, into: false }); }
        });
        jobEnded.current = Date.now();
        return;
      }
      // What they drew by hand stays: any of it the reply left out comes along as a part of the new tool.
      // Who drew what is code's record: a reply's own drawnByHand never stands.
      if (base && ui?.typeName === "Tool") program = keepDrawn(program, asSent(base.program, base.state).program, base.state);
      else program = withLedger(program, base && ui?.typeName === "Compare" ? handOf(base.program) : []);
      // Code, not the model, has the last word on what is true of the tool: knobs that move nothing go.
      if (!base && ui?.typeName === "Tool") program = withoutOffered(program, ideasOf(program));
      const checked = govern(program, (p) => parser.parse(p), bounds(size), base ?? undefined, text);
      program = checked.program;
      if (checked.found.length) console.info("Jig check:", checked.found);
      const state = base ? carryOver(base.program, program, base.state) : {};
      if (base && STARTS_FOLLOWING.test(program) && !STARTS_FOLLOWING.test(base.program)) follow.current = undefined;
      // In one go: otherwise a frame can be painted before the new tool has its values (everything at size 0).
      const opened = nextKey; // open() gives the tool this key: ideas and offers are about this tool only
      flushSync(() => {
        open(program, state, base?.editing ?? null, base?.place);
        if (within && partsOf(program).includes(within)) go(within); // still in there, if it still is
        if (base) setToolPast([...past.filter((s) => s !== base), base]); // undo returns to the tool as it was before asking
        setJob(null);
        // A new tool is handed over knob by knob; the knobs mount now, held back until Pip taps each one.
        setAfter(!base && ui?.typeName === "Tool" && HAS_KNOB.test(program) && !stillMotion() ? "tour" : "done");
        // Said only where it takes the place of nothing: where to go next matters more.
        if (checked.decided.length && !ideasOf(program).length) setStatus(`Checked by code: ${checked.decided.join("; ")}.`);
        setIdeas({ key: opened, list: ideasOf(program) });
      });
      jobEnded.current = Date.now();
      void verdict.then((got) => {
        const o = abort.current === ctrl ? offerFor(reading, got, !!saved) : null; // a newer request has the floor
        if (o) { console.info("Jev:", got?.model, got?.answers); setOffer({ ...o, text, base, from: saved?.id, key: opened }); }
      });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setStatus((err as Error).message, true);
      setAfter("oops");
      jobEnded.current = Date.now();
      if (!base) stepBack();
    } finally {
      if (abort.current === ctrl) setJob(null);
    }
  }

  function exportSvg() {
    if (!artRef.current) return;
    const { x, y, w, h } = bounds(board);
    const blob = new Blob([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${new XMLSerializer().serializeToString(artRef.current)}</svg>`], { type: "image/svg+xml" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "drawing.svg" });
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // A request redone another way runs after the change before it has rendered, so it sees the drawing as it now is.
  useEffect(() => {
    const q = queued.current;
    queued.current = null;
    if (q) void ask(q.text, q.base, q.asChange);
  }, [askedAgain]); // eslint-disable-line react-hooks/exhaustive-deps -- once per askAgain
  const offered = offer && active?.key === offer.key ? offer : null; // an offer goes with the tool it was about
  // Ideas are the parts after the one they came with: shown with it, and once it is put away; never with a step opened since, nor before an option is picked.
  const ideas = ideasFor && !comparing && (!active || active.key === ideasFor.key) ? ideasFor.list : [];
  // Notes about the last reply are said for a moment, then the line goes back to where to go next.
  useEffect(() => {
    if (!/^(Checked by code|No API key yet: this)/.test(status) || failed) return;
    const t = setTimeout(() => setStatusText((now) => (now === status ? "" : now)), 6000);
    return () => clearTimeout(t);
  }, [status, failed]);
  /** On to another part: the open one is kept as a layer, and the request makes one of its own. */
  function nextPart(text: string, from: Base | null) {
    if (joining((now) => now.ask(text))) return;
    if (from) { const next = settled(from); if (next !== layers) commit({ layers: next }); }
    setActive(null);
    askAgain({ text, base: null });
  }
  /** Jev read it the other way, and they agree: redo it that way. Nothing is lost; undo still works step by step. */
  function takeOffer() {
    const offer = offered;
    if (!offer) return;
    const { text, base } = offer;
    setOffer(null);
    if (offer.kind === "new") {
      // The tool goes back to how it was and is kept as a step; the request then makes a step of its own.
      return nextPart(text, base);
    }
    if (offer.kind === "open") {
      // It made a part of its own; they meant the one before it, which is a layer by now.
      return changeInstead(layers.findIndex((l) => l.id === offer.from));
    }
    changeInstead(offer.step);
    function changeInstead(i: number) {
      const l = layers[i], now = openTool();
      if (!l) return;
      // What was made meanwhile is put aside, where undo finds it.
      if (now && now.editing == null) putAway({ tool: now, past: toolPast, future: toolFuture, doc: history.doc, by: "discard" });
      askAgain({ text, base: { program: l.program, state: l.state, editing: i, place: l.place }, asChange: true });
    }
  }

  const phase: FieldPhase = !streaming ? "idle" : refining || HAS_SHAPE.test(active?.program ?? "") ? "draw" : "wait";
  const used = new Set(layers.map((l) => l.program));
  const suggestions = SAMPLE_TOOLS.filter((t) => !used.has(t.program));

  useEffect(() => { acts.current = { openStep, toggle, openCanvas, pickUp, ask: (text, base) => void ask(text, base), listen, apply, close, remove, duplicate, reorder }; });

  // The open tool keeps its place in the stack, so what covers it still does.
  const preview = active && <g key="preview" ref={setPreviewG} tabIndex={-1} transform={placeTransform(active.place)} className={streaming && !refining ? "st-preview is-arriving" : "st-preview"} />;
  const chosen = box?.hits ?? group.map((l) => l.id);
  const placeOf = (l: Layer) => placeTransform(moving?.ids.includes(l.id) && !isBackground(l.program) ? placeWithin(moving.place, l.place) : l.place);
  const behind = active?.editing == null && !!active && isBackground(active.program);
  return (
    <div className="st-root" data-tour={after === "tour" || undefined}>
      <aside className="st-steps" aria-label="Steps">
        <div className="st-brand">
          <Mark /><h1 className="st-word" role="img" aria-label="Jig">j<span className="st-i">ı</span>g</h1>
          <span className="st-undo">
            <button type="button" className="ui-btn is-icon" aria-label="Undo" aria-keyshortcuts="Meta+Z" data-tip="Undo  ⌘Z" disabled={streaming || !(drawing || active || lastDropped("discard") || history.past.length)} onClick={undo}><Icon d={ICONS.undo} /></button>
            <button type="button" className="ui-btn is-icon" aria-label="Redo" aria-keyshortcuts="Shift+Meta+Z" data-tip="Redo  ⇧⌘Z" disabled={streaming || !!drawing || !canRedo} onClick={redo}><Icon d={ICONS.redo} /></button>
          </span>
        </div>
        <button type="button" className={sizing ? "ui-btn is-row st-canvas is-on" : "ui-btn is-row st-canvas"} aria-label={`Canvas ${paper.w} × ${paper.h}`} disabled={streaming} onClick={() => !sizing && openCanvas()}>
          <i style={{ aspectRatio: paper.w / paper.h, [paper.w > paper.h ? "width" : "height"]: 16 }} />
          <span>Canvas</span><span className="st-size">{paper.w} × {paper.h}</span>
        </button>
        {layers.length > 0 && <div className="ui-label st-label"><span>Steps</span><span>{layers.length}</span></div>}
        <ol ref={stepsRef}>
          {layers.map((l, i) => (
            <li key={l.id}>
              <button type="button" disabled={streaming} className={active?.editing === i || chosen.includes(l.id) ? "ui-btn is-row st-step is-on" : "ui-btn is-row st-step"} onClick={(e) => (e.shiftKey ? toggle(i) : openStep(i))}>
                <span className="st-num">{i + 1}</span><span className="st-name">{l.title}</span>
              </button>
            </li>
          ))}
          {!sizing && (active ? active.editing == null : streaming) && <li><span className={streaming ? "ui-btn is-row st-step is-new is-making" : "ui-btn is-row st-step is-new is-on"}><span className="st-num">{streaming ? <i /> : layers.length + 1}</span><span className={streaming ? "ts-busy" : undefined}>{streaming ? "Making…" : String(uiOf(active?.program ?? "")?.props?.title ?? "New")}</span></span></li>}
        </ol>
        <button type="button" className="ui-btn is-filled st-export" aria-label="Export SVG" onClick={exportSvg} disabled={!layers.length || !!active || streaming}><Icon d={ICONS.download} size={16} /><span>Export SVG</span></button>
      </aside>

      <main className="st-main" style={{ "--ratio": view.w / view.h } as CSSProperties}>
        {/* Out of reach while a tool is being made, but kept in place so nothing around it moves */}
        <div className="ui-surface ui-tools is-column st-tools" role="toolbar" aria-label="Draw by hand" data-open={drawOpen || undefined} inert={streaming}>
          {DRAW_TOOLS.map((t, i) => <button key={t.kind} type="button" className={`ui-btn is-icon${i === 2 ? " is-after-gap" : ""}`} aria-label={t.label} aria-keyshortcuts={t.key} data-tip={`${t.label}  ${t.key}`} aria-pressed={drawing?.kind === t.kind} onClick={() => (drawing?.kind === t.kind ? putDown() : pickUp(t.kind))}><Icon d={t.icon} /></button>)}
        </div>
        <div className={!comparing && (active || streaming || group.length) ? "st-stage has-card" : "st-stage"} ref={setStage}>
          <div className={layers.length || active || streaming || trial ? "st-art" : "st-art is-fresh"}>
          <div className={trial ? "st-board is-sizing" : "st-board"} data-inside={inside ? "" : undefined}>
          <svg ref={setSvg} viewBox={viewBox} role="group" aria-label="Artboard">
            <rect x={paper.x} y={paper.y} width={paper.w} height={paper.h} fill="#fff" />
            <g ref={artRef}>
              {behind && preview}
              {layers.flatMap((l, i) => [<Slot key={l.id} id={l.id} title={l.title} hidden={active?.editing === i} chosen={chosen.includes(l.id)} transform={placeOf(l)} onEl={onSlot} onPick={(more, clicked) => { if (!streaming && !(clicked && dragged.current)) (more ? toggle : openStep)(i); }} />, active?.editing === i && preview])}
              {active?.editing == null && !behind && preview}
            </g>
          </svg>
          {/* Knobs get a layer of their own, so one past the edge can still be reached. */}
          {active && <svg viewBox={viewBox} className="st-over" aria-hidden="true" style={inside ? { clipPath: cut } : undefined}>
            <g ref={setHandleG} tabIndex={-1} transform={placeTransform(active.place)} className="st-handles" />
            {arranging && outline && placed && !streaming && <Frame box={outline} place={placed} unit={unit} view={view} onStart={() => note()} onChange={setPlace} />}
          </svg>}
          {(box || group.length > 0) && <svg viewBox={viewBox} className="st-over" aria-hidden="true">
            {box ? <rect className="st-marquee" x={box.x} y={box.y} width={box.w} height={box.h} /> : groupBox && still && <Frame key={grip} box={groupBox} place={moving?.ids.includes(group[0]?.id) ? { ...moving.place, cx: still.cx, cy: still.cy } : still} unit={unit} view={view} onStart={noop} onChange={(place) => setMoving({ ids: group.map((l) => l.id), place })} onEnd={() => moveGroup()} onCancel={letGo} />}
          </svg>}
          {drawing && !streaming && <DrawLayer key={drawing.kind} control={drawControl} kind={drawing.kind} viewBox={viewBox} place={drawInto} unit={unit} k={drawScale} onDone={drawn} onCancel={() => setDrawing(null)} />}
          <Field phase={phase} board={board} at={lead} />
          {layers.length === 0 && !active && !streaming && !drawing && !trial && (
            <div className="st-empty">
              <svg className="st-empty-mark" viewBox="0 0 64 24" width="64" height="24" aria-hidden="true">
                <path d="M12 12h40" stroke="#c4c6cc" strokeWidth="1.5" strokeDasharray="3 3" />
                <circle cx="10" cy="12" r="7" fill="none" stroke="rgba(11,11,14,.45)" strokeWidth="1" /><circle cx="10" cy="12" r="5.5" fill={KNOB} stroke="#fff" strokeWidth="2" />
                <rect x="49" y="7" width="10" height="10" rx="1" transform="rotate(45 54 12)" fill={KNOB} stroke="#fff" strokeWidth="2" />
              </svg>
              <h2><span>Ask for a tool.</span><span>Make the art with it.</span></h2>
              <p>Each step gets its own knobs and a few controls. Or pick up the pen.</p>
              {suggestions.length > 0 && <div className="st-chips">{suggestions.slice(0, 3).map((t) => (
                <button key={t.prompt} type="button" className="ui-btn" onClick={() => { cancelVoice(); setPrompt(""); ask(t.prompt); }}><Glyph shape={/^\s*\w+\s*=\s*(Point|Points|Length|Width)Handle\(/m.test(t.program) && !/(Radius|Angle|Count)Handle\(/.test(t.program) ? "diamond" : "circle"} />{t.prompt}</button>
              ))}</div>}
            </div>
          )}
          </div>
          {active && <div ref={setCompareEl} className="st-compare-layer" />}
          </div>
          {active && (
            <div className="st-card-wrap" ref={cardRef} role="region" aria-label={sizing ? "Canvas" : comparing ? "Options" : "Tool"}>
              <StudioContext.Provider value={host}>
                <ThemeProvider mode="dark" darkTheme={JIG_DARK}>
                  <Renderer key={active.key} response={active.program} library={library} initialState={active.state} isStreaming={streaming} onStateUpdate={track} />
                </ThemeProvider>
              </StudioContext.Provider>
            </div>
          )}
          {group.length > 0 && (
            <div className="st-card-wrap" role="region" aria-label="Selection">
              <SelectionCard key={grip} count={group.length} box={groupBox} onPlace={(p, live) => {
                if (!still) return;
                const place = { ...still, ...p };
                if (live) setMoving({ ids: group.map((l) => l.id), place }); else if (JSON.stringify(place) === JSON.stringify(still)) setMoving(null); else moveGroup(place); // put back where it was is no change
              }} onDuplicate={duplicateGroup} onDelete={() => { focusStep(layers.findLast((l) => !group.includes(l))); removeGroup(); }} onDone={() => { focusStep(group[group.length - 1]); setPicked([]); }} />
            </div>
          )}
          {streaming && !refining && (
            <div className="st-card-wrap is-placeholder">
              <Header name={job.text} where={<h2 className="ui-title ts-card-title">{job.text}</h2>} about={progress || <p className="ui-note ts-busy">{busy}…</p>}><button type="button" className="ui-btn is-filled ts-cancel" onClick={close}>Stop</button></Header>
            </div>
          )}
          <span ref={tagRef} className="ui-tag st-part-tag" aria-hidden="true" />
        </div>

        <form className="st-ask" onSubmit={(e) => { e.preventDefault(); if (streaming || voice.listening) return; setPrompt(""); ask(prompt); }}>
          <div className="ui-surface st-bar">
            <button type="button" className="ui-btn is-icon is-large st-pen" aria-label="Draw by hand" aria-pressed={drawOpen} aria-expanded={drawOpen} disabled={streaming} onClick={() => { setDrawOpen(!drawOpen); putDown(); }}><Icon d={DRAW_TOOLS[0].icon} /></button>
            <input ref={askBox} data-quick={quick === "idle" ? undefined : quick} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={quick === "listening" ? "Listening with Claude. Say what you want to make" : quick === "writing" ? "Claude is writing it down…" : voice.listening ? "Listening. Say what you want to make" : comparing ? "Change these options: \"bolder\", \"try a fourth\"…" : inside ? `Change ${inside.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase()}: "thinner", "another colour"…` : active && !sizing ? "Change this part, or say what comes next…" : "What do you want to make next?"} aria-label="Ask for a tool" readOnly={streaming || voice.listening} />
            {quickKey && <span className="st-keyhint" aria-hidden="true">Hold <kbd>{quickKey}</kbd> to talk</span>}
            {quickKey && <span id="st-quick" className="st-sr">Or hold {quickKey} for Claude&apos;s quick write</span>}
            <button type="button" className="ui-btn is-icon is-large st-mic" onClick={listen} disabled={streaming && !voice.listening} aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak instead of typing"} aria-describedby={quickKey ? "st-quick" : undefined} data-tip={quickKey ? `Or hold ${quickKey} for Claude's quick write` : undefined}>
              {voice.listening ? <i className="st-mic-live" /> : <Icon d={ICONS.mic} />}
            </button>
            <button type="submit" className="ui-btn is-main is-large" disabled={streaming || voice.listening || !prompt.trim()}><span>{comparing ? "Change options" : active && !sizing ? "Go" : "Get tool"}</span><Icon d={ICONS.send} size={16} /></button>
          </div>
          {/* Always one line tall, so the artboard never jumps when a hint comes and goes */}
          <p className={failed && status ? "st-status is-error" : "st-status"} role="status">{failed && status && <Icon d={ICONS.alert} size={14} />}{status || (drawing ? DRAW_TOOLS.find((t) => t.kind === drawing.kind)?.hint : !streaming && offered ? (
            <>{offered.say}<button type="button" className="ui-btn is-small is-filled st-idea is-offer" onClick={takeOffer} data-tip={`Jev: ${Math.round(offered.p * 100)}% that it is ${offered.kind === "new" ? "a change to the open part" : offered.kind === "open" ? "a change to the part before it" : "a change to an existing step"}`}>{offered.act}</button></>
          ) : !streaming && !prompt && ideas.length > 0 ? (
            <>Next{ideas.map((idea) => <button key={idea} type="button" className="ui-btn is-small is-filled st-idea" onClick={() => { cancelVoice(); if (active && isTool(active.program)) nextPart(idea, openTool()); else ask(idea); }}>{idea}</button>)}</>
          ) : <span className="st-sr">{busy ? `${busy}…` : comparing ? "Options ready" : active ? "Tool ready" : group.length ? `${group.length} selected` : ""}</span>)}</p>
        </form>
        <Pip mode={pipMode} say={pipSays} at={lead} previewG={previewG} onSettled={settle} />
      </main>

      {/* Committed layers: each re-renders its own tool's shapes with the values the person set. */}
      <div hidden>
        {layers.map((l) => (
          <StudioContext.Provider key={l.id} value={{ board: trial?.size ?? board, previewLayer: slots[l.id] ?? null, handleLayer: null, apply: noop, cancel: noop, editing: false, frozen: true }}>
            <Renderer response={l.program} library={library} initialState={l.state} />
          </StudioContext.Provider>
        ))}
      </div>
    </div>
  );
}

function Slot({ id, title, hidden, chosen, transform, onEl, onPick }: { id: string; title: string; hidden: boolean; chosen: boolean; transform?: string; onEl: (id: string, el: SVGGElement | null) => void; onPick: (more: boolean, clicked: boolean) => void }) {
  const [g, setG] = useState<SVGGElement | null>(null);
  const ref = useCallback((el: SVGGElement | null) => { setG(el); onEl(id, el); }, [id, onEl]);
  useListeners(g, { click: (e: MouseEvent) => onPick(e.shiftKey, true) });
  return <g ref={ref} data-layer={id} transform={transform} className={chosen ? "st-layer is-chosen" : "st-layer"} display={hidden ? "none" : undefined} tabIndex={0} role="button" aria-label={`Edit ${title}`} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(e.shiftKey, false); } }} />;
}
