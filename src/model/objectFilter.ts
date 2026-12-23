/**
 * Object filter chips: whole kinds of placed object the editor can hide (map icons, 3D sprites,
 * links, target overlays) so they can't be clicked, rect-selected, linked or picked. Editor-only
 * state, kept in localStorage; never saved in the project.
 */
import type { PlacedObject } from "./types";
import { getTrapType, isTriggerType } from "../traps/registry";
import { isGate } from "../traps/gates";
import type { PAL } from "../palette";

export type ChipId = "start" | "stairs" | "furniture" | "monsters" | "npcs" | "loot" | "items" | "triggers" | "gates" | "effects";

export interface ChipDef {
  id: ChipId;
  label: string;
  /** The PAL entry the map draws this kind's icons in (the chip's swatch). */
  colour: keyof typeof PAL;
}

export const CHIPS: readonly ChipDef[] = [
  { id: "start", label: "Start", colour: "playerStart" },
  { id: "stairs", label: "Stairs", colour: "stairs" },
  { id: "furniture", label: "Furniture", colour: "decoration" },
  { id: "monsters", label: "Monsters", colour: "monster" },
  { id: "npcs", label: "NPCs", colour: "npc" },
  { id: "loot", label: "Loot", colour: "loot" },
  { id: "items", label: "Items", colour: "item" },
  { id: "triggers", label: "Triggers", colour: "trigger" },
  { id: "gates", label: "Gates", colour: "gate" },
  { id: "effects", label: "Effects", colour: "trap" },
];

const CHIP_IDS: ReadonlySet<string> = new Set(CHIPS.map((c) => c.id));

/** localStorage key for the hidden chips. */
export const CHIPS_KEY = "sb-editor-chips";

/** Which chip an object falls under. Traps split like the map's icon colour: logic gates, triggers (and "both") vs effects. */
export function chipOf(o: Pick<PlacedObject, "kind" | "trapType">): ChipId {
  switch (o.kind) {
    case "playerStart": return "start";
    case "stairs": return "stairs";
    case "decoration": return "furniture";
    case "monster": return "monsters";
    case "npc": return "npcs";
    case "loot": return "loot";
    case "item": return "items";
    default: return isGate(o) ? "gates" : isTriggerType(getTrapType(o.trapType)) ? "triggers" : "effects";
  }
}

export function isShown(o: Pick<PlacedObject, "kind" | "trapType">, hidden: ReadonlySet<ChipId>): boolean {
  return hidden.size === 0 || !hidden.has(chipOf(o));
}

export function serializeHidden(hidden: ReadonlySet<ChipId>): string {
  return JSON.stringify(CHIPS.map((c) => c.id).filter((id) => hidden.has(id)));
}

/** Parse a stored value: unknown ids are dropped; a missing or bad value means every chip is on. */
export function parseHidden(raw: string | null | undefined): Set<ChipId> {
  const out = new Set<ChipId>();
  if (!raw) return out;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return out; }
  if (!Array.isArray(v)) return out;
  for (const id of v) if (typeof id === "string" && CHIP_IDS.has(id)) out.add(id as ChipId);
  return out;
}

/** Read the stored chips; never throws (private mode, blocked storage). */
export function readHiddenChips(): Set<ChipId> {
  try {
    return parseHidden(typeof localStorage === "undefined" ? null : localStorage.getItem(CHIPS_KEY));
  } catch {
    return new Set();
  }
}

export function writeHiddenChips(hidden: ReadonlySet<ChipId>): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(CHIPS_KEY, serializeHidden(hidden));
  } catch { /* session-only chips */ }
}
