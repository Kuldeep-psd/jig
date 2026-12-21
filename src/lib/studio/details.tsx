"use client";

import { useEffect, useRef, type HTMLAttributes } from "react";

/** The values of what is open, under its name in the panel. On a phone they stand below the canvas. */
export function Details({ className = "", hidden, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  // Opened from the keyboard, it takes the focus.
  useEffect(() => {
    if (!hidden && document.activeElement?.matches(".ts-bar button:focus-visible"))
      ref.current
        ?.querySelector<HTMLElement>("input, button, summary")
        ?.focus({ preventScroll: true });
  }, [hidden]);
  return (
    <div
      ref={ref}
      className={`ui-surface ui-stack ui-fade-y ts-card ${className}`}
      hidden={hidden}
      {...rest}
    />
  );
}
