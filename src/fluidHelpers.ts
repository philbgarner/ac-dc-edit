import { placeFluidCircle, DEFAULT_STEP_HEIGHT, isBlockedCell } from "atomic-core";
import type { FluidField, DungeonOutputs } from "atomic-core";

export interface FluidCellState {
  type: number;
  mass: number;
  isSolid: boolean;
}

/**
 * Re-derives one cell's floor elevation/solidity from the dungeon's *current*
 * textures, mirroring fluidFieldFromDungeon's own per-cell formula exactly.
 * Needed because a FluidField snapshots floorElevation/isSolid once at
 * creation time — floor-height or collider edits made afterward in the
 * editor (a very common thing to do before or after placing fluid) don't
 * otherwise propagate into it, which would place fluid at a stale height.
 */
function sampleFloorCell(outputs: DungeonOutputs, cx: number, cz: number): { elevation: number; blocked: boolean } {
  const { width } = outputs;
  const i = cz * width + cx;
  const solidData = outputs.textures.solid.image.data as Uint8Array;
  const flagsData = outputs.textures.colliderFlags.image.data as Uint8Array;
  const offsetData = outputs.textures.floorHeightOffset?.image.data as Uint8Array | undefined;

  let blocked = solidData[i] !== 0 || isBlockedCell(flagsData[i]!);
  let elevation = 0;
  if (offsetData) {
    const raw = offsetData[i]!;
    if (raw === 0) blocked = true; // pit sentinel: no floor tile to hold fluid
    else elevation = (raw - 128) * DEFAULT_STEP_HEIGHT;
  }
  return { elevation, blocked };
}

export function getFluidCell(field: FluidField, outputs: DungeonOutputs, cx: number, cz: number): FluidCellState {
  const i = cz * field.width + cx;
  const { blocked } = sampleFloorCell(outputs, cx, cz);
  return {
    type: field.cellType[i] ?? 0,
    mass: field.mass[i] ?? 0,
    isSolid: blocked,
  };
}

/**
 * Writes a single cell's fluid type/mass, first re-sampling its floor
 * elevation/solidity from the current dungeon textures so the fluid surface
 * positions correctly even if the floor height was edited after the
 * FluidField was built. Passing cell-center coordinates with radius 0 is
 * required for placeFluidCircle's `dx = x+0.5-cx` membership test to match
 * exactly one cell instead of zero.
 */
export function writeFluidCell(
  field: FluidField,
  outputs: DungeonOutputs,
  cx: number,
  cz: number,
  type: number,
  mass: number,
): void {
  const i = cz * field.width + cx;
  const { elevation, blocked } = sampleFloorCell(outputs, cx, cz);
  field.floorElevation[i] = elevation;
  field.isSolid[i] = blocked ? 1 : 0;
  if (blocked) return;
  placeFluidCircle(field, cx + 0.5, cz + 0.5, 0, type, mass);
}

/** Plain JSON-safe snapshot of a FluidField's authored placement, for embedding in a .acmap export. */
export interface SerializedFluidField {
  width: number;
  height: number;
  cellType: number[];
  mass: number[];
}

export function serializeFluidField(field: FluidField): SerializedFluidField {
  return {
    width: field.width,
    height: field.height,
    cellType: Array.from(field.cellType),
    mass: Array.from(field.mass).map((m) => Math.round(m * 1000) / 1000),
  };
}

/** Overlays a previously-serialized field's placement onto a freshly-built FluidField, if dimensions match. */
export function applySerializedFluidField(field: FluidField, data: SerializedFluidField): void {
  if (data.width !== field.width || data.height !== field.height) return;
  field.cellType.set(data.cellType);
  field.mass.set(data.mass);
  field.version++;
}
