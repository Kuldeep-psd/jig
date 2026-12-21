"use client";

import { KNOB } from "@/lib/studio/look";
import type { SampleTool } from "@/lib/studio/samples";

/** What the empty canvas says, with a few requests to start from. */
export function Welcome({
  samples,
  onAsk,
}: {
  samples: SampleTool[];
  onAsk: (prompt: string) => void;
}) {
  return (
    <div className="st-empty">
      <svg className="st-empty-mark" viewBox="0 0 64 24" width="64" height="24" aria-hidden="true">
        <path d="M12 12h40" stroke="#c4c6cc" strokeWidth="1.5" strokeDasharray="3 3" />
        <circle cx="10" cy="12" r="7" fill="none" stroke="rgba(11,11,14,.45)" strokeWidth="1" />
        <circle cx="10" cy="12" r="5.5" fill={KNOB} stroke="#fff" strokeWidth="2" />
        <rect
          x="49"
          y="7"
          width="10"
          height="10"
          rx="1"
          transform="rotate(45 54 12)"
          fill={KNOB}
          stroke="#fff"
          strokeWidth="2"
        />
      </svg>
      <h2>
        <span>Ask for a tool.</span>
        <span>Make the art with it.</span>
      </h2>
      <p>Each step gets its own knobs and a few controls. Or pick up the pen.</p>
      {samples.length > 0 && (
        <div className="st-chips">
          {samples.map((sample) => (
            <button
              key={sample.prompt}
              type="button"
              className="ui-btn"
              onClick={() => onAsk(sample.asks ?? sample.prompt)}
            >
              {sample.prompt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
