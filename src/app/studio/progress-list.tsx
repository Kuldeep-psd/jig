"use client";

import { PipFace } from "@/lib/studio/look";
import { counted, type Stage } from "@/lib/studio/progress";

const STEPS = [
  { ahead: "Working out your tool", done: "Worked out your tool" },
  { ahead: "Drawing the shapes", done: "Drew the shapes" },
  { ahead: "Placing the knobs", done: "Placing the knobs" },
  { ahead: "Ready to drag", done: "Ready to drag" },
];

/** What has arrived of a new tool. It starts in the placeholder and carries on in the card once OpenUI renders that. */
export function ProgressList({
  stage,
  now,
  program,
}: {
  stage: Stage;
  now: string;
  program: string;
}) {
  const at = stage === "wait" || stage === "card" ? 0 : stage === "knobs" ? 2 : 1;
  return (
    <ol className="ts-progress">
      {STEPS.map(({ ahead, done }, i) => (
        <li key={ahead} className={i < at ? "is-done" : i === at ? "is-now" : undefined}>
          {i === at ? <PipFace /> : <i />}
          <span className={i === at ? "ts-busy" : undefined}>
            {i === at ? now : i < at ? done : ahead}
          </span>
          {i === at && i > 0 && <small>{counted(program, i === 1 ? "shape" : "knob")}</small>}
        </li>
      ))}
    </ol>
  );
}
