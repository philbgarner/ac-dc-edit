/**
 * Rolling dropped furniture: a falling block with Roll energy sends its piece rolling from where it
 * landed. The settings, what each cell costs, who stops it, and the editor's path preview. Pure; the
 * simulator (advanceRolls) does the rolling.
 *
 * A roll always ends: its direction never changes, so every move enters a cell further along one row
 * or column, even when steps down give energy back.
 */
import type { CellRef, Level, PlacedObject } from "../model/types";
import { DROWN_LEVEL } from "../model/fluids";
import { tooSteep } from "../model/maxStep";
import { sunkenPitCells } from "../model/pitFall";
import { isValidDice } from "./dice";
import { DEFAULT_ROLL_SPEED, MAX_ROLL_ENERGY, MAX_ROLL_SPEED, ROLL_DIRECTIONS } from "./rollConfig";
import { droppedFurnitureOf } from "./sealPiece";
import { FACING_STEP } from "./target";

export * from "./rollConfig";

/** Why a roll ended. */
export type RollStop = "energy" | "wall" | "door" | "furniture" | "creature" | "pit" | "stairs";

/** A dropped piece still rolling (in SimState.rolls). `dir`: FACING_STEP index. `at`: the first turn it may move. */
export interface Roll {
  id: string;
  blockId: string;
  dir: number;
  energy: number;
  at: number;
}

export interface RollSettings {
  energy: number;
  /** Cells per turn. */
  speed: number;
  /** FACING_STEP index. */
  dir: number;
  /** Dice. */
  damage: string;
}

const whole = (v: unknown, d: number, min: number, max: number) =>
  Math.min(max, Math.max(min, typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : d));

/** A falling block's roll settings, or null when what it drops stays where it lands (no Dropped furniture, or no energy). */
export function rollSettings(block: PlacedObject): RollSettings | null {
  if (!droppedFurnitureOf(block)) return null;
  const p = block.props;
  const energy = whole(p.rollEnergy, 0, 0, MAX_ROLL_ENERGY);
  if (!energy) return null;
  const own = typeof p.rollDamage === "string" ? p.rollDamage.trim() : "";
  return {
    energy,
    speed: whole(p.rollSpeed, DEFAULT_ROLL_SPEED, 1, MAX_ROLL_SPEED),
    dir: Math.max(0, (ROLL_DIRECTIONS as readonly unknown[]).indexOf(p.rollDirection)),
    damage: own && isValidDice(own) ? own : typeof p.damage === "string" && p.damage ? p.damage : "1d10",
  };
}

/**
 * The energy a cell costs: 1, +2 per floor step up, -1 per step down (so it can be 0 or negative),
 * +1 in shallow fluid, +3 in a full cell. `fluidLevel` is the drawn level (0 = dry).
 */
export function rollCost(fromH: number, toH: number, fluidLevel: number): number {
  const rise = toH - fromH;
  return 1 + (rise > 0 ? 2 * rise : rise) + (fluidLevel <= 0 ? 0 : fluidLevel >= DROWN_LEVEL ? 3 : 1);
}

/** The steps to the side of travel: right, then left. */
export function rollSides(dir: number): [CellRef, CellRef] {
  return [FACING_STEP[(dir + 1) % 4]!, FACING_STEP[(dir + 3) % 4]!];
}

/** Can this decoration not share a cell with a boulder? A rug or a wall hanging (walk-over, not pushable) is rolled over. */
export function stopsRoll(f: PlacedObject): boolean {
  return f.props.blocksMove !== false || (f.props.pushable !== false && f.props.type !== "sign");
}

/**
 * The cells a falling block's dropped furniture would roll through, on the level as authored and dry
 * (the editor's preview): ignores fluid, doors, furniture and creatures. Empty when it doesn't roll.
 */
export function rollPath(level: Level, block: PlacedObject): CellRef[] {
  const rs = rollSettings(block);
  if (!rs) return [];
  const { width, height, cells } = level;
  const step = FACING_STEP[rs.dir]!;
  const pits = sunkenPitCells(level, () => false);
  const out: CellRef[] = [];
  let energy = rs.energy;
  let at: CellRef = { x: block.x, z: block.z };
  for (;;) {
    const c = { x: at.x + step.x, z: at.z + step.z };
    if (c.x < 0 || c.z < 0 || c.x >= width || c.z >= height || cells.solid[c.z * width + c.x] || tooSteep(level, at, c) === "up") break;
    if (level.objects.some((o) => o.kind === "stairs" && o.x === c.x && o.z === c.z)) break;
    const cost = rollCost(cells.floorH[at.z * width + at.x]!, cells.floorH[c.z * width + c.x]!, 0);
    if (cost > energy) break;
    energy = Math.min(MAX_ROLL_ENERGY, energy - cost);
    out.push(c);
    if (pits.some((p) => p.x === c.x && p.z === c.z)) break;
    at = c;
  }
  return out;
}
