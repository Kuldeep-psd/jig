"use client";

import {
  Fragment,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";

import type { Step } from "@/lib/studio/actions";
import { landing, placed } from "@/lib/studio/groups";
import { Icon, ICONS, Mark } from "@/lib/studio/look";
import { isBackground } from "@/lib/studio/program";

const never = () => () => {};
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** Which keys to name. The server can't know the computer, so it draws the Mac ones. */
export const useIsMac = () => useSyncExternalStore(never, onMac, () => true);

/** What can be done to a row without opening it. */
function RowActions({
  name,
  hidden,
  busy,
  onHide,
  onDelete,
}: {
  name: string;
  hidden?: boolean;
  busy: boolean;
  onHide?: () => void;
  onDelete: () => void;
}) {
  return (
    <span className="st-acts">
      <button
        type="button"
        className="ui-btn is-small is-icon"
        aria-label={`Delete ${name}`}
        title="Delete"
        disabled={busy}
        onClick={onDelete}
      >
        <Icon d={ICONS.close} size={14} />
      </button>
      {onHide && (
        <button
          type="button"
          className="ui-btn is-small is-icon st-eye"
          aria-label={`${hidden ? "Show" : "Hide"} ${name}`}
          title={hidden ? "Show" : "Hide"}
          disabled={busy}
          onClick={onHide}
        >
          <Icon d={hidden ? ICONS.hide : ICONS.show} size={14} />
        </button>
      )}
    </span>
  );
}

/** Steps on their way to another place in the list: one, or a whole group. `into` is the group a step would join, null for none. */
type Drag = { ids: string[]; group?: string; to: number; into?: string | null };

/** The sidebar: undo and redo, the canvas size, the steps made so far, and export. */
export function Steps({
  steps,
  spot,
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
  onPickAll,
  onRenameGroup,
  onHide,
  onDelete,
  onDiscard,
  onExport,
}: {
  steps: Step[];
  /** Where the step not yet saved goes among them. */
  spot: number;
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
  onMove: (ids: string[], to: number, into?: string | null) => void;
  onRename: (i: number, title: string) => void;
  onPickAll: (ids: string[], more: boolean) => void;
  onRenameGroup: (id: string, name: string) => void;
  onHide: (ids: string[], hidden: boolean) => void;
  onDelete: (ids: string[]) => void;
  /** Puts away the step that isn't saved yet. */
  onDiscard?: () => void;
}) {
  const isMac = useIsMac();
  const [naming, setNaming] = useState<string | null>(null);
  const [shut, setShut] = useState<string[]>([]); // groups that show only their name
  const [drag, setDrag] = useState<Drag | null>(null);
  const press = useRef<{ ids: string[]; group?: string; y: number } | null>(null);
  const dragged = useRef(false); // the click that ends a drag opens nothing
  const idsIn = (group: string) => steps.filter((l) => l.group?.id === group).map((l) => l.id);
  const move = (e: PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p || !e.buttons || (!drag && Math.abs(e.clientY - p.y) < 5)) return;
    if (!drag) e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = true;
    const y = e.clientY,
      rows = [...e.currentTarget.closest("ol")!.querySelectorAll<HTMLElement>("li[data-row]")].map(
        (row) => {
          const { top, bottom } = row.getBoundingClientRect();
          return {
            id: row.dataset.row!,
            group: row.dataset.in,
            past: y > (top + bottom) / 2,
            bottom,
          };
        },
      );
    const holds = ({ id }: { id: string }) => idsIn(id).length, // a group's name stands for its steps while it is shut
      isStep = ({ id }: { id: string }) => steps.some((l) => l.id === id);
    const under = rows.filter((r) => r.past && !p.ids.includes(r.id) && r.id !== p.group);
    const to = under.reduce((n, r) => n + (isStep(r) ? 1 : shut.includes(r.id) ? holds(r) : 0), 0);
    // From a group's name to the end of its last step is inside it.
    const inside = rows.find(
      (r) =>
        r.past &&
        !isStep(r) &&
        !shut.includes(r.id) &&
        y <= (rows.findLast((x) => x.group === r.id) ?? r).bottom,
    );
    const free = steps.some((l) => p.ids.includes(l.id) && isBackground(l.program)); // a background joins none
    setDrag({ ...p, to, into: p.group ? undefined : free ? null : (inside?.id ?? null) });
  };
  /** Where a line shows what the drag would do. None when it would change nothing. */
  const mark = (() => {
    if (!drag) return null;
    const next = placed(steps, drag.ids, drag.to, drag.into);
    if (next.every((l, i) => l.id === steps[i].id && l.group?.id === steps[i].group?.id))
      return null;
    const rest = steps.filter((l) => !drag.ids.includes(l.id)),
      at = drag.into ? drag.to : landing(steps, drag.ids, drag.to),
      [below, above] = [rest[at - 1], rest[at]],
      row = (l: Step, head: boolean) =>
        l.group && (head || shut.includes(l.group.id)) ? l.group.id : l.id;
    if (drag.into)
      return above?.group?.id === drag.into
        ? { row: above.id, side: "above" }
        : { row: below?.group?.id === drag.into ? below.id : drag.into, side: "below" };
    return above
      ? { row: row(above, true), side: "above" }
      : { row: row(below, false), side: "below" };
  })();
  const drop = (keep: boolean) => {
    press.current = null;
    if (keep && drag && mark) onMove(drag.ids, drag.to, drag.into);
    setDrag(null);
  };
  const rowProps = (id: string) => ({
    "data-row": id,
    "data-drag": drag?.ids.includes(id) || drag?.group === id || undefined,
    "data-drop": mark?.row === id ? mark.side : undefined,
    "data-into": (mark?.row === id && drag?.into) || undefined,
  });
  const dragging = (what: { ids: string[]; group?: string }) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      dragged.current = false;
      if (!e.button && e.pointerType !== "touch") press.current = { ...what, y: e.clientY }; // a finger scrolls the list
    },
    onPointerMove: move,
    onPointerUp: () => drop(true),
    onPointerCancel: () => drop(false),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "F2") setNaming(what.group ?? what.ids[0]);
      if (e.key === "Escape" && drag) {
        e.stopPropagation(); // it cancels the drag, and leaves the open tool alone
        drop(false);
      }
    },
  });
  /** The box a row turns into while it is renamed. */
  const nameBox = (id: string, was: string, label: string, set: (name: string) => void) =>
    naming === id ? (
      <input
        className="ui-btn is-row st-rename"
        aria-label={label}
        defaultValue={was}
        maxLength={60}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          setNaming(null);
          const name = e.currentTarget.value.trim();
          if (name !== was) set(name);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = was;
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
    ) : null;
  const arriving = making !== undefined && (
    <li key="new">
      <span className={`ui-btn is-row st-step is-new ${busy ? "is-making" : "is-on"}`}>
        <span className="st-num">{busy ? <i /> : spot + 1}</span>
        <span className={busy ? "ts-busy" : "st-name"}>{making ?? "Making…"}</span>
      </span>
      {!busy && onDiscard && (
        <RowActions name={making ?? "step"} busy={busy} onDelete={onDiscard} />
      )}
    </li>
  );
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
        {steps.map((step, i) => {
          const { group } = step,
            first = group && steps[i - 1]?.group?.id !== group.id,
            all = first ? steps.filter((l) => l.group?.id === group.id) : [],
            ids = all.map((l) => l.id),
            folded = !!group && shut.includes(group.id);
          return (
            <Fragment key={step.id}>
              {i === spot && arriving}
              {first && (
                <li {...rowProps(group.id)} data-off={all.every((l) => l.hidden) || undefined}>
                  {nameBox(group.id, group.name, "Name of the group", (name) =>
                    onRenameGroup(group.id, name),
                  ) ?? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        className="ui-btn is-row st-step"
                        aria-label={`${group.name}, ${all.length} ${all.length > 1 ? "steps" : "step"}`}
                        aria-pressed={
                          folded
                            ? ids.some((id) => isOn(steps.findIndex((l) => l.id === id)))
                            : ids.every((id) => isOn(steps.findIndex((l) => l.id === id)))
                        }
                        title="Drag to reorder. Double-click to rename."
                        {...dragging({ ids, group: group.id })}
                        onClick={(e) => {
                          if (!dragged.current && e.detail < 2) onPickAll(ids, e.shiftKey);
                        }}
                        onDoubleClick={() => setNaming(group.id)}
                      >
                        <span className="st-num" />
                        <span className="st-name">{group.name}</span>
                      </button>
                      <button
                        type="button"
                        className="st-fold"
                        aria-expanded={!folded}
                        aria-label={`Steps in ${group.name}`}
                        onClick={() =>
                          setShut((now) =>
                            folded ? now.filter((id) => id !== group.id) : [...now, group.id],
                          )
                        }
                      >
                        <Icon d={ICONS.chevron} size={14} />
                      </button>
                      <RowActions
                        name={group.name}
                        hidden={all.every((l) => l.hidden)}
                        busy={busy}
                        onHide={() => onHide(ids, !all.every((l) => l.hidden))}
                        onDelete={() => onDelete(ids)}
                      />
                    </>
                  )}
                </li>
              )}
              {!folded && (
                <li {...rowProps(step.id)} data-in={group?.id} data-off={step.hidden || undefined}>
                  {nameBox(step.id, step.title, "Name of the step", (title) =>
                    onRename(i, title),
                  ) ?? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        className="ui-btn is-row st-step"
                        data-id={step.id}
                        data-at={i}
                        aria-pressed={isOn(i)}
                        title="Drag to reorder. Double-click to rename."
                        {...dragging({ ids: [step.id] })}
                        onClick={(e) => {
                          if (!dragged.current && e.detail < 2) onStep(i, e.shiftKey);
                        }}
                        onDoubleClick={() => setNaming(step.id)}
                      >
                        <span className="st-num">{arriving && i >= spot ? i + 2 : i + 1}</span>
                        <span className="st-name">{step.title}</span>
                      </button>
                      <RowActions
                        name={step.title}
                        hidden={step.hidden}
                        busy={busy}
                        onHide={() => onHide([step.id], !step.hidden)}
                        onDelete={() => onDelete([step.id])}
                      />
                    </>
                  )}
                </li>
              )}
            </Fragment>
          );
        })}
        {spot === steps.length && arriving}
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
