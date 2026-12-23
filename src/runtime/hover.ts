/**
 * What `Session.hoverAt` says about the object under the pointer. Pure (no DOM, no atomic-core):
 * the session gathers the plain inputs, this picks the `what` and fills the per-kind fields.
 * Read-only: the host decides what to do with it.
 */
import type { CellRef, ObjectKind, PlacedObject } from "../model/types";
import { isSnapped, isTripwire, tripwireNear } from "../engine/tripwire";
import { illusionLook } from "../traps/illusion";
import { isVisibleToParty } from "../traps/detect";
import { disarmBlock, disarmChanceOf, type DisarmBlock } from "../traps/disarm";
import { isDestructible, isSign, type Dormancy } from "../traps/registry";
import { signClickReads } from "./clickTarget";
import { furnitureMaxHp, objectLabel } from "../traps/simulate";
import { furnitureStage, type FurnitureStage } from "../traps/furnitureLook";
import { doorKeyIds } from "./keys";
import { isGate } from "../traps/gates";

/** The fields every hovered object carries. `reachable`: a left click right now would act on it. */
export interface HoverObjectBase {
  kind: "object";
  id: string;
  objectKind: ObjectKind;
  x: number;
  z: number;
  reachable: boolean;
  /** Which kind of thing it is; picks the extra fields. */
  what: string;
  /** Its display name (the object's Name, else its type's label). */
  name: string;
}

/** Destructible furniture's damage (decorations and signs). */
interface HoverFurnitureFields {
  /** Destructible is ticked: traps, smashing monsters and the host's applyDamage can break it. */
  destructible: boolean;
  /** Its HP now (0 once destroyed); only when `destructible`. */
  hp?: number;
  /** Its full HP; only when `destructible`. */
  maxHp?: number;
  /** Its look by HP: "destroyed", "lowHp" (a Low HP sprite is set and HP is at or below its threshold), "damaged" (hurt) or "normal"; only when `destructible`. */
  stage?: FurnitureStage;
  /** Click damage is on and a left click right now would hit it (destructible, standing, in reach). Absent when off. */
  smashable?: boolean;
}

export interface HoverSign extends HoverObjectBase, HoverFurnitureFields {
  what: "sign";
  /** The sign's note ("" when blank). */
  text: string;
  /** Has it been read at least once? */
  read: boolean;
  /** Would interacting read it now (Read on includes interact, and Repeats / Max reads allow it)? */
  canRead: boolean;
}

export interface HoverDoor extends HoverObjectBase {
  what: "door";
  open: boolean;
  locked: boolean;
  /** Locked and the party holds a key item or meets a token requirement. */
  canUnlock: boolean;
  /** Only when locked and the door lists keys: the catalogue item ids that unlock it. */
  keyItemIds?: string[];
  /** Only when locked and the door has a token requirement: its text. */
  keyTokens?: string;
}

export interface HoverLever extends HoverObjectBase {
  what: "lever";
  on: boolean;
}

export interface HoverButton extends HoverObjectBase {
  what: "button";
}

interface HoverTrapFields {
  trapType: string;
  /** Enabled and not spent, disarmed or broken. */
  armed: boolean;
  disarmed: boolean;
  /** A click would disarm it now. */
  disarmable: boolean;
  /** Its Disarm chance in 6; only when `disarmable`. */
  disarmChance?: number;
  /** Why it can't be disarmed; only when not `disarmable` and a rule blocks it (not for mere distance). */
  block?: DisarmBlock;
}

export interface HoverTripwire extends HoverObjectBase, HoverTrapFields {
  what: "tripwire";
}

export interface HoverTrap extends HoverObjectBase, HoverTrapFields {
  what: "trap";
}

export interface HoverMonster extends HoverObjectBase {
  what: "monster";
  hp: number;
  /** Dormant and drawn ("inert"): frozen and unhittable until a link releases it. False once released. */
  dormant: boolean;
  /** Charmed by a thrown philter of love: it follows the party and never attacks. */
  charmed: boolean;
  /** Turns of poison left (0 = not poisoned). */
  poisoned: number;
}

export interface HoverNpc extends HoverObjectBase {
  what: "npc";
  /** Talking to it now would play a line (one's condition holds, no fight, no talk open). */
  canTalk: boolean;
}

export interface HoverStairs extends HoverObjectBase {
  what: "stairs";
}

export interface HoverLoot extends HoverObjectBase {
  what: "loot";
  type: string;
  opened: boolean;
}

export interface HoverDecoration extends HoverObjectBase, HoverFurnitureFields {
  what: "decoration";
  type: string;
  destroyed: boolean;
}

export type HoverObject =
  | HoverSign | HoverDoor | HoverLever | HoverButton | HoverTripwire | HoverTrap
  | HoverMonster | HoverNpc | HoverStairs | HoverLoot | HoverDecoration;

/** The slice of a trap's runtime state hover reads. */
export interface HoverTrapState {
  revealed: boolean;
  enabled: boolean;
  spent: boolean;
  broken: boolean;
  disarmed: boolean;
  activations: number;
  on: boolean;
  /** Illusory walls: has the party seen through it? */
  illusionRevealed?: boolean;
}

export interface HoverInput {
  o: PlacedObject;
  /** Where it is (the cell the click landed on, or the object's own). */
  x: number;
  z: number;
  /** A left click now would act on it (already false while paused or mid-action). */
  reachable: boolean;
  party: CellRef;
  /** Trap state (traps only). */
  trap?: HoverTrapState;
  /** The disarm decision the click path made (false while paused). */
  disarmable?: boolean;
  /** A blade trap is mid-swing. */
  swinging?: boolean;
  /** A sign's read count. */
  signReads?: number;
  /** Destructible furniture state (the simulator's FurnitureState). */
  furniture?: { destroyed: boolean; hp: number; maxHp: number };
  /** Click damage is on and a click right now would hit this furniture (absent: click damage is off). */
  smashable?: boolean;
  monsterHp?: number;
  /** The monster's current dormancy: "absent" or "inert" while dormant; null or absent once released (or never dormant). */
  monsterDormant?: Dormancy | null;
  /** The monster is charmed (absent = false). */
  monsterCharmed?: boolean;
  /** The monster's turns of poison left (absent = 0). */
  monsterPoisoned?: number;
  loot?: { opened: boolean };
  /** The door's live state (doors only). */
  door?: { open: boolean; locked: boolean };
  /** A locked door could be unlocked now (key held or tokens met). */
  canUnlock?: boolean;
  /** NPCs: talking now would play a line (absent = false). */
  npcCanTalk?: boolean;
}

/** Can the player see this object well enough to hover it? Hidden unrevealed traps, far or snapped tripwires, removed furniture and absent dormant monsters say no. */
export function hoverVisible(i: HoverInput): boolean {
  const { o } = i;
  if (o.kind === "monster" && i.monsterDormant === "absent") return false;
  if (o.kind === "trap") {
    // Logic gates are never drawn: nothing to hover.
    if (isGate(o) || !isVisibleToParty(o, i.trap)) return false;
    // An illusory wall still passing for a wall is not an object yet.
    if (o.trapType === "illusoryWall" && illusionLook(o, i.trap) === "wall") return false;
    if (isTripwire(o) && (!tripwireNear(o, i.party) || isSnapped(o, i.trap))) return false;
  }
  // Destroyed furniture with no debris sprite is gone.
  if (o.kind === "decoration" && i.furniture?.destroyed) {
    const d = o.props.destroyedSprite;
    if (!(typeof d === "string" && d.trim() !== "")) return false;
  }
  return true;
}

/** Describe the hovered object, or null when it isn't visible to the player. */
export function describeHover(i: HoverInput): HoverObject | null {
  if (!hoverVisible(i)) return null;
  const { o } = i;
  const base = { kind: "object" as const, id: o.id, objectKind: o.kind, x: i.x, z: i.z, reachable: i.reachable, name: objectLabel(o) };
  switch (o.kind) {
    case "monster": return { ...base, what: "monster", hp: i.monsterHp ?? 0, dormant: i.monsterDormant === "inert", charmed: i.monsterCharmed === true, poisoned: i.monsterPoisoned ?? 0 };
    case "npc": return { ...base, what: "npc", canTalk: i.npcCanTalk === true };
    case "stairs": return { ...base, what: "stairs" };
    case "loot": return { ...base, what: "loot", type: String(o.props.type ?? "chest"), opened: !!i.loot?.opened };
    case "decoration": {
      const destructible = isDestructible(o);
      const maxHp = i.furniture?.maxHp ?? furnitureMaxHp(o);
      const damage: HoverFurnitureFields = destructible
        ? { destructible, hp: i.furniture?.destroyed ? 0 : (i.furniture?.hp ?? maxHp), maxHp, stage: furnitureStage(o.props, i.furniture ?? { hp: maxHp, maxHp, destroyed: false }), ...(i.smashable !== undefined ? { smashable: i.smashable } : {}) }
        : { destructible };
      if (isSign(o)) {
        const reads = i.signReads ?? 0;
        // With click damage on, a click on a destructible sign damages it instead of reading it.
        // With click damage on, a click on a destructible sign damages it, in reach or not.
        const smashes = i.smashable !== undefined && isDestructible(o) && !i.furniture?.destroyed;
        const canRead = !smashes && signClickReads(o, { reads, destroyed: i.furniture?.destroyed });
        return { ...base, what: "sign", text: typeof o.props.notes === "string" ? o.props.notes.trim() : "", read: reads > 0, canRead, ...damage };
      }
      return { ...base, what: "decoration", type: String(o.props.type ?? ""), destroyed: !!i.furniture?.destroyed, ...damage };
    }
    case "trap": break;
    default: return null; // playerStart, floor items (hoverAt reports those itself)
  }
  const t = o.trapType ?? "";
  if ((t === "door" || t === "doorLock") && i.door) {
    const locked = i.door.locked;
    const keys = locked ? doorKeyIds(o) : [];
    const tokens = locked && typeof o.props.keyTokens === "string" ? o.props.keyTokens.trim() : "";
    return {
      ...base, what: "door", open: i.door.open, locked, canUnlock: locked && !!i.canUnlock,
      ...(keys.length ? { keyItemIds: keys } : {}),
      ...(tokens ? { keyTokens: tokens } : {}),
    };
  }
  if (t === "lever") return { ...base, what: "lever", on: !!i.trap?.on };
  if (t === "wallButton") return { ...base, what: "button" };
  const st = i.trap;
  const disarmable = !!i.disarmable;
  const block = disarmable ? null : disarmBlock(o, st, i.swinging);
  const fields: HoverTrapFields = {
    trapType: t,
    armed: !!st && st.enabled && !st.spent && !st.disarmed && !st.broken,
    disarmed: !!st?.disarmed,
    disarmable,
    ...(disarmable ? { disarmChance: disarmChanceOf(o) } : {}),
    ...(block ? { block } : {}),
  };
  return isTripwire(o) ? { ...base, what: "tripwire", ...fields } : { ...base, what: "trap", ...fields };
}
