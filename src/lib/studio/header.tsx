import type { ReactNode } from "react";

/** What every kind of reply opens with: where you are, what is true of it, and what you can do. */
export function Header({
  name,
  where,
  about,
  children,
}: {
  name: string;
  where: ReactNode;
  about?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="ui-surface ts-card ts-bar" role="group" aria-label={name} tabIndex={-1}>
      <div className="ts-where">{where}</div>
      <div className="ts-about">{about}</div>
      <div className="ts-actions">{children}</div>
    </div>
  );
}
