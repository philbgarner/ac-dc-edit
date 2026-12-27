/**
 * The sea as the editor's map draws it (straight down and tilted): the one the level shows on the
 * game's first turn, at its full height. Pure (no WebGL); liveLevel's syncSea draws it.
 */
import type { FluidField } from "atomic-core";
import type { FluidTypeDef } from "../model/fluids";
import type { CellRef, Level, PlacedObject } from "../model/types";
import { createFluidWorld, fluidElevation, fluidSolidMask } from "../runtime/fluid";
import { placedSea } from "../runtime/sea";
import type { SeaSheet } from "./fluidLook";

/** Whether a Sea object is on when the game starts (its "Starts on" and "Starts enabled", read as the simulator does). */
const startsOn = (o: PlacedObject) => o.props.startsOpen === true && o.props.startsEnabled !== false;

/**
 * The level's sea on turn 0 as a fluid field and its sheet, or null when no sea is on or it covers no
 * cell. `blockers`: cells that keep water out besides the solid ones (shut doors, blocking illusory
 * walls). Pits aren't sunk, as the editor draws them level.
 */
export function editorSea(level: Pick<Level, "width" | "height" | "cells" | "objects">, types: readonly FluidTypeDef[], blockers: readonly CellRef[]): { field: FluidField; sea: SeaSheet } | null {
  const on = new Set(level.objects.filter(startsOn).map((o) => o.id));
  const target = placedSea(level.objects, (id) => on.has(id), (type) => types.some((t) => t.id === type && t.flows), 0);
  if (!target) return null;
  const world = createFluidWorld({
    level, types: types.map(({ id, flows }) => ({ id, flows })),
    solid: fluidSolidMask(level, blockers), elevation: fluidElevation(level, []),
  });
  world.setSea(target, true);
  if (!world.sea || !world.seaMask.includes(1)) return null;
  return { field: world.field, sea: { surface: world.sea.surface, mask: world.seaMask } };
}

/** Whether two fields draw the same (terrain, types and depths), so an edit elsewhere needn't rebuild the surface. */
export function sameFluid(a: FluidField, b: FluidField): boolean {
  const same = (p: ArrayLike<number>, q: ArrayLike<number>) => {
    if (p.length !== q.length) return false;
    for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false;
    return true;
  };
  return a.width === b.width && same(a.isSolid, b.isSolid) && same(a.floorElevation, b.floorElevation) && same(a.cellType, b.cellType) && same(a.mass, b.mass);
}
