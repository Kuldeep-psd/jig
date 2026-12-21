import { useCallback, useEffect, useRef, useState } from "react";

// Talking to Jig. It listens until the person says they are done: a pause is them thinking, not the end.
// Where the server has a speech model, the microphone is recorded and what that model hears is what gets sent.
// Otherwise the browser's own speech recognition does it, and shows the words as they are said.
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onaudiostart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
};
type SpeechWindow = {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const LAST_WORD_MS = 300; // people press as they say the last word
const WRITING_MS = 1_500; // the longest wait for words the browser is still writing down
const MODEL_MS = 15_000; // the longest wait for the speech model
const ALONE_MS = 60_000; // and when the browser heard nothing to fall back on
const QUIET_MS = 60_000; // no new words for this long: they have walked away
const LONGEST_MS = 180_000;

const UNSUPPORTED =
  "This browser can't turn speech into text. Open the studio in Chrome or Safari, or type instead.";
const NOTHING_HEARD = "Nothing was heard. Press the microphone and try again.";
const TOO_SLOW = "That took too long to write down. Try again, or type instead.";
const BLOCKED =
  "The microphone is blocked. Allow it for this site in your browser settings, then try again.";
const NO_MICROPHONE = "No microphone found. Connect one, or type instead.";
const KEPT = "The microphone closed by itself. Your words are here: finish them, or send them.";
const ERRORS: Record<string, string> = {
  "not-allowed": BLOCKED,
  "audio-capture": NO_MICROPHONE,
  network: UNSUPPORTED,
  "service-not-allowed": UNSUPPORTED,
  "language-not-supported": UNSUPPORTED,
};

export type Voice = "off" | "opening" | "listening" | "writing";
type Handlers = {
  /** What has been heard so far. */
  onText: (text: string) => void;
  /** They finished, and this is what they said. */
  onEnd: (text: string) => void;
  /** It stopped before they said they were done. `text` is what was heard, if anything. */
  onStopped: (message: string, text: string) => void;
};

/** What the server's speech model hears in a recording. */
async function transcribed(recording: Blob, wait: number) {
  const res = await fetch("/api/voice", {
    method: "POST",
    headers: { "content-type": recording.type },
    body: recording,
    signal: AbortSignal.timeout(wait),
  });
  const reply = await res.json();
  if (!res.ok) throw new Error(reply.error?.message);
  return String(reply.text ?? "").trim();
}

/** `model`: the server can turn a recording into words. */
export function useVoice(model: boolean, handlers: Handlers) {
  const [voice, setVoice] = useState<Voice>("off");
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const session = useRef<{ finish: () => void; drop: () => void } | null>(null);

  const start = useCallback(async () => {
    const w = window as unknown as SpeechWindow;
    const Recognizer = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    // Browsers with available() can recognise speech from a microphone the page has already opened.
    // Others, phones above all, can't record and recognise at the same time, so there the model does it alone.
    const shares = !!Recognizer && "available" in Recognizer;
    const records = model && typeof MediaRecorder !== "undefined";
    const live = Recognizer && (shares || !records) ? Recognizer : null;
    session.current?.drop();
    if (!live && !records) return latest.current.onStopped(UNSUPPORTED, "");

    let stream: MediaStream | null = null,
      recorder: MediaRecorder | null = null,
      rec: Recognition | null = null;
    let text = "",
      finishing = false,
      written = () => {}; // the browser has written down the last words
    const chunks: Blob[] = [];
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const drop = () => {
      clearTimeout(quiet);
      clearTimeout(longest);
      if (recorder?.state === "recording") recorder.stop();
      rec?.abort();
      stream?.getTracks().forEach((t) => t.stop());
      if (session.current !== me) return;
      session.current = null;
      setVoice("off");
    };
    const stopped = (message: string) => {
      if (session.current !== me) return;
      drop();
      latest.current.onStopped(message, text);
    };
    const finish = async (asked = true) => {
      if (finishing || session.current !== me) return;
      finishing = true;
      clearTimeout(quiet);
      clearTimeout(longest);
      setVoice("writing");
      await new Promise((r) => setTimeout(r, asked ? LAST_WORD_MS : 0));
      const wrote = new Promise<void>((r) => {
        written = r;
        setTimeout(r, rec ? WRITING_MS : 0);
        rec?.stop();
      });
      let failed = "";
      if (recorder) {
        if (recorder.state === "recording") {
          const recorded = new Promise((r) => recorder?.addEventListener("stop", r));
          recorder.stop();
          await recorded;
        }
        stream?.getTracks().forEach((t) => t.stop()); // the microphone is off while the model works
        const heard = await transcribed(
          new Blob(chunks, { type: recorder.mimeType }),
          text ? MODEL_MS : ALONE_MS,
        ).catch((e: Error) => {
          failed = e.name === "TimeoutError" ? TOO_SLOW : e.message;
          return "";
        });
        // Without the model, the browser's own words will do.
        if (heard) text = heard;
        else await wrote;
      } else await wrote;
      if (session.current !== me) return;
      if (!text) return stopped(failed || NOTHING_HEARD);
      if (!asked) return stopped(KEPT);
      drop();
      latest.current.onEnd(text);
    };
    const longest = setTimeout(() => finish(false), LONGEST_MS);
    const me = { finish, drop };
    const heardSome = () => {
      clearTimeout(quiet);
      if (!finishing) quiet = setTimeout(() => finish(false), QUIET_MS);
    };
    const open = () => {
      if (session.current === me && !finishing) setVoice("listening");
    };
    session.current = me;
    setVoice("opening");

    if (shares || records) {
      try {
        const opened = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (session.current !== me) return opened.getTracks().forEach((t) => t.stop());
        stream = opened;
      } catch (e) {
        return stopped((e as Error).name === "NotFoundError" ? NO_MICROPHONE : BLOCKED);
      }
    }
    if (records && stream) {
      const type = "audio/webm;codecs=opus";
      recorder = new MediaRecorder(
        stream,
        MediaRecorder.isTypeSupported(type) ? { mimeType: type } : undefined,
      );
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstart = open;
      recorder.onstop = () => void finish(false); // the microphone was unplugged: keep what it recorded
      recorder.start();
    }
    if (!live) return;

    const track = stream?.getAudioTracks()[0];
    const phone = navigator.maxTouchPoints > 1 && /iPhone|iPad|Mac/.test(navigator.userAgent);
    let silentEnds = 0;
    const hear = () => {
      const before = text; // Chrome ends by itself after a long silence, so a session can be several runs
      let got = false;
      rec = new live();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = navigator.language || "en-US";
      rec.onaudiostart = open;
      rec.onresult = (e) => {
        if (session.current !== me) return;
        const now = Array.from(e.results, (r) => r[0].transcript).join(" ");
        const next = `${before} ${now}`.replace(/\s+/g, " ").trim();
        if (next === text) return;
        got = true;
        text = next;
        // With the model listening too, these rougher words are only a backup, so they stay out of sight.
        if (!recorder) latest.current.onText(text);
        heardSome();
      };
      rec.onerror = (e) => {
        if (session.current !== me || e.error === "aborted" || e.error === "no-speech") return;
        rec = null; // the recording goes on without it
        if (!recorder)
          stopped(
            ERRORS[e.error] ?? `Voice stopped working (${e.error}). Try again, or type instead.`,
          );
      };
      rec.onend = () => {
        written();
        if (session.current !== me || finishing || !rec) return;
        silentEnds = got ? 0 : silentEnds + 1;
        // Safari on a phone hears nothing the second time, so there it can't carry on.
        if (phone || silentEnds > 8) return void finish(false);
        hear();
      };
      try {
        rec.start(track);
      } catch {
        rec = null;
        if (!recorder) stopped(UNSUPPORTED);
      }
    };
    heardSome();
    hear();
  }, [model]);
  /** They are done: send what was said. */
  const stop = useCallback(() => session.current?.finish(), []);
  /** Drop what was said. */
  const cancel = useCallback(() => session.current?.drop(), []);
  useEffect(() => () => session.current?.drop(), []);
  return { voice, start, stop, cancel };
}
