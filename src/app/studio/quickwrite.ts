import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

// Claude's quick write (Claude desktop app, Settings > Desktop app > Quick write) dictates into any text box:
// hold Right Command (Mac) or Right Ctrl (Windows, Linux), speak, let go, and Claude types the tidied words at the cursor.
// It has no API, so the studio meets it at the box: the hold shows that it is listening, letting go puts the cursor there,
// and text that arrives the way quick write types it is sent as a request, with no need to press Enter.

export type QuickWrite = "idle" | "listening" | "writing";
const HOLD_MS = 250; // a held key, not a tap or the start of a shortcut
const WAIT_MS = 8_000; // how long Claude may take to tidy up what was said before any of it arrives
const SETTLE_MS = 350; // the words have stopped arriving
const BURST = 12; // characters faster than anyone types, or in one go

export const quickWriteKey = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? { code: "MetaRight", label: "Right ⌘" }
    : { code: "ControlRight", label: "Right Ctrl" };
const never = () => () => {};
/** The key's name for this computer, or "" while the page is drawn on the server, which can't know it. */
export const useQuickWriteLabel = () =>
  useSyncExternalStore(
    never,
    () => quickWriteKey().label,
    () => "",
  );

/** Calls onText with the box's text once dictated words have landed in it. */
export function useQuickWrite(
  box: RefObject<HTMLInputElement | null>,
  onText: (text: string) => void,
  enabled: boolean,
) {
  const [state, setState] = useState<QuickWrite>("idle");
  const latest = useRef({ onText, enabled });
  useEffect(() => {
    latest.current = { onText, enabled };
  });
  useEffect(() => {
    const { code } = quickWriteKey();
    let held: { timer: ReturnType<typeof setTimeout>; on: boolean } | null = null;
    let waiting: ReturnType<typeof setTimeout> | undefined,
      settle: ReturnType<typeof setTimeout> | undefined;
    let expecting = false,
      run = { from: 0, at: 0, chars: 0, events: 0 };
    const idle = () => {
      expecting = false;
      clearTimeout(waiting);
      setState("idle");
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === code && !e.repeat && !held && latest.current.enabled) {
        // Focus stays put while the key is down, so a slow shortcut (Right ⌘ held, then Z) still reaches the page.
        held = {
          on: false,
          timer: setTimeout(() => {
            if (held) {
              held.on = true;
              setState("listening");
            }
          }, HOLD_MS),
        };
      } else if (held && e.code !== code) {
        // Another key means a shortcut, not talking.
        clearTimeout(held.timer);
        if (held.on) idle();
        held = null;
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== code || !held) return;
      clearTimeout(held.timer);
      if (held.on && latest.current.enabled) {
        const el = box.current;
        if (el && document.activeElement !== el) {
          el.focus({ preventScroll: true });
          el.setSelectionRange(el.value.length, el.value.length);
        }
        expecting = true;
        setState("writing");
        clearTimeout(waiting);
        waiting = setTimeout(idle, WAIT_MS);
      } else if (held.on) idle();
      held = null;
    };
    const input = (e: Event) => {
      const el = box.current,
        ev = e as InputEvent;
      // An IME is still putting the word together while it composes.
      if (!el || e.target !== el || ev.isComposing || ev.inputType === "insertCompositionText")
        return;
      // Deleting means the person is editing.
      if (!ev.inputType?.startsWith("insert")) {
        if (expecting) {
          clearTimeout(settle);
          idle();
        }
        return;
      }
      const now = performance.now(),
        added = ev.data?.length ?? 0;
      run =
        now - run.at < 80
          ? { ...run, at: now, chars: run.chars + added, events: run.events + 1 }
          : { from: now, at: now, chars: added, events: 1 };
      // Typed by a program: keystrokes faster than any hand, kept up for a while, or many words in one go.
      const typedFor =
        ev.inputType === "insertText" &&
        run.chars >= BURST &&
        ((added >= BURST && /\S\s+\S/.test(ev.data ?? "")) ||
          (run.events >= 4 && (now - run.from) / run.chars < 25));
      if (!expecting && !typedFor) return;
      expecting = true;
      clearTimeout(waiting);
      // Wait until React has handled this keystroke, or it can lose it.
      setTimeout(() => setState((was) => (expecting ? "writing" : was)));
      clearTimeout(settle);
      settle = setTimeout(() => {
        const text = box.current?.value.trim();
        idle();
        if (text && latest.current.enabled) latest.current.onText(text);
      }, SETTLE_MS);
    };
    // They took over: Escape, an editing key, or typing at a hand's pace.
    const typing = (e: KeyboardEvent) => {
      if (!expecting || held) return;
      const mine = e.target === box.current;
      if (
        e.key === "Escape" ||
        (mine &&
          (e.key === "Backspace" ||
            e.key === "Delete" ||
            (e.key.length === 1 && performance.now() - run.at > 150)))
      ) {
        clearTimeout(settle);
        idle();
      }
    };
    const composing = (e: Event) => {
      if (expecting && e.target === box.current) {
        clearTimeout(settle);
        idle();
      }
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("keydown", typing, true);
    document.addEventListener("input", input, true);
    document.addEventListener("compositionstart", composing, true);
    const blur = () => {
      if (held) {
        clearTimeout(held.timer);
        if (held.on) idle();
        held = null;
      }
    };
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("keydown", typing, true);
      document.removeEventListener("input", input, true);
      document.removeEventListener("compositionstart", composing, true);
      window.removeEventListener("blur", blur);
      clearTimeout(waiting);
      clearTimeout(settle);
      if (held) clearTimeout(held.timer);
    };
  }, [box]);
  return state;
}
