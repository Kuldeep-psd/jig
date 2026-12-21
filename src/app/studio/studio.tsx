"use client";

import { ThemeProvider } from "@openuidev/intelligent-ui-library";
import { isElementNode } from "@openuidev/lang-core";
import { Renderer } from "@openuidev/react-lang";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { flushSync } from "react-dom";

import {
  bounds,
  HOME,
  placeTransform,
  placeWithin,
  repivot,
  type CanvasSize,
  type Box,
  type Place,
} from "@/lib/studio/geometry";
import {
  grouped,
  regrouped,
  newGroupName,
  nudged,
  ownGroups,
  placed as moveTo,
  spotFor,
} from "@/lib/studio/groups";
import { Header, TopStrip, wheelAcross } from "@/lib/studio/header";
import {
  library,
  StudioContext,
  toLocal,
  TOOL_HERE,
  type Detail,
  type StudioHost,
} from "@/lib/studio/library";
import {
  addToTool,
  drawnTool,
  handOf,
  isBackground,
  isUsable,
  keepDrawn,
  named,
  piecesNow,
  piecesOf,
  titleOf,
  withLedger,
  withoutOffered,
  type HandShape,
  type DrawKind,
} from "@/lib/studio/program";
import { applyEdit, type Step } from "@/lib/studio/actions";
import { SAMPLE_TOOLS, sampleFor } from "@/lib/studio/samples";
import { Icon, ICONS, JIG_DARK } from "@/lib/studio/look";
import { hasKnob, hasShape, newestPiece, stageOf, STAGES, words } from "@/lib/studio/progress";
import {
  aimOf,
  asSent,
  carryOver,
  edgesOf,
  ideasOf,
  isTool,
  parse,
  programIn,
  progressOf,
  titleIn,
  uiOf,
  type State,
} from "@/lib/studio/reply";
import { STREAM_ERROR } from "@/lib/studio/stream";
import { tidied } from "@/lib/studio/check";

import { DRAW_TOOLS, DrawLayer, Frame, useListeners, useOutline, type DrawControl } from "./draw";
import { Field, type FieldPhase } from "./field";
import { downloadSvg, plainCopy } from "./export";
import { StepSlot, SavedStep } from "./saved-step";
import { Pip, type Lead, type PipMode } from "./pip";
import { ProgressList } from "./progress-list";
import { linesOf, measured, SelectionCard, touches, useSelectionBox } from "./select";
import { Steps, useIsMac } from "./steps";
import { useVoice, type Voice } from "./voice";
import { Welcome } from "./welcome";
import { useZoom } from "./zoom";

type Active = {
  key: number;
  program: string;
  state: State;
  editing: number | null;
  place?: Place;
  /** For a new tool that goes under steps already there: their ids, lowest first. */
  above?: string[];
  /** Brought back by undoing a discard, so redo discards it again. */
  discarded?: boolean;
};
/** The part of the state that undo and redo move through. */
type Doc = { steps: Step[]; canvas: CanvasSize };
/** An undo step inside the open tool. `follow` is whether it was following the current time.
 *  With `doc` it is a change to the other steps, made while the tool was open: the drawing to go back to. */
type Snap = Pick<Active, "program" | "state" | "place" | "above"> & { follow?: boolean; doc?: Doc };
/** The other way a request could be read: as a new step, or as a change to the step `id`. */
type Offer = { say: string; act: string; id?: string };
/** What the person said a request is, when they chose it themselves. */
type As = "change" | "next";
/** A request in flight. Refining keeps the open tool on screen until its replacement is whole. */
type Job = { text: string; refine: boolean };
type Base = Omit<Active, "key" | "discarded"> & Omit<Snap, "doc">;
/** An open tool that was put away, with its own steps and the drawing it was put away from. */
type Dropped = {
  tool: Base;
  past: Snap[];
  future: Snap[];
  doc: Doc;
  by: "undo" | "discard";
  discarded?: boolean;
  ideas: Ideas | null;
};

type Ideas = {
  key?: number;
  list: string[];
  /** The question the ideas answer, when the reply asked one. */
  question?: string;
  /** What was offered before the tool these came with, to go back to if it is put away. */
  before?: Ideas | null;
};
/** The drawing, kept by this tab for when the page is reloaded or gone back to. A new tab starts empty. */
const KEPT = "jig-drawing";
type Kept = {
  doc: Doc;
  /** The open tool, with its own undo and redo. */
  tool: Base | null;
  past: Snap[];
  future: Snap[];
  ideas: Ideas | null;
  prompt: string;
  next: number;
};
/** Says an action can be undone. It never takes the place of the ideas. */
const UNDO_NOTE = /\bUndo (?:brings|puts) (?:it|them) back\.$/;

/** A press on the canvas. On empty canvas it drags out a selection box; on a saved step it moves that step, or the whole selection. */
type Press = {
  id: number;
  at: readonly [number, number];
  from: [number, number];
  ids: string[] | null;
  moved: boolean;
  lines: [string, ReturnType<typeof linesOf>][];
};
const HEARING: Record<Exclude<Voice, "off">, string> = {
  opening: "Opening the microphone…",
  listening: "Listening. Say what you want to make",
  writing: "Writing down what you said…",
};
const OPEN = "open"; // the open tool's id in a selection, until it is saved

const noop = () => {};
const discards = (all: Dropped[]) => all.filter((d) => d.by === "discard");
let nextKey = 1;

const STARTS_FOLLOWING = /FollowTime\([^\n]*true\s*\)/;

const stillMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export default function Studio({ speechModel = false }: { speechModel?: boolean }) {
  const [history, setHistory] = useState<{ past: Doc[]; doc: Doc; future: Doc[] }>({
    past: [],
    doc: { steps: [], canvas: HOME },
    future: [],
  });
  const { steps, canvas } = history.doc;
  const [toolPast, setToolPast] = useState<Snap[]>([]);
  const [toolFuture, setToolFuture] = useState<Snap[]>([]);
  const lastEdit = useRef(0);
  const [active, setActive] = useState<Active | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  /** How the last request ended, for as long as Pip acts it out. */
  const [after, setAfter] = useState<"tour" | "done" | "stopped" | "oops" | null>(null);
  const settle = useCallback(() => setAfter(null), []);
  /** What to offer next: the steps the reply suggested, and the other way the request could be read. */
  const [ideasFor, setIdeas] = useState<Ideas | null>(null);
  /** The last few requests and what came of them, so "it" and "the other one" can be understood. */
  const recent = useRef<{ request: string; did: string }[]>([]);
  const remember = (request: string, did: string) => {
    recent.current = [...recent.current.slice(-4), { request, did }];
  };
  const [offer, setOffer] = useState<
    | (Offer & {
        text: string;
        base: Base | null;
        key: number;
      })
    | null
  >(null);
  const queued = useRef<{ text: string; base: Base | null; as?: As } | null>(null);
  const [askedAgain, setAskedAgain] = useState(0);
  const askAgain = (q: { text: string; base: Base | null; as?: As }) => {
    queued.current = q;
    setAskedAgain((n) => n + 1);
  };
  const lead = useRef<Lead>({ x: 0.5, y: 1, lead: "field" });
  const streaming = job !== null;
  const [prompt, setPrompt] = useState("");
  const [status, setStatusText] = useState("");
  const [failed, setFailed] = useState(false); // the status is an error message
  const setStatus = (text: string, error = false) => {
    setStatusText(text);
    setFailed(error);
  };
  const [trial, setTrial] = useState<{ size: CanvasSize; view: CanvasSize } | null>(null); // a canvas size being tried out
  const [handDrawing, setHandDrawing] = useState<{ kind: DrawKind; into: boolean } | null>(null);
  const [drawOpen, setDrawOpen] = useState(false);
  const [previewG, setPreviewG] = useState<SVGGElement | null>(null);
  const [handleG, setHandleG] = useState<SVGGElement | null>(null);
  const [slots, setSlots] = useState<Record<string, SVGGElement | null>>({});
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const [compareEl, setCompareEl] = useState<HTMLDivElement | null>(null);
  const artRef = useRef<SVGGElement>(null);
  const liveState = useRef<State>({});
  const abort = useRef<AbortController | null>(null);
  const follow = useRef<boolean | undefined>(undefined);
  const ticking = useRef(false);
  const jobEnded = useRef(0);
  const [dropped, setDropped] = useState<Dropped[]>([]); // undo brings back a discarded tool, redo an undone one
  const grab = useRef<{ id: number; x: number; y: number; place: Place; moved: boolean } | null>(
    null,
  ); // the step being dragged
  const press = useRef<"new" | "noted" | null>(null); // the pointer held down, and whether its change has been noted
  const [selectedIds, setSelectedIds] = useState<string[]>([]); // the steps selected together
  const [box, setBox] = useState<(Box & { hits: string[] }) | null>(null); // being dragged out to select with
  const [moving, setMoving] = useState<{ ids: string[]; place: Place } | null>(null); // steps on their way somewhere, saved on release
  const [grip, setGrip] = useState(0); // changing it remounts the selection's frame, which ends a drag
  const pressed = useRef<Press | null>(null);
  const dragged = useRef(false); // the click that ends a drag opens nothing
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  // Zoom: the whole step, one of its pieces, then that piece's details. It is a view, so it is never saved, exported or undone.
  const [piece, setPiece] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail>(undefined);
  const tap = useRef<{ piece: string | null; at: [number, number] } | null>(null);
  const tagRef = useRef<HTMLSpanElement>(null);
  const go = (to: string | null) => {
    // The focused button is about to unmount, so move focus to the tool's name.
    if (document.activeElement?.closest(".ts-out"))
      cardRef.current
        ?.querySelector<HTMLElement>(".ts-card-title button")
        ?.focus({ preventScroll: true });
    setPiece(to);
    setDetail(undefined);
    if (!to && piece) leave(); // zooming in by hand is theirs to undo
  };
  /** Nothing in the panel is picked out any more, and focus goes back to the button that did it. */
  const opener = useRef<Element | null>(null);
  const show = (d: Detail) => {
    if (d) opener.current = document.activeElement;
    setDetail(d);
  };
  const shut = () => {
    if (document.activeElement?.closest(".ts-details")) {
      const back =
        opener.current?.isConnected && opener.current.closest(".ts-bar, .ts-about")
          ? (opener.current as HTMLElement)
          : cardRef.current?.querySelector<HTMLElement>(".ts-where");
      back?.focus({ preventScroll: true });
    }
    setDetail(undefined);
  };
  const drawControl = useRef<DrawControl>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const scroll = useRef(0); // how far down the panel they are
  const mixed = useRef(new Map<string, string>()); // the colours mixed in the open tool, by control

  // The drawing as plain markup for option previews: no focus stops, roles or labels from the live drawing.
  const snapshot = useCallback(() => {
    if (!artRef.current) return "";
    const copy = plainCopy(artRef.current);
    // Each option draws its own version there.
    copy.querySelector(".st-preview")?.replaceWith(document.createComment(TOOL_HERE));
    return copy.innerHTML.replace(/\b(id="|url\((?:&quot;|")?#)/g, "$1copy-"); // ids must be unique: a copy that used the hidden originals' masks would be hidden too
  }, []);

  const onSlot = useCallback(
    (id: string, el: SVGGElement | null) =>
      setSlots((prev) => (prev[id] === el ? prev : { ...prev, [id]: el })),
    [],
  );

  function open(
    program: string,
    state: State,
    editing: number | null,
    place?: Place,
    above?: string[],
  ) {
    liveState.current = state;
    lastEdit.current = 0; // so the first edit is its own undo step
    scroll.current = 0;
    mixed.current.clear();
    setActive({ key: nextKey++, program, state, editing, place, above });
    setToolPast([]);
    setToolFuture([]);
    go(null);
    setSelectedIds([]);
  }
  /** `join`: part of the change before it, so one undo takes back both. */
  function commit(next: Partial<Doc>, join = false) {
    setHistory((h) => ({
      past: join ? h.past : [...h.past.slice(-99), h.doc],
      doc: { ...h.doc, ...next },
      future: [],
    }));
    setDropped(discards); // a new change clears everything that could be redone
  }

  const openTool = (): Base | null =>
    active && {
      program: active.program,
      state: { ...active.state, ...liveState.current },
      editing: active.editing,
      place: active.place,
      above: active.above,
      follow: follow.current,
    };
  /** Records an undo step. Call it before changing the open tool. */
  function note(snap: Snap | null = openTool()) {
    if (!snap) return;
    if (press.current) press.current = "noted";
    setToolPast((p) => [...p.slice(-99), snap]);
    setToolFuture([]);
    setActive((a) => (a?.discarded ? { ...a, discarded: false } : a));
  }
  /** Remounts the open tool with other values or another program. */
  function reopen({ program, state, place, above, follow: following }: Snap) {
    liveState.current = state;
    follow.current = following;
    lastEdit.current = 0;
    const key = nextKey++,
      was = active?.key;
    setActive((a) => a && { ...a, key, program, state, place, above });
    // It is still the same step, so its suggestions stay.
    ideasMove(was, key);
    setOffer((o) => (o && o.key === was ? { ...o, key } : o));
    if (piece && !piecesOf(program).includes(piece)) go(null);
    else if (program !== active?.program) setDetail(undefined); // details refer to knobs by position, which may differ
  }
  /** Groups edits into undo steps: one for a whole drag, one for each burst of typing. */
  function noteEdit() {
    const t = Date.now();
    if (press.current ? press.current === "new" : t - lastEdit.current > 500) note();
    if (press.current) press.current = "noted";
    lastEdit.current = t;
  }
  function track(state: State) {
    if (!ticking.current) noteEdit(); // the clock writes these values, not the person
    liveState.current = state;
  }
  useEffect(() => {
    const down = () => {
        press.current = "new";
        lastEdit.current = 0;
      },
      up = (e: PointerEvent) => {
        press.current = null;
        if (grab.current?.id === e.pointerId) grab.current = null;
      };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  /** Where the tool that isn't saved yet goes among the steps. */
  const spot = active ? spotFor(steps, active.program, active.above) : steps.length;
  /** The steps, with the open tool saved among them. */
  function settled(now = openTool()): Step[] {
    // While options are open, save the tool they were made from.
    const tool = now && (isTool(now.program) ? now : toolPast.findLast((s) => isTool(s.program)));
    if (!now || !tool) return steps;
    const { program, state, place } = tool,
      { editing } = now,
      was = editing == null ? null : steps[editing];
    if (
      was &&
      JSON.stringify([was.program, was.state, was.place]) ===
        JSON.stringify([program, state, place])
    )
      return steps;
    // A fresh id remounts the step's renderer, so it picks up the new values.
    const step: Step = {
      id: `l${nextKey++}`,
      title: titleIn(program, "Step"),
      program,
      state,
      place,
      hidden: was?.hidden,
      group: was?.group,
    };
    if (was) return steps.map((l, i) => (i === editing ? step : l));
    const at = spotFor(steps, program, now.above);
    return [...steps.slice(0, at), step, ...steps.slice(at)];
  }
  /** Where a step is in `ls`, the steps after saving: a new one may have gone in under it. */
  const nowAt = (ls: Step[], i: number) => {
    const added = ls.length > steps.length ? ls.findIndex((l) => !steps.includes(l)) : ls.length;
    return i < added ? i : i + 1;
  };
  function save() {
    const next = settled(),
      now = openTool();
    // Options that were open are not part of the drawing, so they are kept for undo.
    if (now && comparing)
      putAway({ tool: now, past: toolPast, future: toolFuture, doc: history.doc, by: "discard" });
    if (next !== steps) commit({ steps: next });
    return next;
  }

  // Finishing a pen path changes the drawing, so an action that interrupts one runs through this ref, after the change has rendered.
  type Acts = {
    openStep: typeof openStep;
    openCanvas: () => void;
    toggle: (i: number) => void;
    pickUp: typeof pickUp;
    ask: (text: string, base?: Base | null) => void;
    listen: () => void;
    apply: () => void;
    close: () => void;
    undo: () => void;
    redo: () => void;
    exportSvg: () => void;
    remove: () => void;
    duplicate: () => void;
    reorder: typeof reorder;
    pickAll: (ids: string[], more: boolean) => void;
    deleteSteps: (ids: string[]) => void;
    hideSteps: (ids: string[], hidden: boolean) => void;
    moveSteps: typeof moveSteps;
    renameGroup: typeof renameGroup;
    rename: typeof rename;
    at: typeof idsAt;
  };
  const acts = useRef<Acts>(null);
  function kept(next?: (now: Acts) => void) {
    if (!drawControl.current?.finish()) return false;
    if (acts.current) next?.(acts.current);
    return true;
  }
  const idsAt = (at: number[]) => at.map((i) => steps[i].id);
  /** The same steps after the path is kept. Saving gives an edited step a new id, but not a new position. */
  const again = (ids: string[]) => {
    const at = ids.map((id) => steps.findIndex((l) => l.id === id));
    return (now: Acts) => now.at(at);
  };
  const putDown = () => {
    if (!kept()) setHandDrawing(null);
  };
  /** The same for actions on the open tool, which only concern a path being drawn into it. */
  function joining(next: (now: Acts) => void) {
    if (!handDrawing?.into) return false;
    if (kept(next)) return true;
    setHandDrawing(null);
    return false;
  }

  function undo() {
    if (streaming) return;
    if (handDrawing) return drawControl.current?.undo();
    remember("undo", "The last change was undone");
    setStatus("");
    const now = openTool(),
      last = toolPast.at(-1);
    if (now && last?.doc) return turnTo(last.doc, now, true, last.above);
    if (now && toolPast.length) {
      setToolFuture((f) => [now, ...f]);
      setToolPast((p) => p.slice(0, -1));
      return reopen(toolPast[toolPast.length - 1]);
    }
    setActive(null);
    if (sizing) return;
    // Keep the tool and its undone edits, so redo can bring them back.
    if (now && (now.editing == null || toolFuture.length))
      putAway({
        tool: now,
        past: [],
        future: toolFuture,
        doc: history.doc,
        by: "undo",
        discarded: active?.discarded,
      });
    if (now && now.editing == null) return ideasBefore(); // closing a tool that was never added leaves the drawing as it is
    const back = lastDropped("discard");
    if (back) return restore(back);
    if (history.past.length)
      setHistory(({ past, doc, future }) => ({
        past: past.slice(0, -1),
        doc: past[past.length - 1],
        future: [doc, ...future],
      }));
  }
  /** Undoes or redoes a change to the other steps. The open tool stays as it is. */
  function turnTo(doc: Doc, now: Snap, back: boolean, above?: string[]) {
    const here = { ...now, doc: history.doc };
    setToolPast((p) => (back ? p.slice(0, -1) : [...p, here]));
    setToolFuture((f) => (back ? [here, ...f] : f.slice(1)));
    setHistory(({ past, doc: was, future }) =>
      back
        ? { past: past.slice(0, -1), doc, future: [was, ...future] }
        : { past: [...past, was], doc, future: future.slice(1) },
    );
    follows(doc.steps, above);
  }
  /** Finds the open step again in a list where it may stand elsewhere. */
  function follows(next: Step[], above?: string[]) {
    const at = (i: number | null) => (i == null ? i : next.findIndex((l) => l.id === steps[i]?.id));
    setActive((a) => a && { ...a, editing: at(a.editing), above });
    setOffer((o) => (o?.base ? { ...o, base: { ...o.base, editing: at(o.base.editing) } } : o));
  }
  const putAway = (d: Omit<Dropped, "ideas">) =>
    setDropped((all) => [
      ...all.slice(-49),
      { ...d, ideas: ideasFor?.key === active?.key ? ideasFor : null },
    ]);
  const lastDropped = (by: Dropped["by"], doc = history.doc) =>
    dropped.findLast((d) => d.by === by && d.doc === doc);
  /** A tool that was never added takes its ideas with it, and the ones from before it are back. */
  const ideasBefore = () =>
    setIdeas((f) => {
      while (f && f.key === active?.key) f = f.before ?? null;
      return f;
    });
  /** The same tool under a new key keeps its ideas. */
  const ideasMove = (was: number | undefined, key: number) =>
    setIdeas((f) => (f && f.key === was ? { ...f, key } : f));
  function restore(d: Dropped) {
    const { tool, past } = d,
      other = d.future.findIndex((s) => s.doc);
    // The drawing may have changed since, and then what was undone in it can't be redone.
    const gone = d.by === "discard" && d.future[other]?.doc !== history.future[0],
      future = other >= 0 && gone ? d.future.slice(0, other) : d.future;
    const key = nextKey; // the key open() is about to assign
    open(tool.program, tool.state, tool.editing, tool.place, tool.above);
    if (d.ideas) setIdeas({ ...d.ideas, key });
    if (d.discarded || d.by === "discard") setActive((a) => a && { ...a, discarded: true });
    follow.current = tool.follow;
    setToolPast(past);
    setToolFuture(future);
    setDropped((all) => all.filter((x) => x !== d));
  }
  // An open step with no edits doesn't block redo.
  const canRedo =
    !!(active && (toolFuture.length || active.discarded)) ||
    ((!active || (active.editing != null && !toolPast.length)) &&
      !!(lastDropped("undo") || history.future.length));
  function redo() {
    if (streaming || handDrawing || !canRedo) return;
    const now = openTool();
    setStatus("");
    if (now && toolFuture[0]?.doc)
      return turnTo(toolFuture[0].doc, now, false, toolFuture[0].above);
    if (now && toolFuture.length) {
      setToolPast((p) => [...p, now]);
      setToolFuture((f) => f.slice(1));
      return reopen(toolFuture[0]);
    }
    setActive(null);
    if (now && active?.discarded) {
      ideasBefore();
      return putAway({ tool: now, past: toolPast, future: [], doc: history.doc, by: "discard" });
    }
    const undone = lastDropped("undo");
    if (undone) return restore(undone);
    const [next] = history.future,
      step = dropped.findLast((d) => d.by === "undo" && d.doc === next && d.tool.editing != null);
    setHistory(({ past, doc, future }) => ({
      past: [...past, doc],
      doc: next,
      future: future.slice(1),
    }));
    if (step) restore(step); // it was open, with edits still to redo
  }

  // ---------- Canvas size ----------
  const sizing = !!active && /=\s*Canvas\(/.test(active.program);
  const trySize = useCallback(
    (size: CanvasSize | null, dragging = false) =>
      setTrial((was) => {
        if (!size) return null;
        // The view holds still while an edge is dragged, so the edge stays under the pointer.
        return { size, view: dragging && was ? was.view : size };
      }),
    [],
  );
  function openCanvas(size = canvas) {
    if (kept((now) => now.openCanvas())) return;
    save();
    setHandDrawing(null);
    open(`root = Reply(size)\nsize = Canvas(${size.w}, ${size.h})`, {}, null);
    setStatus("");
  }
  /** Saves the drawing as a file. An open tool is added first, so the file has everything on screen. */
  function exportSvg() {
    if (active) {
      save();
      setActive(null);
    }
    setTimeout(() => artRef.current && downloadSvg(artRef.current, canvas));
  }
  function resize(size: CanvasSize) {
    if (size.w !== canvas.w || size.h !== canvas.h) commit({ canvas: size });
    setActive(null);
    setTrial(null);
  }
  /** Applies the canvas size being tried out. Only Cancel and undo discard it. */
  const keepSize = () => {
    if (sizing && trial) resize(trial.size);
  };
  const canvasBox = bounds(trial?.size ?? canvas),
    whole = bounds(trial?.view ?? canvas),
    inside = active && !handDrawing ? piece : null;
  const { svg, setSvg, view, viewBox, cut, unit, away, leave, zoomed } = useZoom({
    previewG,
    handleG,
    place: active?.place,
    whole,
    piece: inside,
    toolKey: active?.key,
  });

  // ---------- Drawing by hand ----------
  function pickUp(kind: DrawKind) {
    if (streaming || kept((now) => now.pickUp(kind))) return;
    const openIsTool = !!active && isTool(active.program);
    svg?.scrollIntoView({ block: "nearest" }); // on a phone the card may have pushed the canvas away
    setDrawOpen(true);
    go(null);
    setSelectedIds([]);
    setStatus("");
    // A shape joins a tool that has not been added yet. After that, each shape is a step of its own.
    setHandDrawing({ kind, into: openIsTool && active.editing == null });
    if (active && !openIsTool) {
      keepSize();
      save();
      setActive(null);
    }
  }
  const drawInto = handDrawing?.into ? active?.place : undefined;
  const drawScale = Math.min(canvas.w, canvas.h) / 1000 / (drawInto?.scale ?? 1); // strokes and type sized to the canvas
  function drawn(d: HandShape) {
    const into = handDrawing?.into && openTool(),
      joined = into && addToTool(into.program, d, drawScale);
    flushSync(() => {
      setHandDrawing(null);
      if (into && joined) {
        note(into);
        reopen({ ...into, program: joined });
      } else {
        const saved = save(),
          program = drawnTool(d, drawScale);
        commit({
          steps: [
            ...saved,
            { id: `l${nextKey++}`, title: titleOf(d.kind), program, state: {}, place: drawInto },
          ],
        });
        follow.current = undefined;
        open(program, {}, saved.length, drawInto);
      }
    });
    if (d.kind === "text") {
      if (joined) flushSync(() => go(piecesOf(joined).at(-1) ?? null));
      const boxes = cardRef.current?.querySelectorAll<HTMLInputElement>(".ts-text input");
      boxes?.[boxes.length - 1]?.select();
    }
  }

  // ---------- Moving the whole step ----------
  const sits =
    !!active &&
    !inside &&
    !handDrawing &&
    (!streaming || !!job?.refine) && // its position stays in the panel while it is reworked
    isTool(active.program) &&
    !isBackground(active.program);
  const framed = sits && !streaming;
  const outline = useOutline(sits ? previewG : null);
  const placed =
    outline && repivot(active?.place, outline.x + outline.w / 2, outline.y + outline.h / 2);
  const setPlace = (place: Place) => setActive((a) => a && { ...a, place });
  const typedPlace = (place: Place) => {
    noteEdit();
    setPlace(place);
  };
  const several = () => (previewG?.querySelectorAll("[data-part]").length ?? 0) > 1; // visible pieces only
  useListeners(previewG, {
    pointerdown: (e: PointerEvent) => {
      tap.current = e.button
        ? null
        : {
            piece: (e.target as Element).closest("[data-part]")?.getAttribute("data-part") ?? null,
            at: [e.clientX, e.clientY],
          };
      if (
        e.button ||
        grab.current ||
        !svg ||
        !previewG ||
        streaming ||
        (e.target as Element).closest("[data-backdrop]")
      )
        return; // a background is fixed to the canvas edges
      const [x, y] = toLocal(svg, e),
        b = previewG.getBBox();
      grab.current = {
        id: e.pointerId,
        x,
        y,
        place: repivot(active?.place, b.x + b.width / 2, b.y + b.height / 2),
        moved: false,
      };
      previewG.setPointerCapture(e.pointerId);
    },
    pointermove: (e: PointerEvent) => {
      const g = grab.current;
      const over =
          !e.buttons && e.pointerType === "mouse" && !streaming && several()
            ? (e.target as Element).closest("[data-part]")
            : null,
        tag = tagRef.current;
      if (tag) {
        tag.textContent =
          over && over.getAttribute("data-part") !== inside ? over.getAttribute("data-name") : "";
        const s = stage?.getBoundingClientRect();
        if (s) tag.style.translate = `${e.clientX - s.left + 14}px ${e.clientY - s.top + 16}px`;
      }
      if (!g || g.id !== e.pointerId || !svg || inside) return; // inside a piece, only its knobs move
      const [x, y] = toLocal(svg, e),
        dx = x - g.x,
        dy = y - g.y;
      if (!g.moved) {
        if (Math.hypot(dx, dy) < 6 * unit) return;
        g.moved = true;
        note();
      }
      setPlace({ ...g.place, x: Math.round(g.place.x + dx), y: Math.round(g.place.y + dy) });
    },
    pointerleave: () => {
      if (tagRef.current) tagRef.current.textContent = "";
    },
    // A click zooms into a piece.
    // The second click of a double click is ignored: the view has moved, so it would hit something else.
    click: (e: MouseEvent) => {
      const t = tap.current;
      tap.current = null;
      if (
        !t?.piece ||
        streaming ||
        handDrawing ||
        comparing ||
        e.shiftKey ||
        e.detail > 1 ||
        Math.hypot(e.clientX - t.at[0], e.clientY - t.at[1]) > 5
      )
        return;
      if (tagRef.current) tagRef.current.textContent = "";
      if (t.piece !== inside && several()) go(t.piece);
    },
  });
  function reorder(by: 1 | -1) {
    const i = active?.editing;
    if (i == null) return;
    if (joining((now) => now.reorder(by))) return;
    rearrange((ls) => nudged(ls, i, by) ?? ls);
  }
  function duplicate() {
    if (!active) return duplicateSelection();
    if (!isTool(active.program) || joining((now) => now.duplicate())) return;
    const ls = save();
    addCopies([ls[active.editing ?? ls.findIndex((l) => !steps.includes(l))]], ls);
  }
  /** Adds copies of steps on top, a little way off, and picks them. */
  function addCopies(from: Step[], ls: Step[], times = 1) {
    const by = (times * 40 * Math.min(canvas.w, canvas.h)) / 1000,
      across = { ...repivot(undefined, 500, 500), x: by, y: by };
    const copies = ownGroups(
      from
        .filter((l) => !isBackground(l.program)) // a second background would cover the drawing
        .map((l) => ({ ...l, id: `l${nextKey++}`, place: placeWithin(across, l.place) })),
      () => `g${nextKey++}`,
    );
    if (!copies.length) return;
    const next = [...ls, ...copies];
    commit({ steps: next });
    select(
      copies.map((l) => l.id),
      next,
    );
  }
  const copied = useRef<{ from: Step[]; times: number }>({ from: [], times: 0 });
  function copy() {
    const tool = openTool();
    if (tool ? !isTool(tool.program) : !selection.length) return;
    const { program = "", state = {}, place } = tool ?? {};
    copied.current = {
      from: tool ? [{ id: "", title: titleIn(program, "Step"), program, state, place }] : selection,
      times: 0,
    };
    setStatus("Copied.");
  }
  function paste() {
    if (!copied.current.from.length || sizing) return;
    copied.current.times++;
    addCopies(copied.current.from, putBack().ls, copied.current.times);
  }
  function selectAll() {
    if (sizing) return;
    const { ls } = putBack(),
      seen = ls.filter((l) => !l.hidden);
    if (seen.length)
      select(
        seen.map((l) => l.id),
        ls,
      );
  }
  /** Changes the list of steps. The open tool stays as it is, unless its step is among `away`: that one is saved and closed first.
   *  `afresh` saves the open step first and opens it again, for a change to the step itself. `moved` are the steps that change places. `now` gives the ids steps have once it is saved. */
  function rearrange(
    change: (ls: Step[], at: (i: number) => number, now: (ids: string[]) => string[]) => Step[],
    away: string[] = [],
    afresh = false,
    moved: string[] = [],
  ) {
    const tool = openTool(),
      opened = active?.editing == null ? OPEN : steps[active.editing].id;
    if (tool && !sizing && !afresh && !away.includes(opened)) {
      const next = change(
        steps,
        (i) => i,
        (ids) => ids,
      );
      if (next === steps) return;
      note({ ...tool, doc: history.doc });
      lastEdit.current = 0; // the next edit is an undo step of its own
      commit({ steps: next });
      // A new tool stays over the steps that were under it, apart from the ones being moved.
      const under = steps
        .slice(0, spot)
        .findLast((l) => !moved.includes(l.id) && next.some((n) => n.id === l.id));
      return follows(
        next,
        tool.above && next.slice(next.findIndex((l) => l.id === under?.id) + 1).map((l) => l.id),
      );
    }
    keepSize();
    const { ls, was } = putBack();
    const now = (ids: string[]) =>
      steps.flatMap((l, i) => (ids.includes(l.id) ? [ls[nowAt(ls, i)].id] : []));
    const next = change(ls, (i) => nowAt(ls, i), now);
    commit({ steps: next });
    if (!was || now(away).includes(was)) return;
    ideasMove(active?.key, nextKey); // the key open() is about to assign
    select([was], next);
  }
  function moveSteps(ids: string[], to: number, into?: string | null) {
    const same = again(ids);
    if (streaming || kept((now) => now.moveSteps(same(now), to, into))) return;
    rearrange((ls, at, now) => moveTo(ls, now(ids), at(to), into), [], false, ids);
  }
  function deleteSteps(ids: string[]) {
    const same = again(ids);
    if (streaming || kept((now) => now.deleteSteps(same(now)))) return;
    // Its button goes too, so the keyboard carries on from the step beside it.
    focusStep(
      steps.findLast(
        (l, i) => !ids.includes(l.id) && i < steps.findLastIndex((x) => ids.includes(x.id)),
      ) ?? steps.find((l) => !ids.includes(l.id)),
    );
    rearrange((ls, _, now) => ls.filter((l) => !now(ids).includes(l.id)), ids);
    setStatus(
      ids.length > 1
        ? `Deleted ${ids.length}. Undo brings them back.`
        : "Deleted. Undo brings it back.",
    );
  }
  function hideSteps(ids: string[], hidden: boolean) {
    const same = again(ids);
    if (streaming || kept((now) => now.hideSteps(same(now), hidden))) return;
    if (hidden) setSelectedIds((all) => all.filter((id) => !ids.includes(id)));
    rearrange(
      (ls, _, now) => ls.map((l) => (now(ids).includes(l.id) ? { ...l, hidden } : l)),
      hidden ? ids : [],
    );
  }
  function renameGroup(id: string, name: string) {
    if (!name || streaming || kept((now) => now.renameGroup(id, name))) return;
    rearrange((ls) => ls.map((l) => (l.group?.id === id ? { ...l, group: { id, name } } : l)));
  }
  function rename(i: number, title: string) {
    if (!title || title === steps[i].title || kept((now) => now.rename(i, title))) return;
    rearrange(
      (ls, at) =>
        ls.map((l, n) =>
          n === at(i)
            ? {
                ...l,
                title,
                program: l.program.replace(
                  /(\bTool\(\s*)"(?:[^"\\]|\\.)*"/,
                  (_, start) => start + JSON.stringify(title),
                ),
              }
            : l,
        ),
      [],
      active?.editing === i,
    );
  }

  // ---------- Several steps at once ----------
  const selection = useMemo(() => {
    const now =
      active || handDrawing || streaming ? [] : steps.filter((l) => selectedIds.includes(l.id));
    return now.length > 1 ? now : []; // undo may have removed the others
  }, [active, handDrawing, streaming, steps, selectedIds]);
  const movable = useMemo(
    () =>
      selection
        .filter((l) => !isBackground(l.program))
        .map((l) => ({ el: slots[l.id] ?? null, place: l.place })),
    [selection, slots],
  );
  const some = selection.length > 0;
  useEffect(() => (some ? () => setMoving(null) : undefined), [some]); // clear a drag that a shortcut interrupted
  const selectionBox = useSelectionBox(movable);
  const still =
    selectionBox &&
    repivot(undefined, selectionBox.x + selectionBox.w / 2, selectionBox.y + selectionBox.h / 2);
  /** Saves and closes the open tool. Returns the steps, and the id it was saved under. */
  function putBack() {
    const ls = save(),
      was = active?.editing != null ? ls[active.editing] : ls.find((l) => !steps.includes(l));
    setActive(null);
    return { ls, was: active ? was?.id : undefined };
  }
  function select(ids: string[], ls = steps) {
    const one = ids.length === 1 ? ls.findIndex((l) => l.id === ids[0]) : -1;
    follow.current = false; // a saved step doesn't start following the time again
    if (one >= 0) return open(ls[one].program, ls[one].state, one, ls[one].place); // one step on its own opens as a tool
    setSelectedIds(ids);
    setStatus("");
  }
  /** Shift-click: adds a step to the selection, or takes it out. */
  function toggle(i: number) {
    if (kept((now) => now.toggle(i)) || active?.editing === i) return;
    keepSize();
    setHandDrawing(null);
    const { id } = steps[i],
      { ls, was } = putBack(),
      now = was ? [was] : selection.map((l) => l.id);
    select(now.includes(id) ? now.filter((x) => x !== id) : [...now, id], ls);
  }
  /** Picks a whole group. With Shift, adds it to the selection, or takes it out. */
  function pickAll(ids: string[], more: boolean) {
    const same = again(ids);
    if (kept((now) => now.pickAll(same(now), more))) return;
    keepSize();
    setHandDrawing(null);
    const at = ids.map((id) => steps.findIndex((l) => l.id === id)),
      { ls, was } = putBack(),
      now = at.map((i) => ls[nowAt(ls, i)].id),
      had = !more ? [] : was ? [was] : selection.map((l) => l.id);
    select(
      now.every((id) => had.includes(id))
        ? had.filter((id) => !now.includes(id))
        : [...new Set([...had, ...now])],
      ls,
    );
  }
  /** The group the selection is all of, if it is one. */
  const oneGroup =
    selection[0]?.group &&
    selection.every((l) => l.group?.id === selection[0].group?.id) &&
    selection.length === steps.filter((l) => l.group?.id === selection[0].group?.id).length
      ? selection[0].group
      : undefined;
  function group() {
    if (!selection.length || oneGroup) return;
    const next = grouped(
      steps,
      selection.map((l) => l.id),
      { id: `g${nextKey++}`, name: newGroupName(steps) },
    );
    if (next === steps) return setStatus("A background stays at the back, so it can't be grouped.");
    commit({ steps: regrouped(next, []) });
  }
  function ungroup() {
    const id = (oneGroup ?? (active?.editing != null ? steps[active.editing]?.group : undefined))
      ?.id;
    if (id) rearrange((ls) => ls.map((l) => (l.group?.id === id ? { ...l, group: undefined } : l)));
  }
  /** These steps, with everything they are grouped with. */
  const family = (ids: string[]) => {
    const groups = steps.flatMap((l, i) =>
      l.group && ids.includes(active?.editing === i ? OPEN : l.id) ? [l.group.id] : [],
    );
    return [
      ...new Set([
        ...ids,
        ...steps.flatMap((l, i) =>
          l.group && groups.includes(l.group.id) ? [active?.editing === i ? OPEN : l.id] : [],
        ),
      ]),
    ];
  };
  /** Backgrounds stay at the canvas edges, so they are never moved with the rest. */
  const moved = (ls: Step[], ids: string[], place: Place) =>
    ls.map((l) =>
      ids.includes(l.id) && !isBackground(l.program)
        ? { ...l, place: placeWithin(place, l.place) }
        : l,
    );
  function moveSelection(place: Place, join = false) {
    setMoving(null);
    commit(
      {
        steps: moved(
          steps,
          selection.map((l) => l.id),
          place,
        ),
      },
      join,
    );
  }
  const duplicateSelection = () => addCopies(selection, steps);
  function deleteSelection() {
    commit({ steps: steps.filter((l) => !selection.includes(l)) });
    setStatus(`Deleted ${selection.length}. Undo brings them back.`);
  }
  function letGo() {
    pressed.current = null;
    grab.current = null;
    setBox(null);
    setMoving(null);
    setGrip((n) => n + 1);
  }
  /** Moves focus to a step before the selection's card closes and drops it. */
  const focusStep = (l: Step | undefined) => {
    const row = (id: string | undefined) =>
      stepsRef.current?.querySelector<HTMLElement>(`[data-row="${id}"] .st-step`);
    // In a group that is shut, only the group's own row is there.
    (row(l?.id) ?? row(l?.group?.id))?.focus({ preventScroll: true });
  };
  const carried = ([ax, ay]: readonly [number, number], e: PointerEvent): Place => {
    const [x, y] = toLocal(svg!, e);
    return {
      ...(still ?? repivot(undefined, 500, 500)),
      x: Math.round(x - ax),
      y: Math.round(y - ay),
    };
  };
  const boxed = (p: Press, e: PointerEvent) => {
    const [x, y] = toLocal(svg!, e),
      [ax, ay] = p.at,
      b = { x: Math.min(x, ax), y: Math.min(y, ay), w: Math.abs(x - ax), h: Math.abs(y - ay) };
    return {
      ...b,
      hits: family([
        ...new Set([
          ...(!e.shiftKey ? [] : active ? [OPEN] : selection.map((l) => l.id)),
          ...p.lines.flatMap(([id, lines]) => (touches(lines, b) ? [id] : [])),
        ]),
      ]),
    };
  };
  useListeners(stage, {
    pointerdown: (e: PointerEvent) => {
      const el = e.target as Element,
        id = el.closest("[data-layer]")?.getAttribute("data-layer"),
        now = selection.map((l) => l.id);
      // A background is canvas to draw a box on, not a step to drag.
      const stepId = steps.find(
        (l) =>
          l.id === id &&
          !el.closest("[data-backdrop]") &&
          (now.includes(l.id) || !isBackground(l.program)),
      )?.id;
      if (pressed.current) return; // ignore a second finger
      if (svg?.parentElement?.hasAttribute("data-flying")) return; // the view is still moving
      dragged.current = false;
      if (
        e.button ||
        !svg ||
        streaming ||
        handDrawing ||
        sizing ||
        comparing ||
        el.closest(".st-panel, .ts-about, .st-over, .st-whole") ||
        (!stepId && el.closest(".st-preview") && !el.closest("[data-backdrop]"))
      )
        return;
      if (e.pointerType === "touch" && !el.closest(".st-board")) return; // a finger beside the canvas scrolls
      pressed.current = {
        id: e.pointerId,
        at: toLocal(svg, e),
        from: [e.clientX, e.clientY],
        ids: stepId ? (now.includes(stepId) ? now : family([stepId])) : null, // a group moves as one
        moved: false,
        lines: [],
      };
    },
    pointermove: (e: PointerEvent) => {
      const p = pressed.current;
      if (!p || p.id !== e.pointerId || !svg || !stage) return;
      if (!e.buttons) return letGo(); // released outside the window
      if (!p.moved) {
        if (inside) return; // no selection box while zoomed in
        if (
          Math.hypot(e.clientX - p.from[0], e.clientY - p.from[1]) <
          (e.pointerType === "touch" ? 10 : 4)
        )
          return; // touch needs a larger threshold
        p.moved = dragged.current = true;
        stage.setPointerCapture(e.pointerId);
        if (p.ids?.includes(OPEN)) {
          const { was } = putBack(); // the open one is in the group, so it goes along
          p.ids = p.ids.flatMap((id) => (id !== OPEN ? [id] : was ? [was] : []));
        }
        const openTool =
          active && previewG && !isBackground(active.program) ? [[OPEN, previewG] as const] : [];
        if (!p.ids)
          p.lines = [
            ...openTool,
            ...steps.flatMap((l, i) => {
              const g = slots[l.id];
              return g && active?.editing !== i && !l.hidden && !isBackground(l.program)
                ? [[l.id, g] as const]
                : [];
            }),
          ].map(([id, g]) => [id, linesOf(g, svg)]);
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
        // A click on empty canvas lets go of what is picked out first, then zooms out, then puts the tool down.
        if (!(e.target as Element).closest(".st-preview")) {
          if (detail) shut();
          else if (inside) go(null);
          else if (active) apply();
        }
        return setSelectedIds([]);
      }
      if (p.ids) {
        // Use the release position: the last move may not have rendered.
        const place = carried(p.at, e),
          { ls } = putBack(),
          next = moved(ls, p.ids, place);
        commit({ steps: next });
        return select(p.ids, next);
      }
      const { hits } = boxed(p, e);
      if (hits.length === 1 && hits[0] === OPEN) return;
      if (!hits.length) return setSelectedIds([]);
      const { ls, was } = putBack();
      select(
        hits.flatMap((id) => (id !== OPEN ? [id] : was ? [was] : [])),
        ls,
      );
    },
    pointercancel: (e: PointerEvent) => {
      if (pressed.current?.id === e.pointerId) letGo();
    },
  });

  // What was said goes to the model as it was heard: it is good at telling what a rambling sentence settled on.
  const {
    voice,
    start: startVoice,
    stop: stopVoice,
    cancel: cancelVoice,
  } = useVoice(speechModel, {
    onText: setPrompt,
    onEnd: (text) => {
      setPrompt("");
      void ask(text);
    },
    onStopped: (message, text) => {
      setPrompt(text);
      setStatus(message, !text);
    },
  });
  const listening = voice !== "off";
  function listen() {
    if (kept((now) => now.listen())) return;
    if (listening) return stopVoice();
    setPrompt("");
    setStatus("");
    void startVoice();
  }
  const askBox = useRef<HTMLTextAreaElement>(null);
  const typed = useRef(false); // something was typed in it since the last request
  useEffect(() => {
    // The newest words stay in sight.
    if (listening && askBox.current) askBox.current.scrollTop = askBox.current.scrollHeight;
  }, [listening, prompt]);
  const voiceKey = useIsMac() ? "⌥V" : "Alt+V";
  // Hovering or focusing a knob highlights its row in the card, and the other way round.
  useEffect(() => {
    let on = "";
    const light = (e: Event) => {
      const id =
        (e.target as Element | null)?.closest?.("[data-knob]")?.getAttribute("data-knob") ?? "";
      if (id === on) return;
      document.querySelectorAll(".is-linked").forEach((el) => el.classList.remove("is-linked"));
      on = id;
      // One knob can have two rows, like the length and angle of a clock hand.
      for (const one of id.split(" ").filter(Boolean))
        document
          .querySelectorAll(`[data-knob~="${CSS.escape(one)}"]`)
          .forEach((el) => el.classList.add("is-linked"));
    };
    document.addEventListener("pointerover", light);
    document.addEventListener("focusin", light);
    // A finger that has let go points at nothing.
    const lifted = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") light(new Event("lifted"));
    };
    document.addEventListener("pointerup", lifted);
    document.addEventListener("pointercancel", lifted);
    return () => {
      document.removeEventListener("pointerup", lifted);
      document.removeEventListener("pointercancel", lifted);
      document.removeEventListener("pointerover", light);
      document.removeEventListener("focusin", light);
    };
  }, []);

  const refining = job?.refine ?? false;
  const comparing = !!active && uiOf(active.program)?.typeName === "Compare";
  /** Index in toolPast of the tool the open options were made from. */
  const origin = comparing ? toolPast.findLastIndex((s) => isTool(s.program)) : -1;
  /** What to return to if a new step fails to arrive. */
  const movedFrom = useRef<(Base & { key?: number }) | null>(null);
  const stepBack = () => {
    const b = movedFrom.current;
    movedFrom.current = null;
    follow.current = b?.follow;
    const key = nextKey; // the key open() is about to assign
    if (!b) return setActive(null);
    open(b.program, b.state, b.editing, b.place);
    ideasMove(b.key, key);
  };
  /** Stop, Discard, Back and Escape. A saved step keeps its edits, and undo restores a discarded tool. */
  function close() {
    // Stop and Discard share a position, so ignore a click that lands just after the request ends.
    if (!streaming && Date.now() - jobEnded.current < 600) return;
    if (streaming) jobEnded.current = Date.now();
    cancelVoice();
    abort.current?.abort();
    setJob(null);
    if (streaming) {
      setPrompt("");
      setAfter("stopped");
      if (!refining) stepBack();
      return;
    }
    if (joining((now) => now.close())) return;
    const tool = openTool();
    if (origin >= 0) {
      if (tool) setToolFuture((f) => [tool, ...f]);
      setToolPast(toolPast.filter((s, i) => i < origin || s.doc));
      return reopen(toolPast[origin]);
    }
    if (active?.editing != null) save();
    else if (tool && !sizing) {
      setDropped(discards);
      putAway({ tool, past: toolPast, future: toolFuture, doc: history.doc, by: "discard" });
      setStatus("Discarded. Undo brings it back.");
      ideasBefore();
    }
    setActive(null);
  }
  const making = job && (job.refine ? "rework" : stageOf(active?.program ?? ""));
  /** What is being made right now, in words: one string for Pip's tag, the card and screen readers. */
  const busy = making
    ? ((making === "draw" || making === "knobs") && newestPiece(active?.program ?? "")) ||
      STAGES[making]
    : "";
  const pipMode: PipMode =
    after ??
    (making
      ? making === "edit"
        ? "wait"
        : making
      : voice === "writing"
        ? "writing"
        : voice === "listening"
          ? "listening"
          : prompt
            ? "awake"
            : "asleep");
  const pipSays =
    after === "oops"
      ? "That didn't work"
      : after
        ? comparing
          ? "Pick one"
          : after === "done" &&
              active &&
              isTool(active.program) &&
              piecesNow(active.program, active.state).length > 1
            ? "Click a piece"
            : /Handle\(/.test(active?.program ?? "")
              ? "Drag the knobs"
              : "Ready"
        : busy;
  const progress = making &&
    making !== "rework" &&
    making !== "options" &&
    making !== "canvas" &&
    making !== "edit" && <ProgressList stage={making} now={busy} program={active?.program ?? ""} />;

  const host: StudioHost = {
    previewLayer: previewG,
    handleLayer: streaming || handDrawing ? null : handleG, // knobs appear once they can be dragged
    canvas: trial?.size ?? canvas,
    unit: unit / (active?.place?.scale ?? 1),
    turn: -(active?.place?.rotate ?? 0),
    place: active?.place,
    zoom: { piece: inside, away, go, detail, show },
    sizing: trySize,
    resize,
    position: {
      place: placed,
      set: typedPlace,
      order: reorder,
      duplicate,
      canRaise: active?.editing != null && !!nudged(steps, active.editing, 1),
      canLower: active?.editing != null && !!nudged(steps, active.editing, -1),
    },
    busy: busy && `${busy}…`,
    progress,
    editing: active?.editing != null,
    follow,
    ticking,
    scroll,
    mixed,
    note: () => note(),
    back: origin >= 0,
    cancel: close,
    program: active?.program,
    compareLayer: compareEl,
    streaming,
    state: active ? { ...active.state, ...liveState.current } : undefined,
    drawingMarkup: snapshot,
    // Opens the option's tool with its values, which Compare has merged over the person's own.
    pick: (program, state) => {
      if (streaming) return;
      note();
      // Compare cuts the option's program without its drawnByHand record, so add that back.
      const kept = withLedger(
        program,
        handOf(active?.program ?? "").filter((sh) => piecesOf(program).includes(sh)),
      );
      reopen({ program: kept, state, place: active?.place, above: active?.above });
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
    const ls = save(); // so undo restores the step with its latest edits
    commit({ steps: ls.filter((_, i) => i !== active.editing) });
    setActive(null);
    setStatus("Deleted. Undo brings it back.");
  }

  // The drawing outlives the page: it is put away when the page goes, and taken out when it is back.
  const keep = useRef<() => Kept | null>(() => null);
  useEffect(() => {
    keep.current = () => {
      const tool = job && !job.refine ? null : openTool(); // one still arriving is not whole
      const words = prompt.trim() ? prompt : (job?.text ?? ""); // a request still being answered can be sent again
      return steps.length || tool || words || canvas.w !== HOME.w || canvas.h !== HOME.h
        ? {
            doc: history.doc,
            tool,
            // The drawing's own undo steps don't outlive the page.
            past: tool ? toolPast.filter((s) => !s.doc) : [],
            future: tool ? toolFuture.filter((s) => !s.doc) : [],
            ideas: ideasFor,
            prompt: words,
            next: nextKey,
          }
        : null;
    };
  });
  useLayoutEffect(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Kept | null;
      sessionStorage.removeItem(KEPT); // so one that can't be shown fails only once
      if (kept) {
        nextKey = Math.max(nextKey, kept.next);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the server draws the page first, and can't see this tab's storage
        setHistory({ past: [], doc: kept.doc, future: [] });
        setPrompt(kept.prompt);
        const key = nextKey, // the key open() is about to assign
          { tool, ideas } = kept;
        if (tool) {
          open(tool.program, tool.state, tool.editing, tool.place, tool.above);
          setToolPast(kept.past);
          setToolFuture(kept.future);
          follow.current = tool.follow;
        }
        setIdeas(ideas && { ...ideas, key: tool ? key : ideas.key });
      }
    } catch {} // storage is off, or holds something else: start empty
    const putAside = () => {
      const now = keep.current();
      try {
        if (now) sessionStorage.setItem(KEPT, JSON.stringify(now));
        else sessionStorage.removeItem(KEPT);
      } catch {}
    };
    // Closing the tab does lose it, and the page can't tell closing from reloading, so the browser asks.
    const stay = (e: BeforeUnloadEvent) => {
      if (keep.current() || drawControl.current?.started()) e.preventDefault();
    };
    window.addEventListener("pagehide", putAside);
    window.addEventListener("beforeunload", stay);
    return () => {
      window.removeEventListener("pagehide", putAside);
      window.removeEventListener("beforeunload", stay);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the page opens

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e) => {
      const el = e.target as HTMLElement | null,
        typing = !!el?.closest?.(
          "input:not([type=checkbox], [type=range], [type=color]), textarea, select, [contenteditable]",
        );
      if (e.key === "Escape") {
        // One step back out at a time: voice, the box being typed in, a drag, the value picked out, the piece, the tool.
        if (listening && !streaming) {
          cancelVoice();
          setPrompt("");
        } else if (typing && !streaming) {
          if (el?.closest(".ts-details")) shut();
          if (document.activeElement === el) el?.blur();
        } else if (pressed.current?.moved || moving) letGo();
        else if (active && !streaming && press.current === "noted" && toolPast.length) {
          // Remounting the tool ends the drag, with everything where it was.
          press.current = null;
          grab.current = null;
          setToolPast((p) => p.slice(0, -1));
          reopen(toolPast[toolPast.length - 1]);
        } else if (detail && active && !streaming) shut();
        else if (inside && !streaming) go(null);
        else if (active || streaming) close();
        else if (selection.length) setSelectedIds([]);
        else leave();
        return;
      }
      // By its place on the keyboard: Option turns V into √ on a Mac.
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === "KeyV") {
        e.preventDefault();
        if (e.repeat || streaming || voice === "writing") return;
        askBox.current?.focus({ preventScroll: true }); // keeps what was typed elsewhere, and Enter sends
        return listen();
      }
      if (listening && e.key === "Enter" && !el?.closest("button, a, input, textarea, select"))
        return stopVoice();
      const key = e.key.toLowerCase();
      // Right after sending, the ask box is empty and has nothing of its own to undo.
      const undoing =
        el === askBox.current &&
        !prompt &&
        !typed.current &&
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        key === "z";
      if ((typing && !undoing) || listening || streaming) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.shiftKey && key === "g") {
        e.preventDefault();
        return ungroup();
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !handDrawing) {
        if (key === "c" && String(getSelection())) return; // words, not shapes
        const act = { a: selectAll, c: copy, d: duplicate, g: group, v: paste }[key];
        if (act) {
          e.preventDefault();
          act();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const [ax, ay] = ARROWS[e.key] ?? [0, 0];
      if ((ax || ay) && !handDrawing && !inside && !el?.closest("input, summary, [role=slider]")) {
        const by = e.shiftKey ? 10 : 1;
        const to = (p: Place) => ({ ...p, x: p.x + ax * by, y: p.y + ay * by });
        if (active ? !placed : !still) return;
        e.preventDefault();
        if (active) typedPlace(to(placed!));
        else moveSelection(to(still!), e.repeat); // holding the key is one change
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && active && !handDrawing && !sizing) {
        e.preventDefault();
        const out = inside && cardRef.current?.querySelector<HTMLElement>(".ts-out");
        if (out) return out.click(); // inside a piece, it is that piece
        return active.editing != null ? remove() : close();
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selection.length) {
        e.preventDefault();
        return deleteSelection();
      }
      const tool = DRAW_TOOLS.find((t) => t.key === e.key.toUpperCase());
      if (tool && !e.repeat) {
        e.preventDefault();
        pickUp(tool.kind);
      }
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
    follow.current = false; // a saved step doesn't start following the time again
    const { id } = steps[i],
      ls = save(),
      moved = ls.findIndex((l) => l.id === id); // saving a tool that goes under others shifts them
    if (moved >= 0) i = moved;
    const { program, state, place } = ls[i];
    setHandDrawing(null);
    setStatus("");
    open(program, state, i, place);
  }

  // Opening or closing a tool removes the focused element, so move focus to the card, or back to the step.
  const wasOpen = useRef<number | null>(null);
  useEffect(() => {
    if (streaming) return;
    const at = document.activeElement,
      was = wasOpen.current;
    wasOpen.current = active && (active.editing ?? spot);
    if (at !== document.body && !at?.closest(".st-layer")) return;
    if (active)
      return cardRef.current
        ?.querySelector<HTMLElement>(".ts-where")
        ?.focus({ preventScroll: true });
    const rows = stepsRef.current?.querySelectorAll<HTMLElement>("button[data-id]");
    if (was != null && rows)
      ([...rows].find((r) => r.dataset.at === String(was)) ?? rows[rows.length - 1])?.focus({
        preventScroll: true,
      });
  }, [streaming, active, spot]);

  /** base: the tool to change, or null to make a new one. */
  async function ask(text: string, base = openTool(), as?: As) {
    // Finishing the path changes the open tool only when it was being drawn into it.
    if (!text.trim() || kept((now) => now.ask(text, handDrawing?.into ? undefined : base))) return;
    let past = toolPast; // undo history of the tool being changed
    if (base && base.editing !== (active ? active.editing : undefined)) {
      follow.current = base.follow;
      open(base.program, base.state, base.editing, base.place, base.above);
      past = [];
    }
    // A request while a canvas size is being tried out applies that size.
    let size = canvas;
    if (base && uiOf(base.program)?.typeName === "Canvas") {
      if (trial) {
        size = trial.size;
        resize(size);
      }
      base = null;
    }
    setHandDrawing(null);
    // While zoomed into a piece, a request is about that piece.
    let within =
      base && inside && base.editing === active?.editing && piecesOf(base.program).includes(inside)
        ? inside
        : null;
    if (within) setDetail(undefined);
    else {
      go(null);
      leave(); // what is being made has to be in view
    }
    const selected = selection.map((l) => steps.indexOf(l) + 1);
    setSelectedIds([]);
    letGo(); // a request can be sent in the middle of a drag
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setStatus("");
    setAfter(null);
    // What was offered stays until there is something new to offer. A question has its answer now.
    setIdeas((f) => (f?.question ? (f.before ?? null) : f));
    setOffer(null);
    setJob({ text, refine: !!base });
    if (!base) {
      liveState.current = {};
      follow.current = undefined;
      setActive(null);
    }
    const key = nextKey++;
    let saved: Step | null = null; // the tool this request moved on from
    movedFrom.current = null;
    let above: string[] | undefined; // the steps the new one goes under
    const show = (program: string) => {
      if (!base) setActive({ key, program, state: {}, editing: null, above });
    };
    // Only a tool, or options made from one, can be moved on from, and not when the person said they meant a change.
    const canMoveOn = () =>
      !!base && as !== "change" && (isTool(base.program) || past.some((s) => isTool(s.program)));
    /** Saves the open tool as a step, and makes the reply a tool of its own. */
    const moveOn = () => {
      const next = settled(base),
        i = next === steps ? (base?.editing ?? -1) : next.findIndex((l) => !steps.includes(l));
      if (next !== steps) commit({ steps: next });
      saved = next[i] ?? null;
      const back = saved && {
        program: saved.program,
        state: saved.state,
        editing: i,
        place: saved.place,
        follow: base?.follow,
        key: active?.key,
      };
      movedFrom.current = back;
      base = null;
      within = null;
      past = [];
      liveState.current = {};
      follow.current = undefined;
      setActive(null);
      go(null);
      leave();
      setJob({ text, refine: false });
    };
    // Measured positions, so the model doesn't have to work them out from the programs.
    const round = (b: Box | null) =>
      b && {
        x: Math.round(b.x),
        y: Math.round(b.y),
        w: Math.round(b.w),
        h: Math.round(b.h),
        centre: [Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2)],
      };
    /** The step each number stands for in this request. A new tool that isn't saved yet has none, but counts where it will go. */
    const numbered: (string | undefined)[] = steps.map((l) => l.id),
      newAt = base && base.editing == null ? spotFor(steps, base.program, base.above) : null;
    if (newAt != null) numbered.splice(newAt, 0, undefined);
    const numberOf = (l: Step) => numbered.indexOf(l.id) + 1;
    const openId = base?.editing != null ? steps[base.editing]?.id : undefined;
    const boxes = new Map(
      steps.map((l) => [l.id, measured([{ el: slots[l.id] ?? null, place: l.place }])]),
    );
    const openBox =
      base &&
      (openId && active?.editing !== base.editing
        ? boxes.get(openId)
        : measured([{ el: previewG, place: base.place }]));
    const about = ({ program, state }: { program: string; state: State }) => ({
      title: titleIn(program, "Step"),
      pieces: piecesNow(program, state).map(words),
      background: isBackground(program) || undefined,
    });
    // One list of what is on the canvas, bottom to top, in the order the steps are numbered.
    const scene = {
      steps: steps.map((l) => ({
        step: numberOf(l),
        ...(l.id === openId ? { open: true } : { ...about(l), ...round(boxes.get(l.id) ?? null) }),
        hidden: l.hidden || undefined,
        group: l.group?.name,
      })),
      openTool: base && {
        step: (base.editing ?? newAt ?? 0) + 1,
        saved: base.editing != null,
        ...about(base),
        ...round(openBox ?? null),
      },
      selected: selected.length ? selected : undefined,
    };
    /** The reply revises a saved step: open that step, so the change lands on it. */
    const turnTo = (on: number | undefined) => {
      const id = on ? numbered[on - 1] : undefined;
      if (as === "next" || !id || id === openId) return false;
      const next = settled(base),
        i = next.findIndex((l) => l.id === id);
      if (i < 0) return false;
      if (next !== steps) commit({ steps: next });
      const l = next[i],
        to: Base = {
          program: l.program,
          state: l.state,
          editing: i,
          place: l.place,
          follow: false,
        };
      base = to;
      within = null;
      past = [];
      turned = true;
      open(l.program, l.state, i, l.place);
      follow.current = false;
      setJob({ text, refine: true });
      return true;
    };
    let turned = false;
    /** Acts on what the first line of the reply says it is about. */
    const steer = (soFar: string) => {
      if (turned) return;
      const { step, on, under } = aimOf(soFar);
      if (step === "change") turnTo(on);
      else if (step === "next") {
        if (canMoveOn()) moveOn();
        above = under
          ? numbered
              .slice(under - 1)
              .flatMap((id) => (id && id !== openId ? id : (saved?.id ?? [])))
          : undefined; // the open tool has a new id once it is saved
      }
    };
    try {
      const res = await fetch("/api/studio", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: text,
          canvas: edgesOf(size),
          scene,
          drawing: steps.flatMap((l) =>
            l.id === openId
              ? []
              : [{ step: numberOf(l), ...asSent(l.program, l.state), place: l.place }],
          ),
          current: base && asSent(base.program, base.state),
          inside: within || undefined,
          as,
          recent: recent.current,
        }),
        signal: ctrl.signal,
      });
      let program = "";
      if (
        res.status === 503 &&
        /THESYS_API_KEY/.test(
          (
            await res
              .clone()
              .json()
              .catch(() => null)
          )?.error?.message ?? "",
        )
      ) {
        const sample = sampleFor(text);
        if (!sample) {
          setStatus(
            'No API key yet, so only the sample tools work. Try "a clock face", or add THESYS_API_KEY to .env and restart.',
          );
          setPrompt((now) => now || text);
          return;
        }
        // Samples don't say whether they are a next step, so compare titles.
        if (canMoveOn() && base && titleIn(sample.program, "") !== titleIn(base.program, ""))
          moveOn();
        setStatus("No API key yet: this is a sample tool.");
        // Stream it line by line, as a model would.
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
        let answered = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          program += value;
          const failed = program.indexOf(STREAM_ERROR);
          if (failed >= 0) {
            // the rest of the stream is the error message
            for (let more = await reader.read(); !more.done; more = await reader.read())
              program += more.value;
            throw new Error(program.slice(failed + 1));
          }
          const soFar = programIn(program);
          steer(soFar);
          show(soFar);
          // Gateway can go on for seconds correcting an answer that already works.
          if (progressOf(program).answered && isUsable(uiOf(soFar))) {
            answered = true;
            void reader.cancel().catch(noop);
            break;
          }
        }
        if (!answered && !progressOf(program).ended)
          throw new Error("The reply was cut off before it was finished. Ask again.");
      }
      if (ctrl.signal.aborted) return;
      program = named(programIn(program));
      steer(program);
      const aim = aimOf(program);
      // It revised a step without saying which: the only one with that title.
      if (!base && aim.step === "change" && isTool(program)) {
        const same = steps.filter((l) => l.title === titleIn(program, ""));
        if (same.length === 1) turnTo(steps.indexOf(same[0]) + 1);
      }
      if (!isUsable(uiOf(program)))
        throw new Error(
          "That reply couldn't be turned into a tool. Ask again, or say it another way.",
        );
      const ui = uiOf(program);
      if (ui?.typeName === "Edit" || ui?.typeName === "Command" || ui?.typeName === "Ask") {
        if (ui.typeName === "Edit") {
          const saved = settled(base),
            openNow = base && (saved.find((l) => !steps.includes(l))?.id ?? openId),
            idOf = (n: number) => {
              const id = numbered[n - 1];
              return n - 1 in numbered && (!id || id === openId) ? (openNow ?? undefined) : id;
            };
          const {
            steps: edited,
            did,
            now,
          } = applyEdit(
            saved,
            (ui.props?.actions as unknown[]).filter(isElementNode),
            idOf,
            (id) => (id === openNow ? openBox : boxes.get(id)),
            () => `l${nextKey++}`,
          );
          if (!did.length)
            throw new Error("Nothing in the drawing matched that. Try naming the step.");
          const back = openNow ? edited.findIndex((l) => l.id === now.get(openNow)) : -1;
          if (saved !== steps) commit({ steps: saved });
          commit({ steps: edited });
          flushSync(() => {
            setJob(null);
            setAfter("done");
            const l = edited[back];
            if (l && (!l.hidden || saved.find((x) => x.id === openNow)?.hidden)) {
              follow.current = false;
              ideasMove(active?.key, nextKey); // the key open() is about to assign
              open(l.program, l.state, back, l.place);
            } else setActive(null);
            setStatus(`${did.join(" ")} Undo puts it back.`);
          });
          remember(text, did.join(" "));
        } else if (ui.typeName === "Ask") {
          const list = (ui.props?.choices as unknown[]).filter((c) => typeof c === "string");
          flushSync(() => {
            setJob(null);
            setAfter("done");
            if (!base) setActive(null);
            setIdeas((f) => ({
              key: base ? active?.key : undefined,
              list: list.slice(0, 3),
              question: String(ui.props?.question),
              before: f,
            }));
          });
          remember(text, `Asked: ${ui.props?.question}`);
        } else {
          const on = Number(ui.props?.on),
            act = String(ui.props?.do);
          flushSync(() => {
            setJob(null);
            setAfter("done");
            if (!base) setActive(null);
          });
          if (act !== "undo") remember(text, act === "open" ? `Opened step ${on}` : `Did ${act}`);
          // After that has rendered, so the action sees the studio as it is now.
          setTimeout(() => {
            const now = acts.current,
              at = steps.findIndex((l) => l.id === numbered[on - 1]);
            if (act === "open" && at >= 0) now?.openStep(at);
            else if (act === "undo") now?.undo();
            else if (act === "redo") now?.redo();
            else if (act === "add" && base) now?.apply();
            else if (act === "discard" && base) now?.close();
            else if (act === "export") now?.exportSvg();
            else setStatus("There is nothing to do that to.", true);
          });
        }
        // Discard ignores a click that lands just after a request ends, but a command isn't one.
        if (ui.typeName !== "Command") jobEnded.current = Date.now();
        return;
      }
      if (ui?.typeName === "Draw" || ui?.typeName === "Canvas") {
        // Neither of these changes the open tool, so save it first.
        const next = settled(base);
        if (next !== steps) commit({ steps: next });
        flushSync(() => {
          setJob(null);
          setAfter("done");
          if (ui.typeName === "Canvas") open(program, {}, null);
          else {
            setActive(null);
            setDrawOpen(true);
            setHandDrawing({ kind: ui.props?.with as DrawKind, into: false });
          }
        });
        jobEnded.current = Date.now();
        return;
      }
      // Bring back hand-drawn pieces the reply left out, and replace its drawnByHand record with our own.
      if (base && ui?.typeName === "Tool")
        program = keepDrawn(program, asSent(base.program, base.state).program, base.state);
      else
        program = withLedger(
          program,
          base && ui?.typeName === "Compare" ? handOf(base.program) : [],
        );
      // Remove what the model got wrong, such as knobs that move nothing.
      if (!base && ui?.typeName === "Tool") program = withoutOffered(program, ideasOf(program));
      const checked = tidied(program, parse, bounds(size), base ?? undefined, text);
      program = checked.program;
      const state = base ? carryOver(base.program, program, base.state) : {};
      if (base && STARTS_FOLLOWING.test(program) && !STARTS_FOLLOWING.test(base.program))
        follow.current = undefined;
      // Flushed together, or a frame can paint before the new tool has its values.
      const opened = nextKey; // the key open() is about to assign
      flushSync(() => {
        open(
          program,
          state,
          base?.editing ?? null,
          base?.place,
          aim.step === "next" && as !== "change" ? above : base?.above,
        );
        if (within && piecesOf(program).includes(within)) go(within);
        if (base) setToolPast([...past.filter((s) => s !== base), base]);
        setJob(null);
        // On the tour, Pip reveals the knobs of a new tool one by one.
        setAfter(
          !base && ui?.typeName === "Tool" && hasKnob(program) && !stillMotion() ? "tour" : "done",
        );
        // The status and the suggestions share a line, and suggestions matter more.
        if (checked.fixed && !ideasOf(program).length) setStatus(checked.fixed);
        const list = ideasOf(program);
        setIdeas((f) => ({
          key: opened,
          list: base && !list.length ? (f?.list ?? []) : list,
          before: base ? f?.before : f,
        }));
      });
      jobEnded.current = Date.now();
      remember(
        text,
        `${aim.step === "change" || base ? "Changed" : "Made"} ${titleIn(program, "options")}`,
      );
      if (!as && aim.unsure) {
        const moved = saved as Step | null; // set inside moveOn, which the compiler can't see
        const other = numbered[(aim.on ?? 0) - 1] ?? moved?.id,
          title = steps.find((l) => l.id === other)?.title ?? moved?.title;
        if (base)
          setOffer({
            say: "Or was that a new step?",
            act: "Make it its own step",
            text,
            base,
            key: opened,
          });
        else if (other && title)
          setOffer({
            say: `Or was that a change to ${title}?`,
            act: `Change ${title} instead`,
            id: other,
            text,
            base,
            key: opened,
          });
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setStatus((err as Error).message, true);
      setPrompt((now) => now || text); // so it can be sent again or changed
      setAfter("oops");
      jobEnded.current = Date.now();
      if (!base) stepBack();
    } finally {
      if (abort.current === ctrl) setJob(null);
    }
  }

  // A queued request runs after the change before it has rendered, so it sends the current drawing.
  useEffect(() => {
    const q = queued.current;
    queued.current = null;
    if (q) void ask(q.text, q.base, q.as);
  }, [askedAgain]); // eslint-disable-line react-hooks/exhaustive-deps -- once per askAgain
  const offered = offer && active?.key === offer.key ? offer : null; // only for the tool it was made for
  // Shown with the tool they came with and after it is saved, but not while another step is open or options are being compared.
  const ideas =
    ideasFor && !comparing && (!active || active.key === ideasFor.key) ? ideasFor.list : [];
  const undoNote = !active && !failed && UNDO_NOTE.test(status) && ideas.length > 0 ? status : "";
  // Notes about the last reply give way to the suggestions after a few seconds.
  useEffect(() => {
    if (failed || !(UNDO_NOTE.test(status) || /^(Removed|No API key yet: this)/.test(status)))
      return;
    const t = setTimeout(() => setStatusText((now) => (now === status ? "" : now)), 6000);
    return () => clearTimeout(t);
  }, [status, failed]);
  /** Saves the open tool as a step and asks for a new step. */
  function nextStep(text: string, from: Base | null) {
    if (from) {
      const next = settled(from);
      if (next !== steps) commit({ steps: next });
    }
    setActive(null);
    askAgain({ text, base: null, as: "next" });
  }
  /** Redoes the request the other way it could be read. */
  function takeOffer() {
    const offer = offered;
    if (!offer) return;
    const { text, base } = offer;
    setOffer(null);
    const now = openTool();
    const putAside = () => {
      if (now)
        putAway({ tool: now, past: toolPast, future: toolFuture, doc: history.doc, by: "discard" });
    };
    if (!offer.id) {
      putAside(); // undo can bring the revised tool back
      return nextStep(text, base);
    }
    changeInstead(steps.findIndex((l) => l.id === offer.id));
    function changeInstead(i: number) {
      const l = steps[i];
      if (!l) return;
      // Undo can bring back what was made instead.
      if (now?.editing == null) putAside();
      askAgain({
        text,
        base: { program: l.program, state: l.state, editing: i, place: l.place, follow: false },
        as: "change",
      });
    }
  }

  const phase: FieldPhase = !streaming
    ? "idle"
    : refining || hasShape(active?.program ?? "")
      ? "draw"
      : "wait";
  const used = new Set(steps.map((l) => l.program));
  const suggestions = SAMPLE_TOOLS.filter((t) => !used.has(t.program));

  useEffect(() => {
    acts.current = {
      openStep,
      toggle,
      openCanvas,
      pickUp,
      ask: (text, base) => void ask(text, base),
      listen,
      apply,
      close,
      undo,
      redo,
      exportSvg,
      remove,
      duplicate,
      reorder,
      moveSteps,
      rename,
      renameGroup,
      pickAll,
      deleteSteps,
      hideSteps,
      at: idsAt,
    };
  });

  // Drawn at the open tool's own place in the stacking order.
  const preview = active && (
    <g
      key="preview"
      ref={setPreviewG}
      tabIndex={-1}
      transform={placeTransform(active.place)}
      className={streaming && !refining ? "st-preview is-arriving" : "st-preview"}
    />
  );
  const chosen = box?.hits ?? selection.map((l) => l.id);
  const placeOf = (l: Step) =>
    placeTransform(
      moving?.ids.includes(l.id) && !isBackground(l.program)
        ? placeWithin(moving.place, l.place)
        : l.place,
    );
  const canUndo =
    !streaming && !!(handDrawing || active || lastDropped("discard") || history.past.length);
  return (
    <div className="st-root" data-tour={after === "tour" || undefined}>
      <Steps
        steps={steps}
        spot={spot}
        listRef={stepsRef}
        isOn={(i) => active?.editing === i || chosen.includes(steps[i].id)}
        making={
          sizing || (active ? active.editing != null : !streaming)
            ? undefined
            : streaming && !refining
              ? null
              : titleIn(active?.program ?? "", "New")
        }
        canvas={{ w: canvasBox.w, h: canvasBox.h, isOpen: sizing }}
        busy={streaming}
        onUndo={canUndo ? undo : undefined}
        onRedo={!streaming && !handDrawing && canRedo ? redo : undefined}
        onCanvas={sizing ? undefined : () => openCanvas()}
        onStep={(i, more) => {
          if (more) return toggle(i);
          leave(); // it may be out of sight
          openStep(i);
        }}
        onMove={moveSteps}
        onRename={rename}
        onPickAll={pickAll}
        onRenameGroup={renameGroup}
        onHide={hideSteps}
        onDelete={deleteSteps}
        onDiscard={active?.editing == null ? close : undefined}
        onExport={
          (active ? isTool(active.program) : steps.length) && !streaming ? exportSvg : undefined
        }
      />

      <main className="st-main" style={{ "--ratio": view.w / view.h } as CSSProperties}>
        {/* Inert rather than removed while a tool is being made, so the layout holds still */}
        <div
          className="ui-surface ui-tools is-column st-tools"
          role="group"
          aria-label="Draw by hand"
          data-open={drawOpen || undefined}
          inert={streaming}
        >
          {DRAW_TOOLS.map((t, i) => (
            <button
              key={t.kind}
              type="button"
              className={`ui-btn is-icon${i === 2 ? " is-after-gap" : ""}`}
              aria-label={t.label}
              aria-keyshortcuts={t.key}
              data-tip={`${t.label}  ${t.key}`}
              aria-pressed={handDrawing?.kind === t.kind}
              onClick={() => (handDrawing?.kind === t.kind ? putDown() : pickUp(t.kind))}
            >
              <Icon d={t.icon} />
            </button>
          ))}
        </div>
        <div
          className={
            !comparing && (active || streaming || selection.length)
              ? "st-stage has-card"
              : "st-stage"
          }
          ref={setStage}
        >
          <div className="st-art">
            <div
              className={trial ? "st-board is-sizing" : "st-board"}
              data-inside={inside ? "" : undefined}
            >
              <svg ref={setSvg} viewBox={viewBox} role="group" aria-label="Drawing">
                <rect
                  x={canvasBox.x}
                  y={canvasBox.y}
                  width={canvasBox.w}
                  height={canvasBox.h}
                  fill="#fff"
                />
                <g ref={artRef}>
                  {steps.flatMap((l, i) => [
                    active?.editing == null && spot === i && preview,
                    <StepSlot
                      key={l.id}
                      id={l.id}
                      title={l.title}
                      hidden={active?.editing === i || !!l.hidden}
                      chosen={chosen.includes(l.id)}
                      transform={placeOf(l)}
                      onEl={onSlot}
                      onPick={(more, clicked) => {
                        if (!streaming && !(clicked && dragged.current))
                          (more ? toggle : openStep)(i);
                      }}
                    />,
                    active?.editing === i && preview,
                  ])}
                  {active?.editing == null && spot === steps.length && preview}
                </g>
              </svg>
              {/* Knobs have their own SVG, so one outside the canvas can still be reached */}
              {active && (
                <svg
                  viewBox={viewBox}
                  className="st-over"
                  aria-hidden="true"
                  style={inside || zoomed ? { clipPath: cut } : undefined}
                >
                  {/* Under the knobs, so a knob near a corner is the one you take */}
                  {framed && outline && placed && (
                    <Frame
                      key={active.key}
                      box={outline}
                      place={placed}
                      unit={unit}
                      view={view}
                      onStart={() => note()}
                      onChange={setPlace}
                    />
                  )}
                  <g
                    ref={setHandleG}
                    tabIndex={-1}
                    transform={placeTransform(active.place)}
                    className="st-handles"
                  />
                </svg>
              )}
              {(box || selection.length > 0) && (
                <svg
                  viewBox={viewBox}
                  className="st-over"
                  aria-hidden="true"
                  style={zoomed ? { clipPath: cut } : undefined}
                >
                  {box ? (
                    <rect className="st-marquee" x={box.x} y={box.y} width={box.w} height={box.h} />
                  ) : (
                    selectionBox &&
                    still && (
                      <Frame
                        key={grip}
                        box={selectionBox}
                        place={
                          moving?.ids.includes(selection[0]?.id)
                            ? { ...moving.place, cx: still.cx, cy: still.cy }
                            : still
                        }
                        unit={unit}
                        view={view}
                        onStart={noop}
                        onChange={(place) => setMoving({ ids: selection.map((l) => l.id), place })}
                        onEnd={moveSelection}
                        onCancel={letGo}
                      />
                    )
                  )}
                </svg>
              )}
              {handDrawing && !streaming && (
                <DrawLayer
                  key={handDrawing.kind}
                  control={drawControl}
                  kind={handDrawing.kind}
                  viewBox={viewBox}
                  place={drawInto}
                  unit={unit}
                  k={drawScale}
                  onDone={drawn}
                  onCancel={() => setHandDrawing(null)}
                />
              )}
              {zoomed && (
                <button
                  type="button"
                  className="ui-btn is-small is-filled st-whole"
                  onClick={leave}
                >
                  {Math.round((100 * whole.w) / view.w)}% Show all
                </button>
              )}
              <Field phase={phase} size={canvas} at={lead} />
              {steps.length === 0 && !active && !streaming && !handDrawing && !trial && (
                <Welcome
                  samples={suggestions.slice(0, 3)}
                  onAsk={(text) => {
                    cancelVoice();
                    setPrompt("");
                    void ask(text);
                  }}
                />
              )}
            </div>
            {active && <div ref={setCompareEl} className="st-compare-layer" />}
          </div>
          <div ref={setStrip} className="st-top" />
          <TopStrip.Provider value={strip}>
            <aside className="st-panel" aria-label="What is open">
              {active && (
                <div
                  className="st-card-wrap"
                  ref={cardRef}
                  role="region"
                  aria-label={sizing ? "Canvas" : comparing ? "Options" : "Tool"}
                >
                  <StudioContext.Provider value={host}>
                    <ThemeProvider mode="dark" darkTheme={JIG_DARK}>
                      <Renderer
                        key={active.key}
                        response={active.program}
                        library={library}
                        initialState={active.state}
                        isStreaming={streaming}
                        onStateUpdate={track}
                      />
                    </ThemeProvider>
                  </StudioContext.Provider>
                </div>
              )}
              {selection.length > 0 && (
                <div className="st-card-wrap" role="region" aria-label="Selection">
                  <SelectionCard
                    key={grip}
                    title={oneGroup?.name ?? `${selection.length} steps selected`}
                    onGroup={oneGroup ? undefined : group}
                    onUngroup={oneGroup ? ungroup : undefined}
                    box={selectionBox}
                    onPlace={(p, live) => {
                      if (!still) return;
                      const place = { ...still, ...p };
                      if (live) setMoving({ ids: selection.map((l) => l.id), place });
                      else if (JSON.stringify(place) === JSON.stringify(still)) setMoving(null);
                      else moveSelection(place); // unchanged
                    }}
                    onDuplicate={duplicateSelection}
                    onDelete={() => {
                      focusStep(steps.findLast((l) => !selection.includes(l)));
                      deleteSelection();
                    }}
                    onDone={() => {
                      focusStep(selection[selection.length - 1]);
                      setSelectedIds([]);
                    }}
                  />
                </div>
              )}
              {streaming && !refining && (
                <div className="st-card-wrap is-placeholder">
                  <Header
                    name={job.text}
                    where={<h2 className="ui-title ts-card-title">{job.text}</h2>}
                    about={progress || <p className="ui-note ts-busy">{busy}…</p>}
                  >
                    <button type="button" className="ui-btn is-filled ts-cancel" onClick={close}>
                      Stop
                    </button>
                  </Header>
                </div>
              )}
              {!active && !streaming && !selection.length && (
                <p className="ui-note st-none">
                  {undoNote
                    ? undoNote
                    : steps.length
                      ? "Click a step, or its shape in the drawing, to open its tool here. Shift-click to select several and group them."
                      : "The tool for each step opens here."}
                </p>
              )}
            </aside>
          </TopStrip.Provider>
          <span ref={tagRef} className="ui-tag st-part-tag" aria-hidden="true" />
        </div>

        <form
          className="st-ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (listening) return stopVoice();
            if (streaming) return;
            setPrompt("");
            typed.current = false;
            ask(prompt);
          }}
        >
          <div className="ui-surface st-bar">
            <button
              type="button"
              className="ui-btn is-icon is-large st-pen"
              aria-label="Draw by hand"
              aria-pressed={drawOpen}
              aria-expanded={drawOpen}
              disabled={streaming}
              onClick={() => {
                setDrawOpen(!drawOpen);
                putDown();
              }}
            >
              <Icon d={DRAW_TOOLS[0].icon} />
            </button>
            <textarea
              ref={askBox}
              data-voice={listening ? voice : undefined}
              value={prompt}
              onChange={(e) => {
                typed.current = true;
                setPrompt(e.target.value);
              }}
              placeholder={
                voice !== "off"
                  ? HEARING[voice]
                  : comparing
                    ? 'Change these options: "bolder", "try a fourth"…'
                    : inside
                      ? `Change ${words(inside)}: "thinner", "another colour"…`
                      : active && !sizing
                        ? "Change this step, or say what comes next…"
                        : "What do you want to make next?"
              }
              aria-label="Ask for a tool"
              readOnly={streaming || listening}
              rows={1}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
            />
            <span className="st-keyhint" aria-hidden="true">
              <kbd>{voiceKey}</kbd> to talk
            </span>
            <button
              type="button"
              className="ui-btn is-icon is-large st-mic"
              onClick={listen}
              disabled={streaming || voice === "writing"}
              aria-pressed={voice === "listening"}
              aria-label={listening ? "Send what I said" : "Speak instead of typing"}
              aria-keyshortcuts="Alt+V"
              data-tip={listening ? undefined : `Speak instead of typing  ${voiceKey}`}
            >
              {listening ? <i className="st-mic-live" /> : <Icon d={ICONS.mic} />}
            </button>
            <button
              type="submit"
              className="ui-btn is-main is-large"
              disabled={streaming || voice === "writing" || (!listening && !prompt.trim())}
            >
              <span>
                {listening
                  ? "Go"
                  : comparing
                    ? "Change options"
                    : active && !sizing
                      ? "Go"
                      : "Get tool"}
              </span>
              <Icon d={ICONS.send} size={16} />
            </button>
          </div>
          {/* Always one line tall, so hints don't move the canvas */}
          <p
            className={failed && status ? "st-status ui-fade-x is-error" : "st-status ui-fade-x"}
            role="status"
            onWheel={wheelAcross}
          >
            {failed && status && <Icon d={ICONS.alert} size={14} />}
            {(!undoNote && status) ||
              (voice === "listening" ? (
                "Take your time. Press Go when you're done, or Esc to drop it."
              ) : voice === "writing" && prompt ? (
                HEARING.writing
              ) : handDrawing ? (
                [
                  handDrawing.into &&
                    `Drawing into ${titleIn(active?.program ?? "", "this tool")}.`,
                  DRAW_TOOLS.find((t) => t.kind === handDrawing.kind)?.hint,
                ]
                  .filter(Boolean)
                  .join(" ")
              ) : !streaming && offered ? (
                <>
                  <span className="st-lead">{offered.say}</span>
                  <button
                    type="button"
                    className="ui-btn is-filled st-idea is-offer"
                    onClick={takeOffer}
                  >
                    {offered.act}
                  </button>
                </>
              ) : !streaming && !prompt && ideas.length > 0 ? (
                <>
                  {undoNote && <span className="st-lead st-note">{undoNote}</span>}
                  <span className="st-lead">{ideasFor?.question ?? "Next"}</span>
                  {ideas.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      className="ui-btn is-filled st-idea"
                      onClick={() => {
                        cancelVoice();
                        if (ideasFor?.question) ask(idea);
                        else nextStep(idea, openTool());
                      }}
                    >
                      {idea}
                    </button>
                  ))}
                </>
              ) : (
                <span className="st-sr">
                  {busy
                    ? `${busy}…`
                    : comparing
                      ? "Options ready"
                      : active
                        ? "Tool ready"
                        : selection.length
                          ? `${selection.length} selected`
                          : ""}
                </span>
              ))}
          </p>
        </form>
        <Pip mode={pipMode} say={pipSays} at={lead} previewG={previewG} onSettled={settle} />
      </main>

      {/* Saved steps: each renders its tool's shapes into its slot in the drawing */}
      <div hidden>
        {steps.map((l) => (
          <SavedStep
            key={l.id}
            program={l.program}
            state={l.state}
            canvas={trial?.size ?? canvas}
            target={slots[l.id] ?? null}
          />
        ))}
      </div>
    </div>
  );
}
