import { createContext, useContext, type ReactNode, type WheelEvent } from "react";
import { createPortal } from "react-dom";

/** The strip above the canvas. Without one, as on the inside page, what is true of a reply stands under its name. */
export const TopStrip = createContext<HTMLElement | null>(null);

/** A row too long for its place moves along with a plain mouse wheel too. */
export const wheelAcross = (e: WheelEvent<HTMLElement>) => {
  e.currentTarget.scrollLeft += e.deltaY;
};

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
  const strip = useContext(TopStrip),
    truth = <div className="ts-about">{about}</div>;
  return (
    <div className="ui-surface ts-card ts-bar" role="group" aria-label={name}>
      <div className="ts-where" tabIndex={-1}>
        {where}
      </div>
      {strip ? createPortal(truth, strip) : truth}
      <div className="ts-actions">{children}</div>
    </div>
  );
}
