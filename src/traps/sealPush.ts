/** Pure chooser for where a creature goes when a sealing falling block lands on its cell. */

export interface PushCell {
  x: number;
  z: number;
}

/** N, E, S, W: a fixed order keeps the choice deterministic (same as the simulator's STEPS). */
const ORDER: readonly PushCell[] = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];

/**
 * The cell to push a creature on `from` into: `prev` if it is orthogonally adjacent and open,
 * otherwise the first open neighbour in the order N, E, S, W, otherwise null (nowhere to go).
 */
export function pickPushCell(args: { from: PushCell; prev?: PushCell | null; open: (c: PushCell) => boolean }): PushCell | null {
  const { from, prev, open } = args;
  if (prev && Math.abs(prev.x - from.x) + Math.abs(prev.z - from.z) === 1 && open(prev)) return { x: prev.x, z: prev.z };
  for (const s of ORDER) {
    const c = { x: from.x + s.x, z: from.z + s.z };
    if (open(c)) return c;
  }
  return null;
}
