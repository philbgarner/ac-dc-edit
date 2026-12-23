/**
 * Detect magic: which objects a detect magic (the host's detectMagic() or a Detect magic item)
 * reaches and what it does to them. Pure (no DOM, no atomic-core, no simulator or session import):
 * the simulator applies the targets, the session works out the reach (line of sight).
 */
import type { PlacedObject } from "../model/types";
import { isSpottable, type DetectState } from "./detect";
import { illusionLook, type IllusionState } from "./illusion";
import { getTrapType } from "./registry";
import { footprintCells } from "./target";

/** How far a detect magic reaches (Chebyshev cells, in line of sight) unless the host overrides it. */
export const DETECT_MAGIC_RADIUS = 4;
/** The largest radius a host may ask for (the view's FOV radius). */
export const MAX_DETECT_MAGIC_RADIUS = 12;

/** The log line when a detect magic finds nothing. */
export const NO_MAGIC_TEXT = "You sense no magic nearby.";

/** What one detect magic found: an illusory wall it opened, a hidden trap it spotted or an Illusory monster it saw through. */
export interface MagicFound {
  id: string;
  kind: "wall" | "trap" | "illusion";
  trapType: string;
  /** Its name, or its type's label. */
  name: string;
  x: number;
  z: number;
}

/**
 * Is this trap magical (its Magical setting)? A stored boolean wins; otherwise the type's default
 * (on for the glyph, teleporter, flash of light and Illusory monster). Never an illusory wall: its
 * Revealed by says whether detect magic opens it.
 */
export function isMagical(o: Pick<PlacedObject, "kind" | "trapType" | "props">): boolean {
  if (o.kind !== "trap" || o.trapType === "illusoryWall") return false;
  if (typeof o.props.magical === "boolean") return o.props.magical;
  return getTrapType(o.trapType)?.params.find((p) => p.key === "magical")?.default === true;
}

/** The slice of a trap's runtime state detect magic reads (see ObjState). */
export interface MagicState extends DetectState, IllusionState {
  disarmed: boolean;
}

/** What a detect magic acts on, each list in placement order. */
export interface MagicTargets {
  /** Illusory walls revealed by detect magic, still standing: they open fully. */
  walls: PlacedObject[];
  /** Hidden, unseen magical traps: spotted (no roll). */
  traps: PlacedObject[];
  /** Magical Illusory monsters not yet disarmed or spent: spotted and disarmed for good. */
  illusions: PlacedObject[];
}

/**
 * The objects a detect magic acts on. `stateOf` gives each trap's runtime state (objects without
 * one are skipped); `inReach(x, z)` says whether a cell is reached.
 * - walls: enabled illusory walls Revealed by detect magic whose look isn't open, on a cell in reach;
 * - traps: magical traps that can be spotted (isSpottable: hidden, unseen, not spent or broken;
 *   disabled ones count) with any footprint cell in reach. Never an Illusory monster;
 * - illusions: magical Illusory monsters on a cell in reach, not disarmed or spent, hidden or not.
 */
export function magicTargets(
  objects: readonly PlacedObject[],
  stateOf: (id: string) => MagicState | undefined,
  inReach: (x: number, z: number) => boolean,
): MagicTargets {
  const out: MagicTargets = { walls: [], traps: [], illusions: [] };
  for (const o of objects) {
    if (o.kind !== "trap") continue;
    const st = stateOf(o.id);
    if (!st) continue;
    if (o.trapType === "illusoryWall") {
      if (o.props.dispelledBy === "detect magic" && st.enabled && illusionLook(o, st) !== "open" && inReach(o.x, o.z)) out.walls.push(o);
      continue;
    }
    if (!isMagical(o)) continue;
    if (o.trapType === "illusionMonster") {
      if (!st.disarmed && !st.spent && inReach(o.x, o.z)) out.illusions.push(o);
      continue;
    }
    if (isSpottable(o, st) && footprintCells(o).some((c) => inReach(c.x, c.z))) out.traps.push(o);
  }
  return out;
}

/** The log line when detect magic sees through an Illusory monster, e.g. "You see through the illusory ogre." */
export function seeThroughText(o: Pick<PlacedObject, "props">): string {
  const m = typeof o.props.monster === "string" ? o.props.monster.trim() : "";
  return m ? `You see through the illusory ${m}.` : "You see through the illusory monster.";
}
