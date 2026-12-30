import { describe, expect, it } from "vitest";
import { SFX_EVENTS } from "../model/sfx";
import type { SimEvent } from "../traps/simulate";
import type { SessionEvents } from "./session";
import { createCueMapper, CUE_EVENTS, type SfxCue } from "./sfxCues";

const TRAPS = new Map([["lever", "lever"], ["button", "wallButton"], ["plate", "pressurePlate"], ["wire", "tripwire"], ["timer", "timer"], ["darts", "darts"], ["horn", "broadcast"], ["bell", "alarm"]]);
const at = { levelId: "A", turn: 1 };
const mapper = () => {
  const m = createCueMapper((id) => TRAPS.get(id));
  // Payloads with only the fields that matter here.
  const on = (type: keyof SessionEvents, e: object = {}): SfxCue[] => m.on(type, { ...at, ...e } as never);
  const sim = (event: Partial<SimEvent>) => on("sim", { event: { turn: 1, text: "", kind: "effect", ...event } });
  return { on, sim };
};
const blow = (by: "party" | "monster", hit: boolean): Partial<SimEvent> => ({ combat: { by, hit, attacker: by === "party" ? "party" : "ogre", target: by === "party" ? "ogre" : "party", roll: 1, bonus: 0, needed: 1, amount: 1 } });
const c = { x: 3, z: 4 };
const coins = { kind: "coins" }, sword = { kind: "weapon" };
const pack = (reason: string, added: object[] = [], changed: object[] = []) => ({ reason, items: [], added, removed: [], changed });

/** One row per event of the table: what happened, and the cue it makes. */
const ROWS: [keyof SessionEvents, object, SfxCue][] = [
  ["blocked", {}, { event: "blocked" }],
  ["levelchange", { reason: "stairs", ...c }, { event: "stairs" }],
  ["levelchange", { reason: "fall", ...c }, { event: "fall" }],
  ["door", { id: "d", ...c, change: "open" }, { event: "doorOpen", objectId: "d", at: c }],
  ["door", { id: "d", ...c, change: "close" }, { event: "doorClose", objectId: "d", at: c }],
  ["door", { id: "d", ...c, change: "lock" }, { event: "doorLock", objectId: "d", at: c }],
  ["door", { id: "d", ...c, change: "unlock" }, { event: "doorUnlock", objectId: "d", at: c }],
  ["doorlocked", { id: "d", ...c }, { event: "doorLocked", objectId: "d", at: c }],
  ["sim", { event: { kind: "trigger", sourceId: "lever" } }, { event: "switch", objectId: "lever" }],
  ["sim", { event: { kind: "trigger", sourceId: "button" } }, { event: "switch", objectId: "button" }],
  ["sim", { event: { kind: "trigger", sourceId: "plate" } }, { event: "plate", objectId: "plate" }],
  ["sim", { event: { kind: "trigger", sourceId: "wire" } }, { event: "plate", objectId: "wire" }],
  ["sim", { event: { kind: "effect", sourceId: "darts", fired: true } }, { event: "trap", objectId: "darts" }],
  ["sim", { event: { kind: "broadcast", sourceId: "bell", fired: true } }, { event: "trap", objectId: "bell" }],
  ["trapdetected", { how: "passive" }, { event: "trapSpotted" }],
  ["trapdetected", { how: "magic" }, { event: "trapSpotted" }],
  ["trapdisarmed", { success: true }, { event: "trapDisarmed" }],
  ["trapdisarmed", { success: false }, { event: "trapDisarmFailed" }],
  ["sim", { event: blow("party", true) }, { event: "attackHit" }],
  ["sim", { event: blow("party", false) }, { event: "attackMiss" }],
  ["sim", { event: blow("monster", true) }, { event: "monsterHit", objectId: "ogre" }],
  ["sim", { event: blow("monster", false) }, { event: "monsterMiss", objectId: "ogre" }],
  ["monster", { id: "ogre", amount: 2, dead: false }, { event: "monsterHurt", objectId: "ogre" }],
  ["monster", { id: "ogre", amount: 2, dead: true }, { event: "monsterDie", objectId: "ogre" }],
  ["monsteralert", { id: "ogre", ...c }, { event: "monsterAlert", objectId: "ogre", at: c }],
  ["monstermove", { id: "ogre", ...c }, { event: "monsterStep", objectId: "ogre", at: c }],
  ["monstercast", { id: "ogre", phase: "cast", ...c }, { event: "monsterCast", objectId: "ogre", at: c }],
  ["npcmove", { id: "bob", ...c }, { event: "npcStep", objectId: "bob", at: c }],
  ["damage", { lost: 2, hp: 3 }, { event: "partyHurt" }],
  ["death", {}, { event: "partyDie" }],
  ["encounter", { state: "start" }, { event: "fightStart" }],
  ["sim", { event: { kind: "furniture", furniture: { id: "urn", amount: 2, destroyed: false } } }, { event: "furnitureHit", objectId: "urn" }],
  ["furnituredestroyed", { id: "urn", ...c }, { event: "furnitureBreak", objectId: "urn", at: c }],
  ["furnituremove", { id: "rock", cause: "roll", stopped: null, ...c }, { event: "furnitureRoll", objectId: "rock", at: c }],
  ["light", { id: "torch", on: true, ...c }, { event: "lightOn", objectId: "torch", at: c }],
  ["light", { id: "torch", on: false, ...c }, { event: "lightOff", objectId: "torch", at: c }],
  ["loot", { id: "chest" }, { event: "lootOpen", objectId: "chest" }],
  ["inventory", pack("pickup", [coins], [coins]), { event: "coinPickup" }],
  ["inventory", pack("pickup", [sword], [coins]), { event: "itemPickup" }],
  ["inventory", pack("drop"), { event: "itemDrop" }],
  ["inventory", pack("use"), { event: "itemUse" }],
  ["inventory", pack("equip"), { event: "itemEquip" }],
  ["inventory", pack("throw"), { event: "itemThrow" }],
  ["spellcast", {}, { event: "spellCast" }],
  ["broadcast", { channel: "sign", sourceId: "note" }, { event: "signRead", objectId: "note" }],
  ["checkpoint", { id: "cp", ...c }, { event: "checkpoint", objectId: "cp" }],
  ["rest", { id: "fire", phase: "start" }, { event: "resting", objectId: "fire", hold: "start" }],
  ["rest", { id: "fire", phase: "end" }, { event: "resting", objectId: "fire", hold: "stop" }],
  ["underwater", { under: true }, { event: "underwater", hold: "start" }],
  ["underwater", { under: false }, { event: "underwater", hold: "stop" }],
];

describe("createCueMapper", () => {
  it.each(ROWS)("%s %j", (type, e, cue) => {
    expect(mapper().on(type, e)).toEqual([cue]);
    expect(CUE_EVENTS).toContain(type);
  });
  it("covers every event there is", () => {
    expect(new Set([...ROWS.map(([, , cue]) => cue.event), "step"])).toEqual(new Set(SFX_EVENTS.map((e) => e.id)));
  });
  it("a step is one cell from where the party was last seen; a teleport, a fall or a turn on the spot isn't", () => {
    const { on } = mapper();
    expect(on("turn", { x: 1, z: 1 })).toEqual([]);
    expect(on("turn", { x: 1, z: 2 })).toEqual([{ event: "step" }]);
    expect(on("turn", { x: 1, z: 2 })).toEqual([]);
    expect(on("turn", { x: 2, z: 3 })).toEqual([]);
    expect(on("turn", { x: 6, z: 3 })).toEqual([]);
    expect(on("levelchange", { reason: "teleport", x: 6, z: 4 })).toEqual([]);
    expect(on("turn", { x: 6, z: 4 })).toEqual([]);
    expect(on("turn", { x: 5, z: 4 })).toEqual([{ event: "step" }]);
  });
  it("a blow is one sound, and one that kills two", () => {
    const { on, sim } = mapper();
    const events = (...cues: SfxCue[][]) => cues.flat().map((cue) => cue.event);
    expect(events(sim(blow("party", true)), on("monster", { id: "ogre", amount: 3, dead: false }))).toEqual(["attackHit"]);
    expect(events(sim(blow("party", true)), on("monster", { id: "ogre", amount: 3, dead: true }))).toEqual(["attackHit", "monsterDie"]);
    expect(events(sim(blow("monster", true)), on("damage", { lost: 3, hp: 1 }))).toEqual(["monsterHit"]);
    expect(events(sim(blow("monster", true)), on("damage", { lost: 3, hp: 0 }), on("death"))).toEqual(["monsterHit", "partyDie"]);
    // The next hurt isn't that blow's: the host's damage, or a trap's.
    expect(events(on("monster", { id: "ogre", amount: 3, dead: false }))).toEqual(["monsterHurt"]);
    sim(blow("party", true));
    sim({});
    expect(events(on("damage", { lost: 3, hp: 1 }))).toEqual(["partyHurt"]);
    // Raised by the same sim event.
    expect(events(on("combat", { by: "party", hit: true }), on("monsterattack", { id: "ogre" }))).toEqual([]);
  });
  it("makes nothing of the rest", () => {
    const { on, sim } = mapper();
    for (const reason of ["start", "restart", "checkpoint", "teleport", "host", "rebuild"]) expect(on("levelchange", { reason, ...c })).toEqual([]);
    for (const reason of ["restart", "checkpoint", "cast", "give", "take", "charges"]) expect(on("inventory", pack(reason, [sword]))).toEqual([]);
    expect(on("trapdetected", { how: "trigger" })).toEqual([]);
    for (const phase of ["begin", "lost"]) expect(on("monstercast", { phase, ...c })).toEqual([]);
    for (const phase of ["turn", "refused"]) expect(on("rest", { phase })).toEqual([]);
    for (const state of ["update", "end"]) expect(on("encounter", { state })).toEqual([]);
    expect(on("damage", { lost: 0, hp: 3 })).toEqual([]);
    expect(on("damage", { lost: 3, hp: 0 })).toEqual([]);
    expect(on("monster", { amount: 0, dead: false })).toEqual([]);
    expect(on("furnituremove", { cause: "roll", stopped: "wall", ...c })).toEqual([]);
    for (const type of ["furniturehit", "floor", "itemclick", "potionthrown", "skillcheck", "log"] as const) expect(on(type)).toEqual([]);
    expect(sim({ kind: "trigger", sourceId: "timer" })).toEqual([]);
    expect(sim({ kind: "effect", sourceId: "darts" })).toEqual([]);
    expect(sim({ kind: "furniture", furniture: { id: "urn", amount: 0, hp: 1, maxHp: 1, destroyed: false, dropped: [] } })).toEqual([]);
    expect(sim({ kind: "furniture", furniture: { id: "urn", amount: 4, hp: 0, maxHp: 4, destroyed: true, dropped: [] } })).toEqual([]);
  });
  it("a Broadcast's own Sound is played by the session, not by a cue", () => {
    const { on, sim } = mapper();
    expect(sim({ kind: "broadcast", sourceId: "horn", fired: true, sound: "horn.ogg" })).toEqual([]);
    expect(sim({ kind: "broadcast", sourceId: "bell", fired: true, sound: "horn.ogg" })).toEqual([]);
    expect(on("broadcast", { channel: "sign", sourceId: "horn" })).toEqual([]);
    expect(on("broadcast", { channel: "sign" })).toEqual([]);
    expect(on("broadcast", { channel: "quest", sourceId: "note" })).toEqual([]);
  });
});
