/**
 * Sound effects: which sound each of the game's events plays, for the whole project (`Project.sfx`) and on single objects
 * (`props.sounds`), with its settings. Pure. The sounds themselves are in ./sound.
 */
import type { PlacedObject } from "./types";
import { isDestructible, isSign } from "../traps/registry";
import { givesLight } from "./lights";
import { isSoundFileName } from "./sound";

/** A sound and how it is played. Settings at their default are left out. */
export interface SfxDef {
  /** A sound's file name. "" = silent, only on an object (it plays nothing instead of the project's sound). */
  sound: string;
  /** 0 to 2; absent = 1. */
  volume?: number;
  /** Semitones, -24 to 24; absent = 0. Works like tape speed: higher is also shorter. */
  pitch?: number;
  /** Each play is up to this many semitones higher or lower, 0 to 12; absent = 0. */
  vary?: number;
  /** Hz: cuts what is above. Absent = off. */
  lowpass?: number;
  /** Hz: cuts what is below. Absent = off. */
  highpass?: number;
  /** Cells at which it has faded to silence, 2 to 64; absent = 8. Not on the party's own sounds. */
  range?: number;
  /** Plays over and over while the event lasts. Only on events with an end (`held`). */
  loop?: true;
}

export const DEFAULT_SFX_RANGE = 8;
export const SFX_LIMITS = { volume: [0, 2], pitch: [-24, 24], vary: [0, 12], lowpass: [100, 20000], highpass: [20, 10000], range: [2, 64] } as const;
/** What each setting is when it is left out. */
export const SFX_DEFAULTS = { volume: 1, pitch: 0, vary: 0, lowpass: 20000, highpass: 20, range: DEFAULT_SFX_RANGE } as const;
type SfxNumber = keyof typeof SFX_LIMITS;

export interface SfxEventDef {
  id: string;
  label: string;
  group: string;
  /** It is the party's own sound: always at full volume, never fading with distance. */
  party: boolean;
  /** It lasts until something ends it, so its sound can loop. */
  held?: true;
}

const EVENTS = [
  { id: "step", label: "Party step", group: "Party", party: true },
  { id: "blocked", label: "Walked into something", group: "Party", party: true },
  { id: "stairs", label: "Stairs", group: "Party", party: true },
  { id: "fall", label: "Fell to the level below", group: "Party", party: true },
  { id: "doorOpen", label: "Door opens", group: "Doors and switches", party: false },
  { id: "doorClose", label: "Door closes", group: "Doors and switches", party: false },
  { id: "doorLock", label: "Door locks", group: "Doors and switches", party: false },
  { id: "doorUnlock", label: "Door unlocks", group: "Doors and switches", party: false },
  { id: "doorLocked", label: "Tried a locked door", group: "Doors and switches", party: false },
  { id: "switch", label: "Lever or button", group: "Doors and switches", party: false },
  { id: "plate", label: "Pressure plate or tripwire", group: "Doors and switches", party: false },
  { id: "trap", label: "Trap goes off", group: "Traps", party: false },
  { id: "trapSpotted", label: "Trap spotted", group: "Traps", party: true },
  { id: "trapDisarmed", label: "Trap disarmed", group: "Traps", party: true },
  { id: "trapDisarmFailed", label: "Failed to disarm a trap", group: "Traps", party: true },
  { id: "attackHit", label: "Party hits", group: "Fighting", party: true },
  { id: "attackMiss", label: "Party misses", group: "Fighting", party: true },
  { id: "monsterHit", label: "Monster hits", group: "Fighting", party: false },
  { id: "monsterMiss", label: "Monster misses", group: "Fighting", party: false },
  { id: "monsterHurt", label: "Monster hurt (not by a blow)", group: "Monsters and NPCs", party: false },
  { id: "monsterDie", label: "Monster dies", group: "Monsters and NPCs", party: false },
  { id: "monsterAlert", label: "Monster sees the party", group: "Monsters and NPCs", party: false },
  { id: "monsterStep", label: "Monster step", group: "Monsters and NPCs", party: false },
  { id: "monsterCast", label: "Monster casts a spell", group: "Monsters and NPCs", party: false },
  { id: "npcStep", label: "NPC step", group: "Monsters and NPCs", party: false },
  { id: "partyHurt", label: "Party hurt (not by a blow)", group: "Fighting", party: true },
  { id: "partyDie", label: "Party dies", group: "Fighting", party: true },
  { id: "fightStart", label: "Fight starts", group: "Fighting", party: true },
  { id: "furnitureHit", label: "Furniture hit", group: "Furniture and lights", party: false },
  { id: "furnitureBreak", label: "Furniture breaks", group: "Furniture and lights", party: false },
  { id: "furnitureRoll", label: "Furniture rolls", group: "Furniture and lights", party: false },
  { id: "lightOn", label: "Light goes on", group: "Furniture and lights", party: false },
  { id: "lightOff", label: "Light goes out", group: "Furniture and lights", party: false },
  { id: "lootOpen", label: "Container opened", group: "Items and magic", party: false },
  { id: "coinPickup", label: "Coins picked up", group: "Items and magic", party: true },
  { id: "itemPickup", label: "Item picked up", group: "Items and magic", party: true },
  { id: "itemDrop", label: "Item dropped", group: "Items and magic", party: true },
  { id: "itemUse", label: "Item used", group: "Items and magic", party: true },
  { id: "itemEquip", label: "Gear put on or taken off", group: "Items and magic", party: true },
  { id: "itemThrow", label: "Potion thrown", group: "Items and magic", party: true },
  { id: "spellCast", label: "Party casts a spell", group: "Items and magic", party: true },
  { id: "signRead", label: "Sign read", group: "Other", party: false },
  { id: "checkpoint", label: "Checkpoint", group: "Other", party: true },
  { id: "resting", label: "Resting", group: "Other", party: true, held: true },
  { id: "underwater", label: "Underwater", group: "Other", party: true, held: true },
] as const satisfies readonly SfxEventDef[];

export type SfxEventId = (typeof EVENTS)[number]["id"];
/** Everything that can have a sound. */
export const SFX_EVENTS: readonly (SfxEventDef & { id: SfxEventId })[] = EVENTS;
/** The groups the Audio tab lists the events by, in order. */
export const SFX_GROUPS = ["Party", "Doors and switches", "Traps", "Fighting", "Monsters and NPCs", "Furniture and lights", "Items and magic", "Other"] as const;

const BY_ID: ReadonlyMap<string, SfxEventDef> = new Map(SFX_EVENTS.map((e) => [e.id, e]));
export const sfxEvent = (id: SfxEventId): SfxEventDef => BY_ID.get(id)!;

export type ProjectSfx = Partial<Record<SfxEventId, SfxDef>>;
/** An object's own sounds. `ambient` loops while the party is near. */
export type ObjectSounds = Partial<Record<SfxEventId | "ambient", SfxDef>>;

/** The traps that make the "trap" sound as they go off. */
export const SOUNDING_TRAPS: ReadonlySet<string> = new Set([
  "darts", "spikes", "gas", "fallingBlock", "pit", "slide", "axeBlade", "serratedDisc", "flameWall",
  "statueProjectile", "flash", "spray", "needle", "glyph", "illusionMonster", "alarm", "teleport",
]);

const DECIMALS: Record<SfxNumber, number> = { volume: 2, pitch: 1, vary: 1, lowpass: 0, highpass: 0, range: 0 };

/**
 * A saved sound cleaned: settings clamped and rounded, those at their default and unknown keys left out; null when it
 * names no sound. `held`: may loop; `placed`: fades with distance; `silent`: "" is kept.
 */
export function normaliseSfxDef(v: unknown, opts: { held: boolean; placed: boolean; silent: boolean }): SfxDef | null {
  if (!v || typeof v !== "object") return null;
  const raw = v as Record<string, unknown>;
  if (typeof raw.sound !== "string") return null;
  const sound = raw.sound.trim();
  if (!sound) return opts.silent ? { sound: "" } : null;
  if (!isSoundFileName(sound)) return null;
  const out: SfxDef = { sound };
  for (const key of Object.keys(SFX_LIMITS) as SfxNumber[]) {
    const n = raw[key];
    if (typeof n !== "number" || !Number.isFinite(n) || (key === "range" && !opts.placed)) continue;
    const [min, max] = SFX_LIMITS[key];
    const unit = 10 ** DECIMALS[key];
    const clean = Math.round(Math.max(min, Math.min(max, n)) * unit) / unit;
    if (clean !== SFX_DEFAULTS[key]) out[key] = clean;
  }
  if (raw.loop === true && opts.held) out.loop = true;
  return out;
}

/** The entries of `v` that `clean` keeps, by the known ids; undefined when none is left. */
function cleanById<K extends string>(v: unknown, ids: readonly K[], clean: (id: K, def: unknown) => SfxDef | null): Partial<Record<K, SfxDef>> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const kept: [K, SfxDef][] = [];
  for (const id of ids) {
    const def = Object.prototype.hasOwnProperty.call(v, id) ? clean(id, (v as Record<string, unknown>)[id]) : null;
    if (def) kept.push([id, def]);
  }
  return kept.length ? (Object.fromEntries(kept) as Partial<Record<K, SfxDef>>) : undefined;
}

const EVENT_IDS = SFX_EVENTS.map((e) => e.id);

/** A project's sound effects, cleaned; undefined when none is left. */
export function normaliseProjectSfx(v: unknown): ProjectSfx | undefined {
  return cleanById(v, EVENT_IDS, (id, def) => normaliseSfxDef(def, { held: !!sfxEvent(id).held, placed: !sfxEvent(id).party, silent: false }));
}

/** An object's own sounds (`props.sounds`), cleaned; undefined when none is left. */
export function normaliseObjectSounds(v: unknown): ObjectSounds | undefined {
  return cleanById(v, [...EVENT_IDS, "ambient" as const], (id, def) =>
    id === "ambient"
      ? normaliseSfxDef(def, { held: false, placed: true, silent: false })
      : normaliseSfxDef(def, { held: !!sfxEvent(id).held, placed: !sfxEvent(id).party, silent: true }));
}

/** The events an object can have its own sound for. */
export function objectSfxEvents(o: Pick<PlacedObject, "kind" | "trapType" | "props">): SfxEventId[] {
  switch (o.kind) {
    case "trap":
      switch (o.trapType) {
        case "door": return ["doorOpen", "doorClose", "doorLock", "doorUnlock", "doorLocked"];
        case "lever": case "wallButton": return ["switch"];
        case "pressurePlate": case "tripwire": return ["plate"];
        case "light": return ["lightOn", "lightOff"];
        case "checkpoint": return ["checkpoint"];
        case "restPoint": return ["resting"];
        default: return o.trapType && SOUNDING_TRAPS.has(o.trapType) ? ["trap"] : [];
      }
    case "loot": return ["lootOpen"];
    case "monster": return ["monsterHit", "monsterMiss", "monsterHurt", "monsterDie", "monsterAlert", "monsterStep", "monsterCast"];
    case "npc": return ["npcStep"];
    case "decoration": return [
      ...(isSign(o) ? ["signRead" as const] : []),
      ...(isDestructible(o) ? ["furnitureHit" as const, "furnitureBreak" as const] : []),
      ...(givesLight(o) ? ["lightOn" as const, "lightOff" as const] : []),
    ];
    default: return [];
  }
}

export const canHaveAmbient = (o: Pick<PlacedObject, "kind">): boolean => o.kind !== "playerStart" && o.kind !== "item";

/** How loud a sound is that far away: 1 on the spot, 0 from `range` on. */
export const distanceGain = (distance: number, range: number): number => (distance >= range ? 0 : 1 - distance / range);

/** The playback rate for a sound's pitch, with its random part. `random` gives 0 to 1. */
export const pitchRate = (def: SfxDef, random: () => number): number => 2 ** (((def.pitch ?? 0) + (def.vary ?? 0) * (2 * random() - 1)) / 12);
