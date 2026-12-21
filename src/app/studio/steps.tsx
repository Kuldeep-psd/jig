"use client";

import type { Ref } from "react";

import { Icon, ICONS, Mark } from "@/lib/studio/look";

/** The sidebar: undo and redo, the canvas size, the steps made so far, and export. */
export function Steps({
  steps,
  listRef,
  isOn,
  making,
  canvas,
  busy,
  isMac,
  onUndo,
  onRedo,
  onCanvas,
  onStep,
  onExport,
}: {
  steps: { id: string; title: string }[];
  listRef: Ref<HTMLOListElement>;
  isOn: (i: number) => boolean;
  /** The step not yet saved: its title, or null while it is still being made. Undefined when there is none. */
  making?: string | null;
  canvas: { w: number; h: number; isOpen: boolean };
  /** A request is in flight, so nothing here can be used. */
  busy: boolean;
  isMac: boolean;
  /** These four are undefined when there is nothing for them to do. */
  onUndo?: () => void;
  onRedo?: () => void;
  onExport?: () => void;
  onCanvas?: () => void;
  onStep: (i: number, more: boolean) => void;
}) {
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
          <li key={step.id}>
            <button
              type="button"
              disabled={busy}
              className="ui-btn is-row st-step"
              aria-pressed={isOn(i)}
              onClick={(e) => onStep(i, e.shiftKey)}
            >
              <span className="st-num">{i + 1}</span>
              <span className="st-name">{step.title}</span>
            </button>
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
