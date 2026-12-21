import type { ComponentProps } from "react";

/** The values of what is open, under its name in the panel. On a phone they stand below the canvas. */
export function Details({ className = "", ...rest }: ComponentProps<"div">) {
  return <div className={`ui-surface ui-stack ui-fade-y ts-card ${className}`} {...rest} />;
}
