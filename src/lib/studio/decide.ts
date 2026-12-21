// "Did you mean": Jev (TypeSafe's System One model) gives calibrated yes/no probabilities about what a request
// refers to, and fixed rules here decide whether to offer the other reading. Jev never changes what happens on its
// own and never holds up the reply: the tool is made as asked, and an offer is one click to redo it the other way.
// The wording and the cut-offs live only here: Jev's probabilities are tuned to the exact words, so change them with care.

export const JEV_MODEL = "jev-1.16.0"; // pinned (LTS), so the probabilities don't move under the thresholds

/** What Jev is shown: the request, and only names, never geometry (Jev is weak at numbers). */
export type DecideState = {
  request: string;
  openTool: { title: string; parts: string[] } | null;
  steps: string[];
};
type Noul = { type: "noul"; instructions: string; criteria?: { true: string; false: string } };
type Choice = { type: "choice"; instructions: string; criteria: Record<string, string | null> };

const stepKey = (i: number, title: string) => `step ${i + 1}: ${title}`;

export function questionsFor(state: DecideState): Record<string, Noul | Choice> | null {
  if (state.openTool)
    return {
      edit: {
        type: "noul",
        instructions:
          "Does the request change how the open tool's own part looks, rather than ask for another part or thing?",
        criteria: {
          true: "It changes the part that is open, e.g. thinner, another colour, more petals, a rounder tip.",
          false:
            "It asks for another part or thing to be made, even one attached to it, e.g. add a stem, now the lamp, a rock underneath, a sun in the sky.",
        },
      },
    };
  if (!state.steps.length) return null;
  return {
    existing: {
      type: "noul",
      instructions:
        "Does the request ask to change something already in the drawing, rather than add something new?",
    },
    which: {
      type: "choice",
      instructions: "Which step of the drawing is the request about?",
      criteria: Object.fromEntries(state.steps.map((t, i) => [stepKey(i, t), null])),
    },
  };
}

// Cut-offs from TypeSafe's guidance: above 0.7 is yes, below 0.3 is no, and in between the studio asks.
const SURE = 0.7,
  UNSURE = 0.3;

export type Answers = {
  model?: string;
  answers?: Record<string, { noul?: number; choice?: string; confidence?: number }>;
};
export type Offer = { say: string; act: string; p: number } & (
  { kind: "new" } | { kind: "open" } | { kind: "step"; step: number }
);

/** The other reading worth offering, or null when Jev agrees with what was done. */
export function offerFor(state: DecideState, got: Answers | null, movedOn = false): Offer | null {
  const a = got?.answers;
  if (!a) return null;
  if (state.openTool) {
    const p = a.edit?.noul;
    if (typeof p !== "number") return null;
    if (movedOn)
      return p < SURE
        ? null
        : {
            kind: "open",
            p,
            say: `This sounds like a change to ${state.openTool.title}.`,
            act: `Change ${state.openTool.title} instead`,
          };
    if (p >= SURE) return null;
    return {
      kind: "new",
      p,
      say: p < UNSURE ? "This sounds like another part." : "Meant another part?",
      act: "Make it its own step",
    };
  }
  const p = a.existing?.noul,
    which = a.which?.choice,
    step = state.steps.findIndex((t, i) => stepKey(i, t) === which);
  if (typeof p !== "number" || p < UNSURE || step < 0 || (a.which?.confidence ?? 0) < 0.5)
    return null;
  return {
    kind: "step",
    step,
    p,
    say:
      p >= SURE
        ? `This sounds like a change to ${state.steps[step]}.`
        : `Meant ${state.steps[step]}?`,
    act: `Change ${state.steps[step]} instead`,
  };
}
