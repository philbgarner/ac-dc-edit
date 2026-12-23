/** What the Place panel offers: every placeable object in groups, plus finding one by words and the Recent list. */
import type { PlaceSpec } from "./store";
import { isGate } from "../traps/gates";
import { TRAP_TYPES, type TrapTypeDef } from "../traps/registry";
import { PAL } from "../palette";

export interface PlaceEntry { key: string; spec: PlaceSpec; label: string; icon: string; colour: string; description?: string }
export interface PlaceGroup { id: "basics" | "triggers" | "gates" | "traps" | "other"; title: string; entries: PlaceEntry[] }

/** An entry's stable id: the kind, or `trap:` and the trap type. */
export function placeKey(s: PlaceSpec): string {
  return s.kind === "trap" ? `trap:${s.trapType}` : s.kind;
}

const basic = (spec: PlaceSpec, label: string, icon: string, colour: string): PlaceEntry => ({ key: placeKey(spec), spec, label, icon, colour });

const BASIC: readonly PlaceEntry[] = [
  basic({ kind: "playerStart" }, "Player start", "@", PAL.playerStart),
  basic({ kind: "stairs" }, "Stairs", "▼", PAL.stairs),
  basic({ kind: "decoration" }, "Furniture", "◘", PAL.decoration),
  basic({ kind: "monster" }, "Monster", "M", PAL.monster),
  basic({ kind: "npc" }, "NPC", "☺", PAL.npc),
  basic({ kind: "loot" }, "Loot", "$", PAL.loot),
  basic({ kind: "item" }, "Item", "*", PAL.item),
  basic({ kind: "trap", trapType: "door" }, "Door", "▯", PAL.decoration),
];

/** The effects that hurt or move the party: the Traps group. A new effect not named here lands in the last group. */
export const HURTS: ReadonlySet<string> = new Set([
  "darts", "spikes", "gas", "fallingBlock", "pit", "slide", "axeBlade", "serratedDisc", "flameWall", "statueProjectile", "spray", "needle",
]);

function groupOf(t: TrapTypeDef): Exclude<PlaceGroup["id"], "basics"> {
  if (isGate({ kind: "trap", trapType: t.id })) return "gates";
  if (t.category !== "effect") return "triggers";
  return HURTS.has(t.id) ? "traps" : "other";
}

export function placeGroups(): PlaceGroup[] {
  const triggers: PlaceEntry[] = [], gates: PlaceEntry[] = [], traps: PlaceEntry[] = [], other: PlaceEntry[] = [];
  const lists = { triggers, gates, traps, other };
  const colours = { triggers: PAL.trigger, gates: PAL.gate, traps: PAL.trap, other: PAL.trap };
  for (const t of TRAP_TYPES) {
    if (t.deprecated || t.id === "door") continue; // Door is one of the basics
    const id = groupOf(t);
    const spec: PlaceSpec = { kind: "trap", trapType: t.id };
    lists[id].push({ key: placeKey(spec), spec, label: t.label, icon: t.icon, colour: colours[id], description: t.description });
  }
  return [
    { id: "basics", title: "Basics", entries: [...BASIC] },
    { id: "triggers", title: "Triggers", entries: triggers },
    { id: "gates", title: "Logic gates", entries: gates },
    { id: "traps", title: "Traps", entries: traps },
    { id: "other", title: "Magic, sound and other", entries: other },
  ];
}

/** The entries with every word of `query` in their label or description; label matches first. A blank query finds nothing. */
export function findPlace(groups: readonly PlaceGroup[], query: string): PlaceEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const byLabel: PlaceEntry[] = [], byText: PlaceEntry[] = [];
  for (const e of groups.flatMap((g) => g.entries)) {
    const label = e.label.toLowerCase();
    const text = `${label}\n${(e.description ?? "").toLowerCase()}`;
    if (words.every((w) => label.includes(w))) byLabel.push(e);
    else if (words.every((w) => text.includes(w))) byText.push(e);
  }
  return [...byLabel, ...byText];
}

/** The entries for `keys`, in that order; keys that no longer exist are skipped. */
export function recentPlace(groups: readonly PlaceGroup[], keys: readonly string[]): PlaceEntry[] {
  const byKey = new Map(groups.flatMap((g) => g.entries).map((e) => [e.key, e]));
  return keys.flatMap((k) => byKey.get(k) ?? []);
}
