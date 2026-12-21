"use client";

import { useRef, useState, useSyncExternalStore, type PointerEvent, type Ref } from "react";

import { Icon, ICONS, Mark } from "@/lib/studio/look";

const never = () => () => {};
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** Which keys to name. The server can't know the computer, so it draws the Mac ones. */
export const useIsMac = () => useSyncExternalStore(never, onMac, () => true);

/** The sidebar: undo and redo, the canvas size, the steps made so far, and export. */
export function Steps({
  steps,
  listRef,
  isOn,
  making,
  canvas,
  busy,
  onUndo,
  onRedo,
  onCanvas,
  onStep,
  onMove,
  onRename,
  onExport,
}: {
  steps: { id: string; title: string }[];
  listRef: Ref<HTMLOListElement>;
  isOn: (i: number) => boolean;
  /** The step not yet saved: its title, or null while a new one is still being made. Undefined when there is none. */
  making?: string | null;
  canvas: { w: number; h: number; isOpen: boolean };
  /** A request is in flight, so nothing here can be used. */
  busy: boolean;
  /** These four are undefined when there is nothing for them to do. */
  onUndo?: () => void;
  onRedo?: () => void;
  onExport?: () => void;
  onCanvas?: () => void;
  onStep: (i: number, more: boolean) => void;
  onMove: (from: number, to: number) => void;
  onRename: (i: number, title: string) => void;
}) {
  const isMac = useIsMac();
  const [naming, setNaming] = useState<string | null>(null);
  // Dragging a step up or down the list. `to` is where it would land.
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const press = useRef<{ i: number; y: number } | null>(null);
  const dragged = useRef(false); // the click that ends a drag opens nothing
  const move = (e: PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p || !e.buttons || (!drag && Math.abs(e.clientY - p.y) < 5)) return;
    if (!drag) e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = true;
    const rows = [...(e.currentTarget.closest("ol")?.querySelectorAll("li[data-step]") ?? [])];
    const above = rows.filter((r, n) => {
      const b = r.getBoundingClientRect();
      return n !== p.i && e.clientY > b.top + b.height / 2;
    }).length;
    setDrag({ from: p.i, to: above });
  };
  const drop = (keep: boolean) => {
    press.current = null;
    if (keep && drag) onMove(drag.from, drag.to);
    setDrag(null);
  };
  return (
    <aside className="st-steps" aria-label="Steps">
      <div className="st-brand">
        <Mark />
        <h1 className="st-word" aria-label="Jig">
          j<span className="st-i">ı</span>g
        </h1>
        <span className="st-undo">
          <button
            type="button"
            className="ui-btn is-icon"
            aria-label="Undo"
            aria-keyshortcuts="Meta+Z Control+Z"
            data-tip={isMac ? "Undo  ⌘Z" : "Undo  Ctrl+Z"}
            disabled={!onUndo}
            onClick={onUndo}
          >
            <Icon d={ICONS.undo} />
          </button>
          <button
            type="button"
            className="ui-btn is-icon"
            aria-label="Redo"
            aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z"
            data-tip={isMac ? "Redo  ⇧⌘Z" : "Redo  Ctrl+Shift+Z"}
            disabled={!onRedo}
            onClick={onRedo}
          >
            <Icon d={ICONS.redo} />
          </button>
        </span>
      </div>
      <button
        type="button"
        className={canvas.isOpen ? "ui-btn is-row st-canvas is-on" : "ui-btn is-row st-canvas"}
        aria-current={canvas.isOpen || undefined}
        aria-label={`Canvas ${canvas.w} × ${canvas.h}`}
        disabled={busy}
        onClick={onCanvas}
      >
        <i
          style={{
            aspectRatio: canvas.w / canvas.h,
            [canvas.w > canvas.h ? "width" : "height"]: 16,
          }}
        />
        <span>Canvas</span>
        <span className="st-size">
          {canvas.w} × {canvas.h}
        </span>
      </button>
      {steps.length > 0 && (
        <div className="ui-label st-label">
          <span>Steps</span>
          <span>{steps.length}</span>
        </div>
      )}
      <ol ref={listRef}>
        {steps.map((step, i) => (
          <li
            key={step.id}
            data-step=""
            data-drag={drag?.from === i || undefined}
            data-drop={
              drag && drag.to !== drag.from && i === drag.to
                ? drag.to > drag.from
                  ? "below"
                  : "above"
                : undefined
            }
          >
            {naming === step.id ? (
              <input
                className="ui-btn is-row st-rename"
                aria-label="Name of the step"
                defaultValue={step.title}
                maxLength={60}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => {
                  setNaming(null);
                  onRename(i, e.currentTarget.value.trim());
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") e.currentTarget.value = step.title;
                  if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                }}
              />
            ) : (
              <button
                type="button"
                disabled={busy}
                className="ui-btn is-row st-step"
                aria-pressed={isOn(i)}
                title="Drag to reorder. Double-click to rename."
                onPointerDown={(e) => {
                  dragged.current = false;
                  if (!e.button && e.pointerType !== "touch") press.current = { i, y: e.clientY }; // a finger scrolls the list
                }}
                onPointerMove={move}
                onPointerUp={() => drop(true)}
                onPointerCancel={() => drop(false)}
                onClick={(e) => {
                  if (!dragged.current && e.detail < 2) onStep(i, e.shiftKey);
                }}
                onDoubleClick={() => setNaming(step.id)}
                onKeyDown={(e) => {
                  if (e.key === "F2") setNaming(step.id);
                  if (e.key === "Escape" && drag) {
                    e.stopPropagation(); // it cancels the drag, and leaves the open tool alone
                    drop(false);
                  }
                }}
              >
                <span className="st-num">{i + 1}</span>
                <span className="st-name">{step.title}</span>
              </button>
            )}
          </li>
        ))}
        {making !== undefined && (
          <li>
            <span className={`ui-btn is-row st-step is-new ${busy ? "is-making" : "is-on"}`}>
              <span className="st-num">{busy ? <i /> : steps.length + 1}</span>
              <span className={busy ? "ts-busy" : undefined}>{making ?? "Making…"}</span>
            </span>
          </li>
        )}
      </ol>
      <button
        type="button"
        className="ui-btn is-filled st-export"
        aria-label="Export SVG"
        onClick={onExport}
        disabled={!onExport}
      >
        <Icon d={ICONS.download} size={16} />
        <span>Export SVG</span>
      </button>
    </aside>
  );
}
