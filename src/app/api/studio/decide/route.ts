import { JEV_MODEL, questionsFor, type DecideState } from "@/lib/studio/decide";

// Asks Jev what a request refers to. Without TYPESAFE_API_KEY it answers 204 and the studio offers nothing.
export async function POST(req: Request) {
  // Only this page sends JSON: a form or script on another site can't without the browser asking first.
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: { message: "Send JSON" } }, { status: 415 });
  const key = process.env.TYPESAFE_API_KEY;
  if (!key) return new Response(null, { status: 204 });
  const body = (await req.json().catch(() => null)) as Partial<DecideState> | null;
  const names = (v: unknown) =>
    Array.isArray(v)
      ? v
          .filter((n): n is string => typeof n === "string")
          .slice(0, 60)
          .map((n) => n.slice(0, 80))
      : [];
  if (typeof body?.request !== "string" || !body.request.trim() || body.request.length > 2000)
    return Response.json(
      { error: { message: "request must be 1 to 2,000 characters" } },
      { status: 400 },
    );
  const open =
    body.openTool && typeof body.openTool.title === "string"
      ? { title: body.openTool.title.slice(0, 80), parts: names(body.openTool.parts) }
      : null;
  const state: DecideState = { request: body.request, openTool: open, steps: names(body.steps) };
  const questions = questionsFor(state);
  if (!questions) return new Response(null, { status: 204 });

  const res = await fetch("https://api.typesafe.ai/v1/systemone", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: JEV_MODEL, state, questions }),
    signal: AbortSignal.any([req.signal, AbortSignal.timeout(5000)]),
  }).catch(() => null);
  if (!res?.ok) return new Response(null, { status: 204 }); // an offer is optional: no answer means no offer
  const got = (await res.json().catch(() => null)) as { model?: string; answers?: unknown } | null;
  if (!got?.answers) return new Response(null, { status: 204 });
  return Response.json({ model: got.model, answers: got.answers });
}
