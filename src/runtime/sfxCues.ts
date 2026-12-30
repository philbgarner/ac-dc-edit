/** What of the session's events can be heard: each event as the sound effects (model/sfx) it asks for. Pure. */
import { SOUNDING_TRAPS, type SfxEventId } from "../model/sfx";
import { SIGN_CHANNEL } from "../traps/registry";
import type { SimEvent } from "../traps/simulate";
import type { SessionEvents } from "./session";

export interface SfxCue {
  event: SfxEventId;
  /** The object whose own sound may replace the project's, and where the sound is when there is no `at`. */
  objectId?: string;
  at?: { x: number; z: number };
  /** The sound lasts from "start" to "stop". */
  hold?: "start" | "stop";
}

export interface CueMapper {
  on<K extends keyof SessionEvents>(type: K, e: SessionEvents[K]): SfxCue[];
}

/** The events the mapper wants to see. */
export const CUE_EVENTS = [
  "turn", "blocked", "levelchange", "door", "doorlocked", "sim", "trapdetected", "trapdisarmed", "monster", "monsteralert",
  "monstermove", "monstercast", "npcmove", "damage", "death", "encounter", "furnituredestroyed", "furnituremove", "light",
  "loot", "inventory", "spellcast", "broadcast", "checkpoint", "rest", "underwater",
] as const satisfies readonly (keyof SessionEvents)[];

const DOOR_CUES = { open: "doorOpen", close: "doorClose", lock: "doorLock", unlock: "doorUnlock" } as const;
/** The pack changes that make a sound; a pickup is told apart by what it is. */
const ITEM_CUES: ReadonlyMap<string, SfxEventId> = new Map([["drop", "itemDrop"], ["use", "itemUse"], ["equip", "itemEquip"], ["throw", "itemThrow"]]);

/** `trapTypeOf`: the trap type of an object of the current level; undefined when it isn't a trap. */
export function createCueMapper(trapTypeOf: (id: string) => string | undefined): CueMapper {
  let last: { x: number; z: number } | null = null;
  /** The last sim event was a blow that hit: the "monster" or "damage" event it raises next makes no sound of its own. */
  let blow = false;
  const wasBlow = () => {
    const was = blow;
    blow = false;
    return was;
  };

  function simCues(ev: SimEvent): SfxCue[] {
    blow = ev.combat?.hit === true;
    const out: SfxCue[] = [];
    if (ev.combat) {
      const { by, hit, attacker } = ev.combat;
      out.push(by === "party" ? { event: hit ? "attackHit" : "attackMiss" } : { event: hit ? "monsterHit" : "monsterMiss", objectId: attacker });
    }
    if (ev.furniture && ev.furniture.amount > 0 && !ev.furniture.destroyed) out.push({ event: "furnitureHit", objectId: ev.furniture.id });
    const id = ev.sourceId;
    const type = id !== undefined && (ev.kind === "trigger" || ev.fired) ? trapTypeOf(id) : undefined;
    if (ev.kind === "trigger") {
      if (type === "lever" || type === "wallButton") out.push({ event: "switch", objectId: id });
      if (type === "pressurePlate" || type === "tripwire") out.push({ event: "plate", objectId: id });
    }
    // One with a sound of its own (a broadcast's) plays that.
    if (ev.fired && !ev.sound && type && SOUNDING_TRAPS.has(type)) out.push({ event: "trap", objectId: id });
    return out;
  }

  const branches: { [K in (typeof CUE_EVENTS)[number]]: (e: SessionEvents[K]) => SfxCue[] } = {
    levelchange({ reason, x, z }) {
      last = { x, z };
      return reason === "stairs" ? [{ event: "stairs" }] : reason === "fall" ? [{ event: "fall" }] : [];
    },
    turn({ x, z }) {
      const stepped = last && Math.abs(x - last.x) + Math.abs(z - last.z) === 1;
      last = { x, z };
      return stepped ? [{ event: "step" }] : [];
    },
    blocked: () => [{ event: "blocked" }],
    door: ({ change, id, x, z }) => [{ event: DOOR_CUES[change], objectId: id, at: { x, z } }],
    doorlocked: ({ id, x, z }) => [{ event: "doorLocked", objectId: id, at: { x, z } }],
    sim: ({ event }) => simCues(event),
    trapdetected: ({ how }) => (how === "trigger" ? [] : [{ event: "trapSpotted" }]),
    trapdisarmed: ({ success }) => [{ event: success ? "trapDisarmed" : "trapDisarmFailed" }],
    monster({ id, dead, amount }) {
      const hit = wasBlow();
      return dead ? [{ event: "monsterDie", objectId: id }] : amount > 0 && !hit ? [{ event: "monsterHurt", objectId: id }] : [];
    },
    monsteralert: ({ id, x, z }) => [{ event: "monsterAlert", objectId: id, at: { x, z } }],
    monstermove: ({ id, x, z }) => [{ event: "monsterStep", objectId: id, at: { x, z } }],
    monstercast: ({ phase, id, x, z }) => (phase === "cast" ? [{ event: "monsterCast", objectId: id, at: { x, z } }] : []),
    npcmove: ({ id, x, z }) => [{ event: "npcStep", objectId: id, at: { x, z } }],
    damage({ lost, hp }) {
      const hit = wasBlow();
      return lost > 0 && hp > 0 && !hit ? [{ event: "partyHurt" }] : [];
    },
    death: () => [{ event: "partyDie" }],
    encounter: ({ state }) => (state === "start" ? [{ event: "fightStart" }] : []),
    furnituredestroyed: ({ id, x, z }) => [{ event: "furnitureBreak", objectId: id, at: { x, z } }],
    furnituremove: ({ cause, stopped, id, x, z }) => (cause === "roll" && stopped === null ? [{ event: "furnitureRoll", objectId: id, at: { x, z } }] : []),
    light: ({ on, id, x, z }) => [{ event: on ? "lightOn" : "lightOff", objectId: id, at: { x, z } }],
    loot: ({ id }) => [{ event: "lootOpen", objectId: id }],
    inventory({ reason, added, changed }) {
      if (reason === "pickup") return [{ event: [...added, ...changed].every((i) => i.kind === "coins") ? "coinPickup" : "itemPickup" }];
      const event = ITEM_CUES.get(reason);
      return event ? [{ event }] : [];
    },
    spellcast: () => [{ event: "spellCast" }],
    // A Broadcast trap can use the signs' channel too.
    broadcast: ({ channel, sourceId }) => (channel === SIGN_CHANNEL && sourceId !== undefined && trapTypeOf(sourceId) === undefined ? [{ event: "signRead", objectId: sourceId }] : []),
    checkpoint: ({ id }) => [{ event: "checkpoint", objectId: id }],
    rest: ({ phase, id }) => (phase === "start" || phase === "end" ? [{ event: "resting", objectId: id, hold: phase === "start" ? "start" : "stop" }] : []),
    underwater: ({ under }) => [{ event: "underwater", hold: under ? "start" : "stop" }],
  };

  return {
    on(type, e) {
      const branch = Object.prototype.hasOwnProperty.call(branches, type) ? (branches as unknown as Record<string, (e: unknown) => SfxCue[]>)[type] : undefined;
      return branch ? branch(e) : [];
    },
  };
}
