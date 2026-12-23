/**
 * Stacked cell helpers: objects that share one cell, ordered like the editor and the game order
 * them. The top of a stack is the LAST object in `level.objects` on that cell. Pure, no framework imports.
 */
import type { PlacedObject } from "./types";

type Visible = (o: PlacedObject) => boolean;

/** Objects whose own cell (`x`/`z`, not a span's `to` or area cells) is (x, z), top first. */
export function stackAt(objects: readonly PlacedObject[], x: number, z: number, visible?: Visible): PlacedObject[] {
  const out: PlacedObject[] = [];
  for (let i = objects.length - 1; i >= 0; i--) {
    const o = objects[i];
    if (o.x === x && o.z === z && (!visible || visible(o))) out.push(o);
  }
  return out;
}

/** Cell index (z * width + x) to object count, for cells holding 2 or more objects. */
export function stackCounts(objects: readonly PlacedObject[], width: number, visible?: Visible): Map<number, number> {
  const all = new Map<number, number>();
  for (const o of objects) {
    if (visible && !visible(o)) continue;
    const i = o.z * width + o.x;
    all.set(i, (all.get(i) ?? 0) + 1);
  }
  for (const [i, n] of all) if (n < 2) all.delete(i);
  return all;
}

/** `objects` with the object `id` moved to the end (the top of its cell). The same array when it is missing or already last. */
export function sendToTopOrder(objects: PlacedObject[], id: string): PlacedObject[] {
  const i = objects.findIndex((o) => o.id === id);
  if (i < 0 || i === objects.length - 1) return objects;
  return [...objects.slice(0, i), ...objects.slice(i + 1), objects[i]];
}
