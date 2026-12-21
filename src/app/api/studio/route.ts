import studioSpec from "@/generated/studio-spec.json";
import { createOpenAI } from "@ai-sdk/openai";
import { createParser, generateSystemPrompt, isElementNode } from "@openuidev/lang-core";
import { createTextStreamResponse, streamText } from "ai";

import { STUDIO_MODEL } from "@/lib/studio/model";
import { STREAM_ERROR } from "@/lib/studio/stream";

const { promptOptions, ...library } = studioSpec;
const system = generateSystemPrompt({ cloud: true, library, promptOptions });
const parser = createParser(studioSpec.schema, studioSpec.root);

/** Which interface the open reply is: refining a Compare must return a Compare, not collapse it into a Tool. */
function openKind(program: unknown): "Compare" | "Tool" {
  if (typeof program !== "string") return "Tool";
  const ui = parser.parse(program).root?.props.ui;
  return isElementNode(ui) && ui.typeName === "Compare" ? "Compare" : "Tool";
}
const INSTRUCTION = {
  first: "The drawing is empty. Build the interface for its first part, and only that part.",
  next: 'Build the interface for the next part, and only that part, with step "next" if a tool is open, or "under" if it goes behind steps already there.',
  drawing:
    'No tool is open. Settle which steps the request is about and what it does to them. Another part or thing the drawing does not have yet: a Reply with a Tool for that new part alone, step "next", or "under" if it goes behind steps already there. A change to one step: the whole Tool of that step, revised, keeping its $variable names, with step "change" and that step\'s number. Changes to several steps, or moving, resizing, reordering, copying or removing any: an Edit.',
  Tool: 'A tool is open. First decide which of two things the request is. A change to the part it makes (thinner, another colour, more teeth, a rounder tip): return the whole revised Reply with that Tool, keeping its $variable names, and step "change". Another part or another thing, even one attached to it (add a stem, now the lamp, a rock underneath): return a Reply with a Tool for that new part alone (when it is a thing with several parts itself, like a boat, only its first part, the hull) and step "next", or "under" if it goes behind steps already there; the open part is kept as its own step, so never repeat it. When one request does both (make it red and add a lamp), make the change, with step "change", and put the other part first in ideas. They may instead ask for options to compare (step "change" for versions of the open part, "next" for versions of another part), a different canvas size or to draw by hand. When it is a change, drawnByHand lists the pieces the person drew themselves: keep them in the Tool under the same names, changed only if the request is about them. If the request names a saved step rather than the open tool, revise that step\'s Tool instead, with step "change" and its number. Changes to several steps, or moving, reordering, copying or removing whole steps, are an Edit, which can include the open tool by its step number.',
  change:
    'The person said this is a change to the open tool: return the whole revised Reply with that Tool, keeping its $variable names, and step "change". drawnByHand lists the pieces the person drew themselves: keep them in the Tool under the same names, changed only if the request is about them.',
  Compare:
    "The person is refining the open comparison: return the whole revised Reply with that Compare and its options, keeping the Tool's $variable names. Change every option the request applies to. Only when the request is plainly about something else, answer it as usual.",
};

type Step = { title?: unknown; program?: unknown; state?: unknown };

// One request in, one Tool program streamed out. The drawing itself stays in the browser.
export async function POST(req: Request) {
  // Only this page sends JSON: a form or script on another site can't without the browser asking first.
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: { message: "Send JSON" } }, { status: 415 });
  const apiKey = process.env.THESYS_API_KEY;
  if (!apiKey) {
    return Response.json(
      {
        error: { message: "No THESYS_API_KEY yet: run npx @openuidev/cli@latest generate-api-key" },
      },
      { status: 503 },
    );
  }

  const { prompt, canvas, scene, drawing, current, inside, as, recent } = ((await req
    .json()
    .catch(() => null)) ?? {}) as {
    prompt?: unknown;
    canvas?: unknown;
    scene?: unknown;
    drawing?: Step[];
    current?: Step | null;
    inside?: unknown;
    as?: unknown;
    recent?: unknown;
  };
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 2000) {
    return Response.json(
      { error: { message: "prompt must be 1 to 2,000 characters" } },
      { status: 400 },
    );
  }
  const context = JSON.stringify({
    canvas: canvas ?? null,
    scene: scene ?? null,
    drawing: Array.isArray(drawing) ? drawing : [],
    openTool: current ?? null,
    recent: Array.isArray(recent) ? recent.slice(-5) : [],
  });
  if (context.length > 100_000)
    return Response.json(
      { error: { message: "The drawing is too large to send" } },
      { status: 413 },
    );
  // Only a piece's name, as the program writes it, ever reaches the prompt.
  const within =
    current && typeof inside === "string" && /^\w{1,60}$/.test(inside)
      ? ` They are looking at its piece ${inside}: unless the request names something else, it is about that piece, so leave the others as they are.`
      : "";

  const open = current && openKind(current.program);
  const asked =
    as === "next"
      ? "next"
      : open === "Tool" && as === "change"
        ? "change"
        : (open ?? (Array.isArray(drawing) && drawing.length ? "drawing" : "first"));

  const openai = createOpenAI({ baseURL: "https://api.thesys.dev/v1", apiKey });
  const result = streamText({
    model: openai.chat(STUDIO_MODEL),
    system,
    reasoning: "low",
    // Gateway answers every billing refusal with a 429, so a retry would only delay its message.
    maxRetries: 0,
    // Don't forbid notes before the program: they are where it works out positions, and without them windows ran past walls.
    // "Straight away" matters: without it the model thinks for several seconds before revising an open tool.
    prompt: `Reply with the program straight away. ${INSTRUCTION[asked]}${within}\n\nRequest: ${prompt}\n\nCanvas edges; scene, where each step and the open tool really are on the canvas (measured boxes, canvas units); the drawing so far (each saved step: the tool that made it and the values the person set); and recent, the last requests and what came of them, oldest first:\n${context}`,
    abortSignal: req.signal,
  });

  // toTextStream drops error parts, so a refusal would look like an empty reply. Send its message after a marker instead.
  const stream = result.stream.pipeThrough(
    new TransformStream({
      transform(part, controller: TransformStreamDefaultController<string>) {
        if (part.type === "text-delta") controller.enqueue(part.text);
        else if (part.type === "error")
          controller.enqueue(
            STREAM_ERROR +
              ((part.error as { message?: string } | null)?.message || String(part.error)),
          );
        else if (part.type === "finish" && part.finishReason === "length")
          controller.enqueue(
            `${STREAM_ERROR}The reply was too long to finish. Ask for less at once.`,
          );
      },
    }),
  );
  return createTextStreamResponse({ stream });
}
