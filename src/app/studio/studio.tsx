"use client";

import { ThemeProvider } from "@openuidev/intelligent-ui-library";
import { isElementNode } from "@openuidev/lang-core";
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";

import {
  bounds,
  HOME,
  placeTransform,
  placeWithin,
  repivot,
  type Board,
  type Box,
  type Place,
} from "@/lib/studio/geometry";
import { Header } from "@/lib/studio/header";
import {
  library,
  StudioContext,
  toBoard,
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
  partsOf,
  titleOf,
  withLedger,
  withoutOffered,
  type Drawing,
  type DrawKind,
} from "@/lib/studio/program";
import { applyEdit } from "@/lib/studio/actions";
import { SAMPLE_TOOLS, sampleFor } from "@/lib/studio/samples";
import { Icon, ICONS, JIG_DARK } from "@/lib/studio/look";
import { hasKnob, hasShape, newestPart, stageOf, STAGES, words } from "@/lib/studio/progress";
import {
  aimOf,
  asSent,
  carryOver,
  edgesOf,
  ideasOf,
  isTool,
  parse,
  programIn,
  titleIn,
  uiOf,
  type State,
} from "@/lib/studio/reply";
import { STREAM_ERROR } from "@/lib/studio/stream";
import { tidied } from "@/lib/studio/check";

import { DRAW_TOOLS, DrawLayer, Frame, useListeners, useOutline, type DrawControl } from "./draw";
import { Field, type FieldPhase } from "./field";
import { downloadSvg, plainCopy } from "./export";
import { LayerSlot, SavedLayer } from "./layers";
import { Pip, type Lead, type PipMode } from "./pip";
import { ProgressList } from "./progress-list";
import { linesOf, measured, SelectionCard, touches, useGroupBox } from "./select";
import { useQuickWrite, useQuickWriteLabel } from "./quickwrite";
import { Steps } from "./steps";
import { sameWords, useVoice } from "./voice";
import { Welcome } from "./welcome";
import { useZoom } from "./zoom";

type Layer = { id: string; title: string; program: string; state: State; place?: Place };
type Active = {
  key: number;
  program: string;
  state: State;
  editing: number | null;
  place?: Place;
  /** Brought back by undoing a discard, so redo discards it again. */
  discarded?: boolean;
};
/** The part of the state that undo and redo move through. */
type Doc = { layers: Layer[]; board: Board };
/** An undo step inside the open tool. `follow` is whether it was following the current time. */
type Snap = Pick<Active, "program" | "state" | "place"> & { follow?: boolean };
/** The other way a request could be read: as a new part, or as a change to the step `id`. */
type Offer = { say: string; act: string; id?: string };
/** What the person said a request is, when they chose it themselves. */
type As = "change" | "next";
/** A request in flight. Refining keeps the open tool on screen until its replacement is whole. */
type Job = { text: string; refine: boolean };
type Base = Omit<Active, "key" | "discarded"> & Snap;
/** An open tool that was put away, with its own steps and the drawing it was put away from. */
type Dropped = {
  tool: Base;
  past: Snap[];
  future: Snap[];
  doc: Doc;
  by: "undo" | "discard";
  discarded?: boolean;
};

/** A press on the artboard. On empty canvas it drags out a selection box; on a saved step it moves that step, or the whole selection. */
type Press = {
  id: number;
  at: readonly [number, number];
  from: [number, number];
  ids: string[] | null;
  moved: boolean;
  lines: [string, ReturnType<typeof linesOf>][];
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

export default function Studio() {
  const [history, setHistory] = useState<{ past: Doc[]; doc: Doc; future: Doc[] }>({
    past: [],
    doc: { layers: [], board: HOME },
    future: [],
  });
  const { layers, board } = history.doc;
  const [toolPast, setToolPast] = useState<Snap[]>([]);
  const [toolFuture, setToolFuture] = useState<Snap[]>([]);
  const lastEdit = useRef(0);
  const [active, setActive] = useState<Active | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  /** How the last request ended, for as long as Pip acts it out. */
  const [after, setAfter] = useState<"tour" | "done" | "stopped" | "oops" | null>(null);
  const settle = useCallback(() => setAfter(null), []);
  /** What to offer next: the parts the reply suggested, and the other way the request could be read. */
  const [ideasFor, setIdeas] = useState<{
    key?: number;
    list: string[];
    /** The question the ideas answer, when the reply asked one. */
    question?: string;
  } | null>(null);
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
  const grab = useRef<{ id: number; x: number; y: number; place: Place; moved: boolean } | null>(
    null,
  ); // the step being dragged
  const press = useRef<"new" | "noted" | null>(null); // the pointer held down, and whether its change has been noted
  const [picked, setPicked] = useState<string[]>([]); // the steps selected together
  const [box, setBox] = useState<(Box & { hits: string[] }) | null>(null); // being dragged out to select with
  const [moving, setMoving] = useState<{ ids: string[]; place: Place } | null>(null); // steps on their way somewhere, saved on release
  const [grip, setGrip] = useState(0); // changing it remounts the selection's frame, which ends a drag
  const pressed = useRef<Press | null>(null);
  const dragged = useRef(false); // the click that ends a drag opens nothing
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  // Zoom: the whole step, one of its parts, then that part's details. It is a view, so it is never saved, exported or undone.
  const [part, setPart] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail>(undefined);
  const tap = useRef<{ part: string | null; at: [number, number] } | null>(null);
  const tagRef = useRef<HTMLSpanElement>(null);
  const go = (to: string | null) => {
    // The focused button is about to unmount, so move focus to the tool's name.
    if (document.activeElement?.closest(".ts-out"))
      cardRef.current
        ?.querySelector<HTMLElement>(".ts-card-title button")
        ?.focus({ preventScroll: true });
    setPart(to);
    setDetail(undefined);
    setArranging(false);
    if (!to) leave();
  };
  /** Closes the details and returns focus to the button that opened them. */
  const opener = useRef<Element | null>(null);
  const show = (d: Detail) => {
    if (d) opener.current = document.activeElement;
    setDetail(d);
  };
  const shut = () => {
    if (document.activeElement?.closest(".ts-details, .ts-more")) {
      const back =
        opener.current?.isConnected && opener.current.closest(".ts-bar")
          ? (opener.current as HTMLElement)
          : cardRef.current?.querySelector<HTMLElement>(".ts-modes [aria-expanded]");
      back?.focus({ preventScroll: true });
    }
    setArranging(false);
    setDetail(undefined);
  };
  const drawControl = useRef<DrawControl>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  // The drawing as plain markup for option previews: no focus stops, roles or labels from the live layers.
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

  function open(program: string, state: State, editing: number | null, place?: Place) {
    liveState.current = state;
    lastEdit.current = 0; // so the first edit is its own undo step
    setActive({ key: nextKey++, program, state, editing, place });
    setToolPast([]);
    setToolFuture([]);
    go(null);
    setPicked([]);
  }
  function commit(next: Partial<Doc>) {
    setHistory((h) => ({
      past: [...h.past.slice(-99), h.doc],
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
      follow: follow.current,
    };
  /** Records an undo step. Call it before changing the open tool. */
  function note(snap = openTool()) {
    if (!snap) return;
    setToolPast((p) => [...p.slice(-99), snap]);
    setToolFuture([]);
    setActive((a) => (a?.discarded ? { ...a, discarded: false } : a));
  }
  /** Remounts the open tool with other values or another program. */
  function reopen({ program, state, place, follow: following }: Snap) {
    liveState.current = state;
    follow.current = following;
    lastEdit.current = 0;
    const key = nextKey++,
      was = active?.key;
    setActive((a) => a && { ...a, key, program, state, place });
    // It is still the same part, so its suggestions stay.
    setIdeas((f) => (f && f.key === was ? { ...f, key } : f));
    setOffer((o) => (o && o.key === was ? { ...o, key } : o));
    if (part && !partsOf(program).includes(part)) go(null);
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
  /** The steps, with the open tool saved among them. */
  function settled(now = openTool()): Layer[] {
    // While options are open, save the tool they were made from.
    const tool = now && (isTool(now.program) ? now : toolPast.findLast((s) => isTool(s.program)));
    if (!now || !tool) return layers;
    const { program, state, place } = tool,
      { editing } = now,
      was = editing == null ? null : layers[editing];
    if (
      was &&
      JSON.stringify([was.program, was.state, was.place]) ===
        JSON.stringify([program, state, place])
    )
      return layers;
    // A fresh id remounts the layer's renderer, so it picks up the new values.
    const layer: Layer = {
      id: `l${nextKey++}`,
      title: titleIn(program, "Step"),
      program,
      state,
      place,
    };
    return was
      ? layers.map((l, i) => (i === editing ? layer : l))
      : isBackground(program)
        ? [layer, ...layers]
        : [...layers, layer];
  }
  function save() {
    const next = settled();
    if (next !== layers) commit({ layers: next });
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
    moveStep: typeof moveStep;
    rename: typeof rename;
  };
  const acts = useRef<Acts>(null);
  function kept(next?: (now: Acts) => void) {
    if (!drawControl.current?.finish()) return false;
    if (acts.current) next?.(acts.current);
    return true;
  }
  const putDown = () => {
    if (!kept()) setDrawing(null);
  };
  /** The same for actions on the open tool, which only concern a path being drawn into it. */
  function joining(next: (now: Acts) => void) {
    if (!drawing?.into) return false;
    if (kept(next)) return true;
    setDrawing(null);
    return false;
  }

  function undo() {
    if (streaming) return;
    if (drawing) return drawControl.current?.undo();
    remember("undo", "The last change was undone");
    setStatus("");
    const now = openTool();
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
    if (now && now.editing == null) return; // closing a tool that was never added leaves the drawing as it is
    const back = lastDropped("discard");
    if (back) return restore(back);
    if (history.past.length)
      setHistory(({ past, doc, future }) => ({
        past: past.slice(0, -1),
        doc: past[past.length - 1],
        future: [doc, ...future],
      }));
  }
  const putAway = (d: Dropped) => setDropped((all) => [...all.slice(-49), d]);
  const lastDropped = (by: Dropped["by"], doc = history.doc) =>
    dropped.findLast((d) => d.by === by && d.doc === doc);
  function restore(d: Dropped) {
    const { tool, past, future } = d;
    open(tool.program, tool.state, tool.editing, tool.place);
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
    if (streaming || drawing || !canRedo) return;
    const now = openTool();
    setStatus("");
    if (now && toolFuture.length) {
      setToolPast((p) => [...p, now]);
      setToolFuture((f) => f.slice(1));
      return reopen(toolFuture[0]);
    }
    setActive(null);
    if (now && active?.discarded)
      return putAway({ tool: now, past: toolPast, future: [], doc: history.doc, by: "discard" });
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
    (size: Board | null, dragging = false) =>
      setTrial((was) => {
        if (!size) return null;
        // The view holds still while an edge is dragged, so the edge stays under the pointer.
        return { size, view: dragging && was ? was.view : size };
      }),
    [],
  );
  function openCanvas(size = board) {
    if (kept((now) => now.openCanvas())) return;
    save();
    setDrawing(null);
    open(`root = Reply(size)\nsize = Canvas(${size.w}, ${size.h})`, {}, null);
    setStatus("");
  }
  /** Saves the drawing as a file. An open tool is added first, so the file has everything on screen. */
  function exportSvg() {
    if (active) {
      save();
      setActive(null);
    }
    setTimeout(() => artRef.current && downloadSvg(artRef.current, board));
  }
  function resize(size: Board) {
    if (size.w !== board.w || size.h !== board.h) commit({ board: size });
    setActive(null);
    setTrial(null);
  }
  /** Applies the canvas size being tried out. Only Cancel and undo discard it. */
  const keepSize = () => {
    if (sizing && trial) resize(trial.size);
  };
  const paper = bounds(trial?.size ?? board),
    whole = bounds(trial?.view ?? board),
    inside = active && !drawing && !arranging ? part : null;
  const { svg, setSvg, view, viewBox, cut, unit, away, leave, zoomed } = useZoom({
    previewG,
    handleG,
    place: active?.place,
    whole,
    part: inside,
    toolKey: active?.key,
  });

  // ---------- Drawing by hand ----------
  function pickUp(kind: DrawKind) {
    if (streaming || kept((now) => now.pickUp(kind))) return;
    const openIsTool = !!active && isTool(active.program);
    svg?.scrollIntoView({ block: "nearest" }); // on a phone the card may have pushed the artboard away
    setDrawOpen(true);
    go(null);
    setPicked([]);
    setStatus("");
    // A shape joins a tool that has not been added yet. After that, each shape is a step of its own.
    setDrawing({ kind, into: openIsTool && active.editing == null });
    if (active && !openIsTool) {
      keepSize();
      save();
      setActive(null);
    }
  }
  const drawInto = drawing?.into ? active?.place : undefined;
  const drawScale = Math.min(board.w, board.h) / 1000 / (drawInto?.scale ?? 1); // strokes and type sized to the canvas
  function drawn(d: Drawing) {
    const into = drawing?.into && openTool(),
      joined = into && addToTool(into.program, d, drawScale);
    flushSync(() => {
      setDrawing(null);
      if (into && joined) {
        note(into);
        reopen({ ...into, program: joined });
      } else {
        const saved = save(),
          program = drawnTool(d, drawScale);
        commit({
          layers: [
            ...saved,
            { id: `l${nextKey++}`, title: titleOf(d.kind), program, state: {}, place: drawInto },
          ],
        });
        follow.current = undefined;
        open(program, {}, saved.length, drawInto);
      }
    });
    if (d.kind === "text") {
      flushSync(() => {
        if (joined) go(partsOf(joined).at(-1) ?? null);
        setDetail("all");
      });
      const boxes = cardRef.current?.querySelectorAll<HTMLInputElement>(".ts-text input");
      boxes?.[boxes.length - 1]?.select();
    }
  }

  // ---------- Moving the whole step ----------
  const framed =
    !!active &&
    !inside &&
    !drawing &&
    !streaming &&
    isTool(active.program) &&
    !isBackground(active.program);
  const outline = useOutline(framed ? previewG : null);
  const placed =
    outline && repivot(active?.place, outline.x + outline.w / 2, outline.y + outline.h / 2);
  const setPlace = (place: Place) => setActive((a) => a && { ...a, place });
  const typedPlace = (place: Place) => {
    noteEdit();
    setPlace(place);
  };
  const several = () => (previewG?.querySelectorAll("[data-part]").length ?? 0) > 1; // visible parts only
  useListeners(previewG, {
    pointerdown: (e: PointerEvent) => {
      tap.current = e.button
        ? null
        : {
            part: (e.target as Element).closest("[data-part]")?.getAttribute("data-part") ?? null,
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
      const [x, y] = toBoard(svg, e),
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
      if (!g || g.id !== e.pointerId || !svg || inside) return; // inside a part, only its knobs move
      const [x, y] = toBoard(svg, e),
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
    // A click zooms into a part, or opens its details if it is already open or the only one.
    // The second click of a double click is ignored: the view has moved, so it would hit something else.
    click: (e: MouseEvent) => {
      const t = tap.current;
      tap.current = null;
      if (
        !t?.part ||
        streaming ||
        drawing ||
        comparing ||
        e.shiftKey ||
        e.detail > 1 ||
        Math.hypot(e.clientX - t.at[0], e.clientY - t.at[1]) > 5
      )
        return;
      if (tagRef.current) tagRef.current.textContent = "";
      if (t.part === inside || !several()) setDetail((d) => (d === "all" ? undefined : "all"));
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
    setArranging(arranging);
  }
  function duplicate() {
    if (!active) return duplicateGroup();
    if (!isTool(active.program) || joining((now) => now.duplicate())) return;
    const ls = save();
    addCopies([ls[active.editing ?? ls.findIndex((l) => !layers.includes(l))]], ls);
    setArranging(arranging);
  }
  /** Adds copies of steps on top, a little way off, and picks them. */
  function addCopies(from: Layer[], ls: Layer[], times = 1) {
    const by = (times * 40 * Math.min(board.w, board.h)) / 1000,
      across = { ...repivot(undefined, 500, 500), x: by, y: by };
    const copies = from
      .filter((l) => !isBackground(l.program)) // a second background would cover the drawing
      .map((l) => ({ ...l, id: `l${nextKey++}`, place: placeWithin(across, l.place) }));
    if (!copies.length) return;
    const next = [...ls, ...copies];
    commit({ layers: next });
    select(
      copies.map((l) => l.id),
      next,
    );
  }
  const copied = useRef<{ from: Layer[]; times: number }>({ from: [], times: 0 });
  function copy() {
    const tool = openTool();
    if (tool ? !isTool(tool.program) : !group.length) return;
    const { program = "", state = {}, place } = tool ?? {};
    copied.current = {
      from: tool ? [{ id: "", title: titleIn(program, "Step"), program, state, place }] : group,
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
    const { ls } = putBack();
    if (ls.length)
      select(
        ls.map((l) => l.id),
        ls,
      );
  }
  /** Changes the list of steps, and opens the one that was open again. */
  function rearrange(change: (ls: Layer[], at: (i: number) => number) => Layer[]) {
    keepSize();
    const { ls, was } = putBack(),
      first = ls.length > layers.length && ls[0].id !== layers[0]?.id ? 1 : 0; // a new background went in under the rest
    const next = change(ls, (i) => i + first);
    commit({ layers: next });
    if (was) select([was], next);
  }
  function moveStep(from: number, to: number) {
    if (from === to || streaming || kept((now) => now.moveStep(from, to))) return;
    rearrange((ls, at) => {
      const next = [...ls],
        [step] = next.splice(at(from), 1);
      next.splice(at(to), 0, step);
      return next;
    });
  }
  function rename(i: number, title: string) {
    if (!title || title === layers[i].title || kept((now) => now.rename(i, title))) return;
    rearrange((ls, at) =>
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
    );
  }

  // ---------- Several steps at once ----------
  const group = useMemo(() => {
    const now = active || drawing || streaming ? [] : layers.filter((l) => picked.includes(l.id));
    return now.length > 1 ? now : []; // undo may have removed the others
  }, [active, drawing, streaming, layers, picked]);
  const movable = useMemo(
    () =>
      group
        .filter((l) => !isBackground(l.program))
        .map((l) => ({ el: slots[l.id] ?? null, place: l.place })),
    [group, slots],
  );
  const some = group.length > 0;
  useEffect(() => (some ? () => setMoving(null) : undefined), [some]); // clear a drag that a shortcut interrupted
  const groupBox = useGroupBox(movable);
  const still =
    groupBox && repivot(undefined, groupBox.x + groupBox.w / 2, groupBox.y + groupBox.h / 2);
  /** Saves and closes the open tool. Returns the steps, and the id it was saved under. */
  function putBack() {
    const ls = save(),
      was = active?.editing != null ? ls[active.editing] : ls.find((l) => !layers.includes(l));
    setActive(null);
    return { ls, was: active ? was?.id : undefined };
  }
  function select(ids: string[], ls = layers) {
    const one = ids.length === 1 ? ls.findIndex((l) => l.id === ids[0]) : -1;
    follow.current = false; // a saved step doesn't start following the time again
    if (one >= 0) return open(ls[one].program, ls[one].state, one, ls[one].place); // one step on its own opens as a tool
    setPicked(ids);
    setStatus("");
  }
  /** Shift-click: adds a step to the selection, or takes it out. */
  function toggle(i: number) {
    if (kept((now) => now.toggle(i)) || active?.editing === i) return;
    keepSize();
    setDrawing(null);
    const { id } = layers[i],
      { ls, was } = putBack(),
      now = was ? [was] : group.map((l) => l.id);
    select(now.includes(id) ? now.filter((x) => x !== id) : [...now, id], ls);
  }
  /** Backgrounds stay at the canvas edges, so they are never moved with the rest. */
  const moved = (ls: Layer[], ids: string[], place: Place) =>
    ls.map((l) =>
      ids.includes(l.id) && !isBackground(l.program)
        ? { ...l, place: placeWithin(place, l.place) }
        : l,
    );
  function moveGroup(place: Place) {
    setMoving(null);
    commit({
      layers: moved(
        layers,
        group.map((l) => l.id),
        place,
      ),
    });
  }
  const duplicateGroup = () => addCopies(group, layers);
  function removeGroup() {
    commit({ layers: layers.filter((l) => !group.includes(l)) });
    setStatus(`Deleted ${group.length}. Undo brings them back.`);
  }
  function letGo() {
    pressed.current = null;
    grab.current = null;
    setBox(null);
    setMoving(null);
    setGrip((n) => n + 1);
  }
  /** Moves focus to a step before the selection's card closes and drops it. */
  const focusStep = (l: Layer | undefined) => {
    if (l)
      stepsRef.current
        ?.querySelectorAll<HTMLElement>("button.st-step")
        [layers.indexOf(l)]?.focus({ preventScroll: true });
  };
  const carried = ([ax, ay]: readonly [number, number], e: PointerEvent): Place => {
    const [x, y] = toBoard(svg!, e);
    return {
      ...(still ?? repivot(undefined, 500, 500)),
      x: Math.round(x - ax),
      y: Math.round(y - ay),
    };
  };
  const boxed = (p: Press, e: PointerEvent) => {
    const [x, y] = toBoard(svg!, e),
      [ax, ay] = p.at,
      b = { x: Math.min(x, ax), y: Math.min(y, ay), w: Math.abs(x - ax), h: Math.abs(y - ay) };
    return {
      ...b,
      hits: [
        ...new Set([
          ...(!e.shiftKey ? [] : active ? [OPEN] : group.map((l) => l.id)),
          ...p.lines.flatMap(([id, lines]) => (touches(lines, b) ? [id] : [])),
        ]),
      ],
    };
  };
  useListeners(stage, {
    pointerdown: (e: PointerEvent) => {
      const el = e.target as Element,
        id = el.closest("[data-layer]")?.getAttribute("data-layer"),
        now = group.map((l) => l.id);
      // A background is canvas to draw a box on, not a part to drag.
      const part = layers.find(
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
        drawing ||
        sizing ||
        comparing ||
        el.closest(".st-panel, .st-over, .st-whole") ||
        (!part && el.closest(".st-preview") && !el.closest("[data-backdrop]"))
      )
        return;
      if (e.pointerType === "touch" && !el.closest(".st-board")) return; // a finger beside the artboard scrolls
      pressed.current = {
        id: e.pointerId,
        at: toBoard(svg, e),
        from: [e.clientX, e.clientY],
        ids: part ? (now.includes(part) ? now : [part]) : null,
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
        const openTool =
          active && previewG && !isBackground(active.program) ? [[OPEN, previewG] as const] : [];
        if (!p.ids)
          p.lines = [
            ...openTool,
            ...layers.flatMap((l, i) => {
              const g = slots[l.id];
              return g && active?.editing !== i && !isBackground(l.program)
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
        // A click on empty canvas closes the details first, then zooms out, then puts the tool down.
        if (!(e.target as Element).closest(".st-preview")) {
          if (detail || arranging) shut();
          else if (inside) go(null);
          else if (active) apply();
        }
        return setPicked([]);
      }
      if (p.ids) {
        // Use the release position: the last move may not have rendered.
        const place = carried(p.at, e),
          { ls } = putBack(),
          next = moved(ls, p.ids, place);
        commit({ layers: next });
        return p.ids.length > 1 ? undefined : select(p.ids, next);
      }
      const { hits } = boxed(p, e);
      if (hits.length === 1 && hits[0] === OPEN) return;
      if (!hits.length) return setPicked([]);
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

  // Voice: a pause sends the words so far, and further words restart the request with the longer sentence.
  // The tool being changed is fixed by the first words, so a restart never builds on its own unfinished reply.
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
    onEnd: (text) => {
      speak(text);
      setPrompt("");
    },
    onError: (message) => {
      setPrompt("");
      setStatus(message, true);
    },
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
  const hearing = useRef(false);
  useEffect(() => {
    hearing.current = listening;
  }, [listening]);
  // Text dictated with Claude's quick write is sent as soon as it has been typed in.
  const askBox = useRef<HTMLInputElement>(null);
  const quickKey = useQuickWriteLabel();
  const quick = useQuickWrite(
    askBox,
    (text) => {
      setPrompt("");
      void ask(text);
    },
    !streaming && !listening,
  );
  // Hovering or focusing a knob highlights its row in the card, and the other way round.
  useEffect(() => {
    let on = "";
    const light = (e: Event) => {
      const id =
        (e.target as Element | null)?.closest?.("[data-knob]")?.getAttribute("data-knob") ?? "";
      if (id === on) return;
      document.querySelectorAll(".is-linked").forEach((el) => el.classList.remove("is-linked"));
      on = id;
      if (id)
        document
          .querySelectorAll(`[data-knob="${CSS.escape(id)}"]`)
          .forEach((el) => el.classList.add("is-linked"));
    };
    document.addEventListener("pointerover", light);
    document.addEventListener("focusin", light);
    return () => {
      document.removeEventListener("pointerover", light);
      document.removeEventListener("focusin", light);
    };
  }, []);

  const refining = job?.refine ?? false;
  const comparing = !!active && uiOf(active.program)?.typeName === "Compare";
  /** Index in toolPast of the tool the open options were made from. */
  const origin = comparing ? toolPast.findLastIndex((s) => isTool(s.program)) : -1;
  /** What to return to if a new part fails to arrive. */
  const movedFrom = useRef<Base | null>(null);
  const stepBack = () => {
    const b = movedFrom.current;
    movedFrom.current = null;
    follow.current = b?.follow;
    if (b) open(b.program, b.state, b.editing, b.place);
    else setActive(null);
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
      setToolPast(toolPast.slice(0, origin));
      return reopen(toolPast[origin]);
    }
    if (active?.editing != null) save();
    else if (tool && !sizing) {
      setDropped(discards);
      putAway({ tool, past: toolPast, future: toolFuture, doc: history.doc, by: "discard" });
      setStatus("Discarded. Undo brings it back.");
    }
    setActive(null);
  }
  const making = job && (job.refine ? "rework" : stageOf(active?.program ?? ""));
  /** What is being made right now, in words: one string for Pip's tag, the card and screen readers. */
  const busy = making
    ? ((making === "draw" || making === "knobs") && newestPart(active?.program ?? "")) ||
      STAGES[making]
    : "";
  const pipMode: PipMode =
    after ??
    (making
      ? making === "edit"
        ? "wait"
        : making
      : quick === "writing"
        ? "writing"
        : quick === "listening" || listening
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
              partsOf(active.program).length > 1
            ? "Click a part"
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
    handleLayer: streaming || drawing ? null : handleG, // knobs appear once they can be dragged
    board: trial?.size ?? board,
    unit: unit / (active?.place?.scale ?? 1),
    turn: -(active?.place?.rotate ?? 0),
    place: active?.place,
    zoom: { part: inside, away, go, detail, show },
    sizing: trySize,
    resize,
    arrange: {
      on: arranging,
      toggle: () => {
        if (!arranging) putDown();
        go(null);
        setArranging(!arranging);
        if (!arranging) svg?.scrollIntoView({ block: "nearest" });
      },
      place: placed,
      set: typedPlace,
      order: reorder,
      duplicate,
      canRaise: active?.editing != null && active.editing < layers.length - 1,
      canLower: !!active?.editing,
    },
    busy: busy && `${busy}…`,
    progress,
    editing: active?.editing != null,
    follow,
    ticking,
    note: () => note(),
    ask: (text) => void ask(text),
    back: origin >= 0,
    cancel: close,
    program: active?.program,
    compareLayer: compareEl,
    streaming,
    state: active ? { ...active.state, ...liveState.current } : undefined,
    drawing: snapshot,
    // Opens the option's tool with its values, which Compare has merged over the person's own.
    pick: (program, state) => {
      if (streaming) return;
      note();
      // Compare cuts the option's program without its drawnByHand record, so add that back.
      const kept = withLedger(
        program,
        handOf(active?.program ?? "").filter((sh) => partsOf(program).includes(sh)),
      );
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
    const ls = save(); // so undo restores the step with its latest edits
    commit({ layers: ls.filter((_, i) => i !== active.editing) });
    setActive(null);
    setStatus("Deleted. Undo brings it back.");
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e) => {
      const el = e.target as HTMLElement | null,
        typing = !!el?.closest?.(
          "input:not([type=checkbox], [type=range], [type=color]), textarea, select, [contenteditable]",
        );
      if (e.key === "Escape") {
        // One step back out at a time: voice, the box being typed in, a drag, the values, the part, the tool.
        if (listening && !streaming) {
          cancelVoice();
          setPrompt("");
        } else if (typing && !streaming) {
          if (el?.closest(".ts-details, .ts-more")) shut();
          else el?.blur();
        } else if (pressed.current?.moved || moving) letGo();
        else if ((detail || arranging) && active && !streaming) shut();
        else if (inside && !streaming) go(null);
        else if (active || streaming) close();
        else if (group.length) setPicked([]);
        else leave();
        return;
      }
      if (typing || listening || streaming) return;
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !drawing) {
        if (key === "c" && String(getSelection())) return; // words, not shapes
        const act = { a: selectAll, c: copy, d: duplicate, v: paste }[key];
        if (act) {
          e.preventDefault();
          act();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const [ax, ay] = ARROWS[e.key] ?? [0, 0];
      if ((ax || ay) && !drawing && !inside && !el?.closest("input, summary, [role=slider]")) {
        const by = e.shiftKey ? 10 : 1;
        const to = (p: Place) => ({ ...p, x: p.x + ax * by, y: p.y + ay * by });
        if (active ? !placed : !still) return;
        e.preventDefault();
        if (active) typedPlace(to(placed!));
        else moveGroup(to(still!));
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && active && !drawing && !sizing) {
        e.preventDefault();
        const out = inside && cardRef.current?.querySelector<HTMLElement>(".ts-out");
        if (out) return out.click(); // inside a part, it is that part
        return active.editing != null ? remove() : close();
      }
      if ((e.key === "Delete" || e.key === "Backspace") && group.length) {
        e.preventDefault();
        return removeGroup();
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
    const { id } = layers[i],
      ls = save(),
      moved = ls.findIndex((l) => l.id === id); // saving a background inserts it first, which shifts the rest
    if (moved >= 0) i = moved;
    const { program, state, place } = ls[i];
    setDrawing(null);
    setStatus("");
    open(program, state, i, place);
  }

  // Opening or closing a tool removes the focused element, so move focus to the card, or back to the step.
  const wasOpen = useRef<Active | null>(null);
  useEffect(() => {
    if (streaming) return;
    const at = document.activeElement,
      was = wasOpen.current;
    wasOpen.current = active;
    if (at !== document.body && !at?.closest(".st-layer")) return;
    if (active)
      return cardRef.current?.querySelector<HTMLElement>(".ts-bar")?.focus({ preventScroll: true });
    const steps = stepsRef.current?.querySelectorAll<HTMLElement>("button.st-step");
    if (was)
      (steps?.[was.editing ?? steps.length - 1] ?? steps?.[steps.length - 1])?.focus({
        preventScroll: true,
      });
  }, [streaming, active]);

  /** base: the tool to change, or null to make a new one. */
  async function ask(text: string, base = openTool(), as?: As) {
    // Finishing the path changes the open tool only when it was being drawn into it.
    if (!text.trim() || kept((now) => now.ask(text, drawing?.into ? undefined : base))) return;
    let past = toolPast; // undo history of the tool being changed
    if (base && base.editing !== (active ? active.editing : undefined)) {
      follow.current = base.follow;
      open(base.program, base.state, base.editing, base.place);
      past = [];
    }
    // A request while a canvas size is being tried out applies that size.
    let size = board;
    if (base && uiOf(base.program)?.typeName === "Canvas") {
      if (trial) {
        size = trial.size;
        resize(size);
      }
      base = null;
    }
    setDrawing(null);
    // While zoomed into a part, a request is about that part.
    let within =
      base && inside && base.editing === active?.editing && partsOf(base.program).includes(inside)
        ? inside
        : null;
    if (within) setDetail(undefined);
    else go(null);
    const selected = group.map((l) => layers.indexOf(l) + 1);
    setPicked([]);
    letGo(); // voice can send a request in the middle of a drag
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setStatus("");
    setAfter(null);
    setIdeas(null);
    setOffer(null);
    setJob({ text, refine: !!base });
    if (!base) {
      liveState.current = {};
      follow.current = undefined;
      setActive(null);
    }
    const key = nextKey++;
    let saved: Layer | null = null; // the tool this request moved on from
    movedFrom.current = null;
    const show = (program: string) => {
      if (!base) setActive({ key, program, state: {}, editing: null });
    };
    // Only a tool can be moved on from, and not when the person said they meant a change.
    const canMoveOn = () => !!base && as !== "change" && isTool(base.program);
    /** Saves the open tool as a step, and makes the reply a tool of its own. */
    const moveOn = () => {
      const next = settled(base),
        i = next === layers ? (base?.editing ?? -1) : next.findIndex((l) => !layers.includes(l));
      if (next !== layers) commit({ layers: next });
      saved = next[i] ?? null;
      const back = saved && {
        program: saved.program,
        state: saved.state,
        editing: i,
        place: saved.place,
        follow: base?.follow,
      };
      movedFrom.current = back;
      if (spoken.current.base === base) spoken.current.base = back; // later words still refer to this part
      base = null;
      within = null;
      past = [];
      liveState.current = {};
      follow.current = undefined;
      setActive(null);
      go(null);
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
    /** The step each number stands for in this request. A new tool that isn't saved yet comes after the last. */
    const numbered: (string | undefined)[] = [
      ...layers.map((l) => l.id),
      ...(base && base.editing == null ? [undefined] : []),
    ];
    const openId = base?.editing != null ? layers[base.editing]?.id : undefined;
    const boxes = new Map(
      layers.map((l) => [l.id, measured([{ el: slots[l.id] ?? null, place: l.place }])]),
    );
    const openBox =
      base &&
      (openId && active?.editing !== base.editing
        ? boxes.get(openId)
        : measured([{ el: previewG, place: base.place }]));
    const about = (program: string) => ({
      title: titleIn(program, "Step"),
      parts: partsOf(program).map(words),
      background: isBackground(program) || undefined,
    });
    // One list of what is on the canvas, bottom to top, in the order the steps are numbered.
    const scene = {
      steps: layers.map((l, i) =>
        l.id === openId
          ? { step: i + 1, open: true }
          : { step: i + 1, ...about(l.program), ...round(boxes.get(l.id) ?? null) },
      ),
      openTool: base && {
        step: (base.editing ?? layers.length) + 1,
        saved: base.editing != null,
        ...about(base.program),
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
      if (next !== layers) commit({ layers: next });
      const l = next[i],
        to: Base = {
          program: l.program,
          state: l.state,
          editing: i,
          place: l.place,
          follow: false,
        };
      if (spoken.current.base === base) spoken.current.base = to; // later words still refer to this part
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
      const { step, on } = aimOf(soFar);
      if (step === "change") turnTo(on);
      else if (step === "next" && canMoveOn()) moveOn();
    };
    try {
      const res = await fetch("/api/studio", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: text,
          canvas: edgesOf(size),
          scene,
          drawing: layers.flatMap(({ id, program, state, place }, i) =>
            id === openId ? [] : [{ step: i + 1, ...asSent(program, state), place }],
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
        // Samples don't say whether they are a next part, so compare titles.
        if (canMoveOn() && base && titleIn(sample.program, "") !== titleIn(base.program, ""))
          moveOn();
        setStatus("No API key yet: this is a hand-written tool.");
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
          const soFar = programIn(program, true);
          steer(soFar);
          show(soFar);
        }
      }
      if (ctrl.signal.aborted) return;
      program = named(programIn(program));
      steer(program);
      const aim = aimOf(program);
      // It revised a step without saying which: the only one with that title.
      if (!base && aim.step === "change" && isTool(program)) {
        const same = layers.filter((l) => l.title === titleIn(program, ""));
        if (same.length === 1) turnTo(layers.indexOf(same[0]) + 1);
      }
      if (!isUsable(uiOf(program)))
        throw new Error(
          "That reply couldn't be turned into a tool. Ask again, or say it another way.",
        );
      const ui = uiOf(program);
      if (ui?.typeName === "Edit" || ui?.typeName === "Command" || ui?.typeName === "Ask") {
        // These act on their own, so wait until the person has finished speaking.
        while (hearing.current && !ctrl.signal.aborted)
          await new Promise((r) => setTimeout(r, 100));
        if (ctrl.signal.aborted) return;
        if (ui.typeName === "Edit") {
          const saved = settled(base),
            openNow = base && (saved.find((l) => !layers.includes(l))?.id ?? openId),
            idOf = (n: number) => {
              const id = numbered[n - 1];
              return n - 1 in numbered && (!id || id === openId) ? (openNow ?? undefined) : id;
            };
          const { steps, did, now } = applyEdit(
            saved,
            (ui.props?.actions as unknown[]).filter(isElementNode),
            idOf,
            (id) => (id === openNow ? openBox : boxes.get(id)),
            () => `l${nextKey++}`,
          );
          if (!did.length)
            throw new Error("Nothing in the drawing matched that. Try naming the step.");
          const back = openNow ? steps.findIndex((l) => l.id === now.get(openNow)) : -1;
          if (saved !== layers) commit({ layers: saved });
          commit({ layers: steps });
          flushSync(() => {
            setJob(null);
            setAfter("done");
            if (back >= 0) {
              const l = steps[back];
              follow.current = false;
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
            setIdeas({
              key: base ? active?.key : undefined,
              list: list.slice(0, 3),
              question: String(ui.props?.question),
            });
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
            const now = acts.current;
            if (act === "open" && layers[on - 1]) now?.openStep(on - 1);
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
        if (next !== layers) commit({ layers: next });
        flushSync(() => {
          setJob(null);
          setAfter("done");
          if (ui.typeName === "Canvas") open(program, {}, null);
          else {
            setActive(null);
            setDrawOpen(true);
            setDrawing({ kind: ui.props?.with as DrawKind, into: false });
          }
        });
        jobEnded.current = Date.now();
        return;
      }
      // Bring back hand-drawn parts the reply left out, and replace its drawnByHand record with our own.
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
        open(program, state, base?.editing ?? null, base?.place);
        if (within && partsOf(program).includes(within)) go(within);
        if (base) setToolPast([...past.filter((s) => s !== base), base]);
        setJob(null);
        // On the tour, Pip reveals the knobs of a new tool one by one.
        setAfter(
          !base && ui?.typeName === "Tool" && hasKnob(program) && !stillMotion() ? "tour" : "done",
        );
        // The status and the suggestions share a line, and suggestions matter more.
        if (checked.fixed && !ideasOf(program).length) setStatus(checked.fixed);
        setIdeas({ key: opened, list: ideasOf(program) });
      });
      jobEnded.current = Date.now();
      remember(
        text,
        `${aim.step === "change" || base ? "Changed" : "Made"} ${titleIn(program, "options")}`,
      );
      if (!as && aim.unsure) {
        const moved = saved as Layer | null; // set inside moveOn, which the compiler can't see
        const other = numbered[(aim.on ?? 0) - 1] ?? moved?.id,
          title = layers.find((l) => l.id === other)?.title ?? moved?.title;
        if (base)
          setOffer({
            say: "Or was that a new part?",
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
  // Notes about the last reply give way to the suggestions after a few seconds.
  useEffect(() => {
    if (!/^(Removed|No API key yet: this)/.test(status) || failed) return;
    const t = setTimeout(() => setStatusText((now) => (now === status ? "" : now)), 6000);
    return () => clearTimeout(t);
  }, [status, failed]);
  /** Saves the open tool as a step and asks for a new part. */
  function nextPart(text: string, from: Base | null) {
    if (from) {
      const next = settled(from);
      if (next !== layers) commit({ layers: next });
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
      return nextPart(text, base);
    }
    changeInstead(layers.findIndex((l) => l.id === offer.id));
    function changeInstead(i: number) {
      const l = layers[i];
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
  const used = new Set(layers.map((l) => l.program));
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
      moveStep,
      rename,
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
  const chosen = box?.hits ?? group.map((l) => l.id);
  const placeOf = (l: Layer) =>
    placeTransform(
      moving?.ids.includes(l.id) && !isBackground(l.program)
        ? placeWithin(moving.place, l.place)
        : l.place,
    );
  const canUndo =
    !streaming && !!(drawing || active || lastDropped("discard") || history.past.length);
  const behind = active?.editing == null && !!active && isBackground(active.program);
  return (
    <div className="st-root" data-tour={after === "tour" || undefined}>
      <Steps
        steps={layers}
        listRef={stepsRef}
        isOn={(i) => active?.editing === i || chosen.includes(layers[i].id)}
        making={
          sizing || (active ? active.editing != null : !streaming)
            ? undefined
            : streaming
              ? null
              : titleIn(active?.program ?? "", "New")
        }
        canvas={{ w: paper.w, h: paper.h, isOpen: sizing }}
        busy={streaming}
        isMac={quickKey !== "Right Ctrl"}
        onUndo={canUndo ? undo : undefined}
        onRedo={!streaming && !drawing && canRedo ? redo : undefined}
        onCanvas={sizing ? undefined : () => openCanvas()}
        onStep={(i, more) => (more ? toggle(i) : openStep(i))}
        onMove={moveStep}
        onRename={rename}
        onExport={
          (active ? isTool(active.program) : layers.length) && !streaming ? exportSvg : undefined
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
              aria-pressed={drawing?.kind === t.kind}
              onClick={() => (drawing?.kind === t.kind ? putDown() : pickUp(t.kind))}
            >
              <Icon d={t.icon} />
            </button>
          ))}
        </div>
        <div
          className={
            !comparing && (active || streaming || group.length) ? "st-stage has-card" : "st-stage"
          }
          ref={setStage}
        >
          <div className="st-art">
            <div
              className={trial ? "st-board is-sizing" : "st-board"}
              data-inside={inside ? "" : undefined}
            >
              <svg ref={setSvg} viewBox={viewBox} role="group" aria-label="Artboard">
                <rect x={paper.x} y={paper.y} width={paper.w} height={paper.h} fill="#fff" />
                <g ref={artRef}>
                  {behind && preview}
                  {layers.flatMap((l, i) => [
                    <LayerSlot
                      key={l.id}
                      id={l.id}
                      title={l.title}
                      hidden={active?.editing === i}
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
                  {active?.editing == null && !behind && preview}
                </g>
              </svg>
              {/* Knobs have their own SVG, so one outside the artboard can still be reached */}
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
              {(box || group.length > 0) && (
                <svg
                  viewBox={viewBox}
                  className="st-over"
                  aria-hidden="true"
                  style={zoomed ? { clipPath: cut } : undefined}
                >
                  {box ? (
                    <rect className="st-marquee" x={box.x} y={box.y} width={box.w} height={box.h} />
                  ) : (
                    groupBox &&
                    still && (
                      <Frame
                        key={grip}
                        box={groupBox}
                        place={
                          moving?.ids.includes(group[0]?.id)
                            ? { ...moving.place, cx: still.cx, cy: still.cy }
                            : still
                        }
                        unit={unit}
                        view={view}
                        onStart={noop}
                        onChange={(place) => setMoving({ ids: group.map((l) => l.id), place })}
                        onEnd={moveGroup}
                        onCancel={letGo}
                      />
                    )
                  )}
                </svg>
              )}
              {drawing && !streaming && (
                <DrawLayer
                  key={drawing.kind}
                  control={drawControl}
                  kind={drawing.kind}
                  viewBox={viewBox}
                  place={drawInto}
                  unit={unit}
                  k={drawScale}
                  onDone={drawn}
                  onCancel={() => setDrawing(null)}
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
              <Field phase={phase} board={board} at={lead} />
              {layers.length === 0 && !active && !streaming && !drawing && !trial && (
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
            {group.length > 0 && (
              <div className="st-card-wrap" role="region" aria-label="Selection">
                <SelectionCard
                  key={grip}
                  count={group.length}
                  box={groupBox}
                  onPlace={(p, live) => {
                    if (!still) return;
                    const place = { ...still, ...p };
                    if (live) setMoving({ ids: group.map((l) => l.id), place });
                    else if (JSON.stringify(place) === JSON.stringify(still)) setMoving(null);
                    else moveGroup(place); // unchanged
                  }}
                  onDuplicate={duplicateGroup}
                  onDelete={() => {
                    focusStep(layers.findLast((l) => !group.includes(l)));
                    removeGroup();
                  }}
                  onDone={() => {
                    focusStep(group[group.length - 1]);
                    setPicked([]);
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
            {!active && !streaming && !group.length && (
              <p className="ui-note st-none">
                {layers.length
                  ? "Click a step, or its shape in the drawing, to open its tool here. Shift-click to pick several."
                  : "The tool for each part opens here."}
              </p>
            )}
          </aside>
          <span ref={tagRef} className="ui-tag st-part-tag" aria-hidden="true" />
        </div>

        <form
          className="st-ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (streaming || voice.listening) return;
            setPrompt("");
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
            <input
              ref={askBox}
              data-quick={quick === "idle" ? undefined : quick}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                quick === "listening"
                  ? "Listening with Claude. Say what you want to make"
                  : quick === "writing"
                    ? "Claude is writing it down…"
                    : voice.listening
                      ? "Listening. Say what you want to make"
                      : comparing
                        ? 'Change these options: "bolder", "try a fourth"…'
                        : inside
                          ? `Change ${words(inside)}: "thinner", "another colour"…`
                          : active && !sizing
                            ? "Change this part, or say what comes next…"
                            : "What do you want to make next?"
              }
              aria-label="Ask for a tool"
              readOnly={streaming || voice.listening}
            />
            {quickKey && (
              <span className="st-keyhint" aria-hidden="true">
                Hold <kbd>{quickKey}</kbd> to talk
              </span>
            )}
            {quickKey && (
              <span id="st-quick" className="st-sr">
                Or hold {quickKey} for Claude&apos;s quick write
              </span>
            )}
            <button
              type="button"
              className="ui-btn is-icon is-large st-mic"
              onClick={listen}
              disabled={streaming && !voice.listening}
              aria-pressed={voice.listening}
              aria-label={voice.listening ? "Stop listening" : "Speak instead of typing"}
              aria-describedby={quickKey ? "st-quick" : undefined}
              data-tip={quickKey ? `Or hold ${quickKey} for Claude's quick write` : undefined}
            >
              {voice.listening ? <i className="st-mic-live" /> : <Icon d={ICONS.mic} />}
            </button>
            <button
              type="submit"
              className="ui-btn is-main is-large"
              disabled={streaming || voice.listening || !prompt.trim()}
            >
              <span>{comparing ? "Change options" : active && !sizing ? "Go" : "Get tool"}</span>
              <Icon d={ICONS.send} size={16} />
            </button>
          </div>
          {/* Always one line tall, so hints don't move the artboard */}
          <p className={failed && status ? "st-status is-error" : "st-status"} role="status">
            {failed && status && <Icon d={ICONS.alert} size={14} />}
            {status ||
              (drawing ? (
                [
                  drawing.into && `Drawing into ${titleIn(active?.program ?? "", "this tool")}.`,
                  DRAW_TOOLS.find((t) => t.kind === drawing.kind)?.hint,
                ]
                  .filter(Boolean)
                  .join(" ")
              ) : !streaming && offered ? (
                <>
                  {offered.say}
                  <button
                    type="button"
                    className="ui-btn is-small is-filled st-idea is-offer"
                    onClick={takeOffer}
                  >
                    {offered.act}
                  </button>
                </>
              ) : !streaming && !prompt && ideas.length > 0 ? (
                <>
                  {ideasFor?.question ?? "Next"}
                  {ideas.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      className="ui-btn is-small is-filled st-idea"
                      onClick={() => {
                        cancelVoice();
                        if (ideasFor?.question) ask(idea);
                        else nextPart(idea, openTool());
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
                        : group.length
                          ? `${group.length} selected`
                          : ""}
                </span>
              ))}
          </p>
        </form>
        <Pip mode={pipMode} say={pipSays} at={lead} previewG={previewG} onSettled={settle} />
      </main>

      {/* Saved steps: each renders its tool's shapes into its slot in the drawing */}
      <div hidden>
        {layers.map((l) => (
          <SavedLayer
            key={l.id}
            program={l.program}
            state={l.state}
            board={trial?.size ?? board}
            target={slots[l.id] ?? null}
          />
        ))}
      </div>
    </div>
  );
}
