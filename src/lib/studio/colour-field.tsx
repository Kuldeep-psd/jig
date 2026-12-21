"use client";

import { useEffect, useState, type CSSProperties } from "react";

import { Icon, ICONS } from "./look";

type Props = {
  label?: string;
  value: unknown;
  colours: string[];
  set: (colour: string) => void;
  /** Where the colour they mixed is kept while the tool is open, and this field's name there. */
  mixes?: { current: Map<string, string> };
  id?: string;
};
/** A colour in its well: its name, the colours on offer, the one the person mixed, and the way to mix another. */
export function ColourField({ label, value, colours, set, mixes, id = "" }: Props) {
  const now = typeof value === "string" ? value : "",
    [mixed, setMixed] = useState(() => mixes?.current.get(id) ?? "");
  // Going back to an offered colour doesn't lose the one they mixed.
  if (now && now !== mixed && !colours.includes(now)) setMixed(now);
  useEffect(() => {
    if (mixes && mixed) mixes.current.set(id, mixed);
  }, [mixes, id, mixed]);
  const all = mixed && !colours.includes(mixed) ? [...colours, mixed] : colours,
    at = all.indexOf(now);
  return (
    <div className="ui-field ui-colours">
      <span>{label ?? "Colour"}</span>
      <div>
        <div
          role="radiogroup"
          aria-label={label ?? "Colour"}
          onKeyDown={(e) => {
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (!step || !all.length) return;
            e.preventDefault();
            e.stopPropagation(); // or it would nudge the step too
            const i = (Math.max(0, at) + step + all.length) % all.length;
            set(all[i]);
            (e.currentTarget.children[i] as HTMLElement | undefined)?.focus();
          }}
        >
          {all.map((c, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={i === at}
              tabIndex={i === Math.max(0, at) ? 0 : -1}
              aria-label={c}
              className={c === "none" ? "ui-colour is-none" : "ui-colour"}
              style={{ "--colour": c } as CSSProperties}
              onClick={() => set(c)}
            />
          ))}
        </div>
        <label className="ui-colour is-any">
          <Icon d={ICONS.plus} size={14} />
          <input
            type="color"
            aria-label={`Any ${(label ?? "colour").toLowerCase()}`}
            value={/^#[\da-f]{6}$/i.test(now) ? now : "#000000"}
            onChange={(e) => set(e.target.value)}
          />
        </label>
      </div>
    </div>
  );
}
