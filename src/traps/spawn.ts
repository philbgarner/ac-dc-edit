/**
 * Ambush spawns: fresh copies of a dormant template monster (Rest points). Pure; type-only imports.
 */
import type { CellRef, PlacedObject } from "../model/types";

export function spawnId(templateId: string, n: number): string {
  return `${templateId}~spawn${n}`;
}

export function spawnTemplateOf(id: string): string | undefined {
  const match = id.match(/^(.+)~spawn\d+$/);
  return match ? match[1] : undefined;
}

/** An ambush copy. It drops nothing: resting again and again would give the same key without end. */
export function spawnOf(template: PlacedObject, id: string, cell: CellRef): PlacedObject {
  return {
    ...template,
    id,
    x: cell.x,
    z: cell.z,
    props: {
      ...template.props,
      dormant: "no",
      hostile: true,
      behaviour: "chase",
      dropItemIds: [],
    }
  };
}
