import { bounds, type CanvasSize } from "@/lib/studio/geometry";

/** A copy of the drawing without what makes its steps clickable in the studio. */
export function plainCopy(art: SVGGElement) {
  const copy = art.cloneNode(true) as SVGGElement;
  for (const el of copy.querySelectorAll('[data-layer][display="none"]')) el.remove(); // hidden steps
  for (const el of copy.querySelectorAll("[data-layer]"))
    for (const name of ["tabindex", "role", "aria-label", "class"]) el.removeAttribute(name);
  return copy;
}

/** Saves the drawing, cropped to the canvas, as an SVG file. */
export function downloadSvg(art: SVGGElement, canvas: CanvasSize) {
  const { x, y, w, h } = bounds(canvas);
  const markup = new XMLSerializer().serializeToString(plainCopy(art));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${markup}</svg>`;
  const href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  Object.assign(document.createElement("a"), { href, download: "drawing.svg" }).click();
  URL.revokeObjectURL(href);
}
