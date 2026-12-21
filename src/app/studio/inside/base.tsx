"use client";

import { useState, type ReactNode } from "react";

import { NumberField } from "@/lib/studio/number-field";
import { Icon, ICONS } from "@/lib/studio/look";

import { DRAW_TOOLS } from "../draw";

const Specimen = ({ name, why, children }: { name: string; why: string; children: ReactNode }) => (
  <div className="in-specimen">
    <div>
      <h4>{name}</h4>
      <p>{why}</p>
    </div>
    <div className="in-base">{children}</div>
  </div>
);

const COLOURS = ["#4b5660", "#7d8890", "#1d3f72", "#f2a516"];
function BodyColour({ value, set }: { value: string; set: (colour: string) => void }) {
  return (
    <>
      <span className="ui-label">Body colour</span>
      <div
        className="ui-swatches"
        role="radiogroup"
        aria-label="Body colour"
        onKeyDown={(e) => {
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const i = (COLOURS.indexOf(value) + step + COLOURS.length) % COLOURS.length;
          set(COLOURS[i]);
          (e.currentTarget.children[i] as HTMLElement).focus();
        }}
      >
        {COLOURS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === value}
            aria-label={c}
            tabIndex={c === value ? 0 : -1}
            className="ui-swatch"
            style={{ background: c }}
            onClick={() => set(c)}
          />
        ))}
      </div>
    </>
  );
}

/** Everything the interface is made of, in the same classes the studio uses. */
export function BaseSheet() {
  const [n, setN] = useState(260),
    [teeth, setTeeth] = useState(12),
    [x, setX] = useState(500),
    [y, setY] = useState(500),
    [tool, setTool] = useState(0),
    [colour, setColour] = useState("#4b5660");
  return (
    <>
      <Specimen
        name="Button"
        why="One shape. Its fill says what it is: no fill is a place to go, a fill is something to do, and white is the one that carries on."
      >
        {(
          [
            ["Go", ""],
            ["Do", "is-filled"],
            ["Carry on", "is-main"],
            ["Delete", "is-filled is-danger"],
          ] as const
        ).map(([label, kind]) => (
          <div key={label} className="ui-row">
            <button type="button" className={`ui-btn ${kind}`}>
              {label}
            </button>
            {kind !== "is-main" && (
              <button type="button" className={`ui-btn ${kind}`} aria-pressed="true">
                On
              </button>
            )}
            <button type="button" className={`ui-btn ${kind}`} disabled>
              Off
            </button>
            <button type="button" className={`ui-btn is-small ${kind}`}>
              Small
            </button>
            <button type="button" className={`ui-btn is-large ${kind}`}>
              Large
            </button>
            <button type="button" className={`ui-btn is-icon ${kind}`} aria-label={`${label} icon`}>
              <Icon d={ICONS.copy} size={16} />
            </button>
          </div>
        ))}
      </Specimen>
      <Specimen
        name="Field"
        why="A value sits in a well with its name, so the two read as one thing. Drag anywhere on it to change the number, or click to type."
      >
        <div className="in-narrow ui-group">
          <NumberField label="Body size" glyph="circle" value={n} set={setN} min={0} max={1000} />
          <div className="ui-pair">
            <NumberField label="X" value={x} set={setX} />
            <NumberField label="Y" value={y} set={setY} />
          </div>
          <label className="ui-field is-words">
            <span>Words</span>
            <input type="text" defaultValue="Hello" />
          </label>
          <label className="ui-switch">
            Follow the time
            <input type="checkbox" defaultChecked />
          </label>
        </div>
      </Specimen>
      <Specimen name="Colour" why="Square, because you press it. Round is kept for what you drag.">
        <div className="in-narrow ui-group">
          <BodyColour value={colour} set={setColour} />
        </div>
      </Specimen>
      <Specimen name="Drawing tools" why="The same set wherever you can draw.">
        <div className="ui-tools" role="group" aria-label="Drawing tools">
          {DRAW_TOOLS.map((t, i) => (
            <button
              key={t.kind}
              type="button"
              className={`ui-btn is-icon${i === 2 ? " is-after-gap" : ""}`}
              aria-label={t.label}
              aria-pressed={i === tool}
              onClick={() => setTool(i)}
            >
              <Icon d={t.icon} />
            </button>
          ))}
        </div>
      </Specimen>
      <Specimen
        name="Surface"
        why="Anything that floats. Corners of 16 around 8 of padding, so the corners inside run parallel. Names line up down the left, values down the right."
      >
        <div className="in-narrow ui-surface ui-stack">
          <div className="ui-group">
            <NumberField label="Body size" glyph="circle" value={n} set={setN} min={0} max={1000} />
            <NumberField
              label="Teeth"
              glyph="diamond"
              value={teeth}
              set={setTeeth}
              min={3}
              max={40}
            />
          </div>
          <div className="ui-group">
            <BodyColour value={colour} set={setColour} />
          </div>
        </div>
      </Specimen>
    </>
  );
}
