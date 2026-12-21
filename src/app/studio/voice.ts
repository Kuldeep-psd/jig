import { useCallback, useEffect, useRef, useState } from "react";

// The browser's own live speech recognition (Chrome, Edge, Safari): words arrive while the person is still talking.
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type SpeechWindow = {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const PAUSE_MS = 450; // a breath: start working on what was said so far
const QUIET_MS = 1600; // done talking: close the microphone
const LAST_WORDS_MS = 1000; // after they press to finish, the longest wait for words still being transcribed

const UNSUPPORTED =
  "This browser can't turn speech into text. Open the studio in Chrome or Safari, or type instead.";
const NOTHING_HEARD = "Nothing was heard. Press the microphone and try again.";
const ERRORS: Record<string, string> = {
  "not-allowed":
    "The microphone is blocked. Allow it for this site in your browser settings, then try again.",
  "audio-capture": "No microphone found. Connect one, or type instead.",
  "no-speech": NOTHING_HEARD,
  network: UNSUPPORTED,
  "service-not-allowed": UNSUPPORTED,
  "language-not-supported": UNSUPPORTED,
};

/** Same words, ignoring the capitals and punctuation recognition adds when it finalises a phrase. */
export const sameWords = (a: string, b: string) => {
  const words = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
  return words(a) === words(b);
};

type Handlers = {
  /** Live transcript so far. */
  onText: (text: string) => void;
  /** They paused: good moment to start, though they may go on. */
  onPause: (text: string) => void;
  /** They finished. Never called with nothing: that is an error. */
  onEnd: (text: string) => void;
  onError: (message: string) => void;
};

export function useVoice(handlers: Handlers) {
  const [listening, setListening] = useState(false);
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const session = useRef<{ end: (send: boolean) => void; finish: () => void } | null>(null);

  const start = useCallback(() => {
    const w = window as unknown as SpeechWindow;
    const Recognizer = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Recognizer) return latest.current.onError(UNSUPPORTED);
    session.current?.end(false);

    const rec = new Recognizer();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || "en-US";
    let text = "",
      finishing = false;
    let pause: ReturnType<typeof setTimeout> | undefined,
      quiet: ReturnType<typeof setTimeout> | undefined;
    const me = {
      end(send: boolean) {
        clearTimeout(pause);
        clearTimeout(quiet);
        if (session.current !== me) return;
        session.current = null;
        setListening(false);
        rec.abort();
        if (!send) return;
        if (text) latest.current.onEnd(text);
        else latest.current.onError(NOTHING_HEARD);
      },
      finish() {
        if (finishing) return me.end(true);
        finishing = true;
        clearTimeout(pause);
        clearTimeout(quiet);
        quiet = setTimeout(() => me.end(true), LAST_WORDS_MS);
        rec.stop(); // delivers what it has, then onend
      },
    };
    rec.onresult = (e) => {
      if (session.current !== me) return;
      const next = Array.from(e.results, (r) => r[0].transcript)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!next) return;
      const changed = !sameWords(next, text);
      text = next;
      latest.current.onText(text);
      if (!changed || finishing) return; // only capitals or punctuation: they are not still talking
      clearTimeout(pause);
      clearTimeout(quiet);
      pause = setTimeout(() => latest.current.onPause(text), PAUSE_MS);
      quiet = setTimeout(() => me.end(true), QUIET_MS);
    };
    rec.onerror = (e) => {
      if (session.current !== me || e.error === "aborted") return;
      me.end(false);
      latest.current.onError(
        ERRORS[e.error] ?? `Voice stopped working (${e.error}). Try again, or type instead.`,
      );
    };
    rec.onend = () => me.end(true);
    session.current = me;
    try {
      rec.start();
      setListening(true);
    } catch {
      me.end(false);
      latest.current.onError(UNSUPPORTED);
    }
  }, []);
  /** Finish now and send what was said. */
  const stop = useCallback(() => session.current?.finish(), []);
  /** Drop what was said. */
  const cancel = useCallback(() => session.current?.end(false), []);
  useEffect(() => () => session.current?.end(false), []);
  return { listening, start, stop, cancel };
}
