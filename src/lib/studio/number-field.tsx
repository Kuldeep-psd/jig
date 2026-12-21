"use client";

import { useState } from "react";

import { Glyph } from "./look";
import { useScrub } from "./scrub";

type Props = {
  label: string;
  value: number;
  set: (v: number, live?: boolean) => void;
  min?: number;
  max?: number;
  step?: number;
  glyph?: "circle" | "diamond";
  link?: string;
  name?: string;
  /** Only the number it is left on counts, not each on the way to it: those come with live. */
  whole?: boolean;
};
/** A number in its well: drag it sideways, or click and type. */
export function NumberField({
  label,
  value,
  set,
  min = -10000,
  max = 10000,
  step = 1,
  glyph,
  link,
  name,
  whole,
}: Props) {
  const [draft, setDraft] = useState<string | null>(null); // what is being typed or dragged to, which may not be a number yet
  const shown = Math.round(value * 10) / 10;
  const settle = () => {
    const v = Number(draft),
      next = Math.min(max, Math.max(min, v));
    if (draft?.trim() && Number.isFinite(v) && Math.abs(next - (whole ? shown : value)) > 1e-6)
      set(next); // leaving the box is not another change
    setDraft(null);
  };
  const scrub = useScrub({
    value: shown,
    min,
    max,
    step,
    set: (v) => {
      if (whole) setDraft(String(v));
      set(v, whole);
    },
    end: whole
      ? (v) => {
          setDraft(null);
          set(v ?? shown);
        }
      : undefined,
  });
  return (
    <label className="ui-field is-scrub ts-num" data-knob={link} {...scrub}>
      <span>
        {glyph && <Glyph shape={glyph} />}
        <span>{label}</span>
      </span>
      <input
        type="number"
        aria-label={name}
        value={draft ?? String(shown)}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = e.target.valueAsNumber;
          setDraft(e.target.value);
          if (!whole && v >= min && v <= max) set(v);
        }}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (whole) e.currentTarget.blur();
            else settle();
          }
        }}
      />
    </label>
  );
}
