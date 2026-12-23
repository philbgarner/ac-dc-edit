/**
 * What lies under the pointer when a wire is dropped on the dialogue chart. React Flow reports a drop on a block's body,
 * away from its pins, exactly like one on empty canvas, so this asks the DOM. The only place that does.
 */

/** A chart block (its item id), empty chart, or neither (side panel, minimap, zoom buttons). */
export type Under = { at: "block"; id: string } | { at: "empty" } | { at: "outside" };

/** Where a mouse or touch event ended, in client pixels; null when a touch event has no changed touch. */
export function clientPoint(e: MouseEvent | TouchEvent): { x: number; y: number } | null {
  if ("changedTouches" in e) {
    const touch = e.changedTouches[0] as Touch | undefined;
    return touch ? { x: touch.clientX, y: touch.clientY } : null;
  }
  return { x: e.clientX, y: e.clientY };
}

export function blockUnder(doc: Pick<Document, "elementFromPoint">, canvas: Pick<Element, "contains">, x: number, y: number): Under {
  const el = doc.elementFromPoint(x, y);
  if (!el || !canvas.contains(el) || el.closest(".react-flow__panel")) {
    return { at: "outside" };
  }
  const blockId = el.closest(".react-flow__node")?.getAttribute("data-id");
  if (blockId) {
    return { at: "block", id: blockId };
  }
  return { at: "empty" };
}
