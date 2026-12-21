import { SPEECH_MODEL } from "@/lib/studio/model";

const MOST_BYTES = 4_000_000; // several minutes of speech, and under the 4.5 MB a Vercel function takes
const NOTHING = {
  error: { message: "That recording couldn't be read. Try again, or type instead." },
};

// One recording in, the words out. OpenUI Gateway has no speech to text, so this goes to Google's own API.
export async function POST(req: Request) {
  // A page on another site can't send these types without the browser asking first.
  const type = /^audio\/(webm|mp4)\b/.exec(req.headers.get("content-type") ?? "")?.[1];
  if (!type) return Response.json({ error: { message: "Send a recording" } }, { status: 415 });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return Response.json({ error: { message: "No GEMINI_API_KEY yet" } }, { status: 503 });
  if (Number(req.headers.get("content-length")) > MOST_BYTES)
    return Response.json({ error: { message: "That recording is too long" } }, { status: 413 });
  const audio = Buffer.from(await req.arrayBuffer());
  if (!audio.length) return Response.json(NOTHING, { status: 400 });
  if (audio.length > MOST_BYTES)
    return Response.json({ error: { message: "That recording is too long" } }, { status: 413 });

  // Every word as it was said: the model that writes the tools settles what they meant. Google's "smart" mode
  // would tidy it here, but it also obeys spoken edits, and "make it red" is one.
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      model: SPEECH_MODEL,
      store: false,
      input: [
        {
          type: "audio",
          data: audio.toString("base64"),
          mime_type: type === "mp4" ? "audio/m4a" : "audio/webm",
        },
      ],
    }),
    signal: req.signal,
  }).catch(() => null);
  const reply = (await res?.json().catch(() => null)) as {
    error?: { message?: string };
    steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  } | null;
  if (!res?.ok || !reply)
    return Response.json(
      reply?.error?.message ? { error: { message: reply.error.message } } : NOTHING,
      {
        status: res && !res.ok ? res.status : 502,
      },
    );
  const text = (reply.steps ?? [])
    .flatMap((s) => (s.type === "model_output" ? (s.content ?? []) : []))
    .map((c) => (c.type === "text" ? c.text : ""))
    .join("");
  return Response.json({ text });
}
