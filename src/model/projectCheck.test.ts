import { describe, expect, it } from "vitest";
import { layeredCue } from "../audio/testing/studioCue";
import { createLevel, createProject } from "./ops";
import type { ProjectMusic } from "./music";
import type { ItemDef, ItemSpell, Level, Link, PlacedObject } from "./types";
import { checkProject, reachOf } from "./projectCheck";

/** Rows of a map: `#` is rock. */
const map = (id: string, ...rows: string[]): Level => {
  const lv = createLevel(id, rows[0].length, rows.length);
  lv.id = id;
  rows.forEach((row, z) => [...row].forEach((c, x) => { lv.cells.solid[z * lv.width + x] = c === "#" ? 1 : 0; }));
  return lv;
};
const put = (lv: Level, id: string, kind: PlacedObject["kind"] | "door", x: number, z: number, props: Record<string, unknown> = {}, trapType?: string) => {
  lv.objects.push({ id, x, z, props, ...(kind === "door" ? { kind: "trap", trapType: "door" } : { kind, ...(trapType ? { trapType } : {}) }) });
};
const link = (lv: Level, from: string, to: string, action: Link["action"] = "open") => lv.links.push({ id: `${from}-${to}`, from, to, action });
const dest = (levelId: string, x = 0, z = 0) => ({ destination: { levelId, x, z } });
const save = (lv: Level) => put(lv, `save-${lv.id}`, "trap", 0, 0, {}, "checkpoint");
const project = (...levels: Level[]) => ({ levels, items: [{ ...createProject().items[0], id: "gold", name: "gold key" }] });
const said = (...levels: Level[]) => checkProject(project(...levels)).map((p) => `${p.severity} ${p.levelId ?? "-"}/${p.objectId ?? "-"}: ${p.message}`);

/** Start | door at x=2 | the rest. */
const hall = (props: Record<string, unknown>) => {
  const lv = map("hall", ".....", "#####");
  put(lv, "start", "playerStart", 0, 0);
  save(lv);
  put(lv, "door", "door", 2, 0, { startsLocked: true, ...props });
  return lv;
};

describe("project and levels", () => {
  it("finds nothing wrong with two levels that lead to each other", () => {
    const [a, b] = [map("a", "..."), map("b", "...")];
    put(a, "start", "playerStart", 0, 0);
    put(a, "down", "stairs", 2, 0, dest("b", 2));
    put(b, "up", "stairs", 2, 0, dest("a", 2));
    save(a); save(b);
    expect(said(a, b)).toEqual([]);
  });
  it("misses a player start and checkpoints, and blames no level for it", () => {
    expect(said(map("a", "."), map("b", "."))).toEqual(["error -/-: No level has a player start.", "warning -/-: No level has a checkpoint, so the game is never saved."]);
  });
  it("names a level without a checkpoint, a second player start and a level nothing leads to", () => {
    const [a, b] = [map("a", "."), map("b", ".")];
    put(a, "start", "playerStart", 0, 0);
    put(b, "second", "playerStart", 0, 0);
    save(a);
    expect(said(a, b)).toEqual([
      "error b/-: Nothing leads to this level.",
      "warning b/-: This level has no checkpoint.",
      'warning b/second: This player start isn\'t used: the game begins on "a".',
    ]);
  });
  it("points at the way in that is cut off, and only there", () => {
    const [a, b, c] = [map("a", "..#."), map("b", "."), map("c", ".")];
    put(a, "start", "playerStart", 0, 0);
    put(a, "down", "stairs", 3, 0, dest("b"));
    put(b, "up", "stairs", 0, 0, dest("a"));
    put(b, "further", "stairs", 0, 0, dest("c"));
    put(c, "back", "stairs", 0, 0, dest("b"));
    for (const l of [a, b, c]) save(l);
    expect(said(a, b, c)).toEqual([
      'error a/down: The party can\'t get to these stairs, the way to "b".',
      "error c/-: Only levels that the party can't get to lead here.",
    ]);
  });
});

describe("destinations", () => {
  it("says what is wrong with each", () => {
    const [a, b] = [map("a", "......"), map("b", ".#")];
    put(a, "start", "playerStart", 0, 0);
    put(a, "none", "stairs", 1, 0, { destination: null });
    put(a, "gone", "trap", 2, 0, dest("deleted"), "teleport");
    put(a, "out", "trap", 3, 0, dest("b", 9), "slide");
    put(a, "rock", "stairs", 4, 0, dest("b", 1));
    save(a); save(b);
    expect(said(a, b)).toEqual([
      "error a/none: Leads nowhere: it has no destination.",
      "error a/gone: Leads to a level that was deleted.",
      'error a/out: Leads outside "b".',
      'error a/rock: Leads into solid rock on "b", at (1, 0).',
      'warning a/rock: One way: nothing on "b" leads back here.',
    ]);
  });
  it("asks no way back of a teleporter, or of stairs within a level", () => {
    const [a, b] = [map("a", "..."), map("b", ".")];
    put(a, "start", "playerStart", 0, 0);
    put(a, "gate", "trap", 1, 0, dest("b"), "teleport");
    put(a, "steps", "stairs", 2, 0, dest("a"));
    save(a); save(b);
    expect(said(a, b)).toEqual([]);
  });
  it("finds a pit over solid rock, but not one on the last level", () => {
    const [a, b] = [map("a", "..."), map("b", ".##")];
    put(a, "start", "playerStart", 0, 0);
    put(a, "stairs", "stairs", 1, 0, dest("b"));
    put(a, "pit", "trap", 2, 0, {}, "pit");
    put(b, "up", "stairs", 0, 0, dest("a"));
    put(b, "last", "trap", 0, 0, {}, "pit");
    save(a); save(b);
    expect(said(a, b)).toEqual(['warning a/pit: Drops nobody: "b" is solid rock below it.']);
  });
});

describe("casting monsters", () => {
  it("warns about an item with no spell a monster can use", () => {
    const said1 = (castItemId: string, spell?: ItemSpell) => {
      const lv = hall({ startsLocked: false });
      put(lv, "imp", "monster", 1, 0, { castItemId });
      const staff: ItemDef = { id: "staff", name: "staff", sprite: "", kind: "treasure", valueTier: 0, slots: 1, ...(spell ? { spell } : {}) };
      return checkProject({ levels: [lv], items: [staff] }).map((p) => `${p.severity} ${p.levelId}/${p.objectId}: ${p.message}`);
    };
    expect(said1("")).toEqual([]);
    expect(said1("staff", { effect: "damage", dice: "1d6" })).toEqual([]);
    expect(said1("staff", { effect: "heal" })).toEqual([]);
    expect(said1("staff", { effect: "charm" })).toEqual(["warning hall/imp: Casts nothing: monsters can't use the spell of \"staff\" (only Damage and Heal)."]);
    expect(said1("staff")).toEqual(['warning hall/imp: Casts nothing: "staff" has no spell.']);
    expect(said1("gone")).toEqual(["warning hall/imp: Casts from an item that isn't in the catalogue. Fine if your game adds it."]);
  });
});

describe("locked doors", () => {
  it("finds one that nothing opens", () => {
    expect(said(hall({}))).toEqual(["error hall/door: Locked, and nothing opens it: no key, no quest token and no link."]);
    expect(said(hall({ startsOpen: true }))).toEqual([]);
    expect(said(hall({ startsLocked: false }))).toEqual([]);
  });
  it("wants the key on this side of the door, in whatever holds it", () => {
    const behind = hall({ keyItemIds: ["gold"] });
    put(behind, "key", "item", 4, 0, { itemId: "gold" });
    expect(said(behind)).toEqual(["error hall/door: Stays locked: the party can't get to the key \"gold key\"."]);
    for (const [kind, props] of [["item", { itemId: "gold" }], ["loot", { itemIds: ["gold"] }], ["decoration", { destructible: true, dropItemIds: ["gold"] }]] as const) {
      const before = hall({ keyItemIds: ["gold"] });
      put(before, "key", kind, 1, 0, props);
      expect(said(before)).toEqual([]);
    }
  });
  it("only warns about a key or token that no level has: the game can give it", () => {
    expect(said(hall({ keyItemIds: ["gold"] }))).toEqual(['warning hall/door: Stays locked: no level has the key "gold key". Fine if your game gives it.']);
    expect(said(hall({ keyTokens: "red_key" }))).toEqual(['warning hall/door: Stays locked: no level sets the token "red_key". Fine if your game gives it.']);
  });
  it("follows links through gates to a lever, but not a link that locks", () => {
    const at = (x: number, action: Link["action"] = "open") => {
      const lv = hall({});
      put(lv, "lever", "trap", x, 0, {}, "lever");
      put(lv, "gate", "trap", 0, 1, {}, "gateOr");
      link(lv, "lever", "gate", "activate");
      link(lv, "gate", "door", action);
      return said(lv);
    };
    expect(at(1)).toEqual([]);
    expect(at(4)).toEqual(["error hall/door: Stays locked: the party can't get to what is linked to it."]);
    expect(at(1, "lock")).toEqual(["error hall/door: Locked, and nothing opens it: no key, no quest token and no link."]);
  });
  it("takes a timer as an opener wherever it is", () => {
    const lv = hall({});
    put(lv, "timer", "trap", 4, 0, {}, "timer");
    link(lv, "timer", "door");
    expect(said(lv)).toEqual([]);
  });
  it("knows tokens from setters and from what an NPC says", () => {
    const setter = hall({ keyTokens: "red_key" });
    put(setter, "flag", "trap", 1, 0, { op: "set", key: "red_key" }, "questToken");
    expect(said(setter)).toEqual([]);
    const npc = hall({ keyTokens: "red_key" });
    const token = { key: "red_key", op: "set", value: true };
    put(npc, "sage", "npc", 1, 0, { dialogue: { lines: [{ id: "l", pages: "Hello", choices: [{ id: "c", label: "Yes", token }] }] } });
    expect(said(npc)).toEqual([]);
  });
  it("finds a key two levels away, and says nothing of a door behind the one that is stuck", () => {
    const a = hall({ keyItemIds: ["gold"] });
    put(a, "down", "stairs", 1, 0, dest("b"));
    const b = map("b", "..");
    put(b, "up", "stairs", 0, 0, dest("hall", 1));
    put(b, "chest", "loot", 1, 0, { itemIds: ["gold"] });
    save(b);
    expect(said(a, b)).toEqual([]);
    b.objects = b.objects.filter((o) => o.id !== "chest");
    put(a, "inner", "door", 4, 0, { startsLocked: true, keyTokens: "never" });
    expect(said(a, b)).toEqual(['warning hall/door: Stays locked: no level has the key "gold key". Fine if your game gives it.']);
  });
});

it("reachOf stops at an illusory wall only when it never opens", () => {
  const wall = (props: Record<string, unknown>) => {
    const lv = map("a", "...");
    put(lv, "start", "playerStart", 0, 0);
    put(lv, "wall", "trap", 1, 0, props, "illusoryWall");
    return reachOf([lv]).cell("a", 2, 0);
  };
  expect(wall({ blocksMovement: true, dispelledBy: "touch" })).toBe(true);
  expect(wall({ blocksMovement: true, dispelledBy: "never" })).toBe(false);
  expect(wall({ blocksMovement: false, dispelledBy: "never" })).toBe(true);
});

describe("endings", () => {
  /** Start | rock | the rest, with an ending at x. */
  const isle = (...xs: number[]) => {
    const lv = map("isle", "..#..", "#####");
    put(lv, "start", "playerStart", 0, 0);
    save(lv);
    for (const x of xs) put(lv, `end${x}`, "trap", x, 0, {}, "ending");
    return lv;
  };
  it("says nothing without one, or when the party can get to it", () => {
    expect(said(isle())).toEqual([]);
    expect(said(isle(1))).toEqual([]);
  });
  it("is an error when no ending can be reached, and a warning when another can", () => {
    expect(said(isle(4))).toEqual(["error isle/end4: The party can't reach this ending, or any other."]);
    expect(said(isle(1, 4))).toEqual(["warning isle/end4: The party can't reach this ending."]);
  });
  it("goes by what is linked to it: a lever in reach, a receiver, not its own cell", () => {
    const far = isle(4);
    put(far, "lever", "trap", 1, 0, {}, "lever");
    link(far, "lever", "end4", "activate");
    expect(said(far)).toEqual([]);
    const boss = isle(4);
    put(boss, "hears", "trap", 4, 0, { channel: "king_dead" }, "receiver");
    link(boss, "hears", "end4", "activate");
    expect(said(boss)).toEqual([]);
    const near = isle(1);
    put(near, "lever", "trap", 4, 0, {}, "lever");
    link(near, "lever", "end1", "activate");
    expect(said(near)).toEqual(["error isle/end1: The party can't reach this ending, or any other."]);
  });
});

describe("endings that look in reach", () => {
  it("only an activating link sets one off, and any link stops it going off by foot", () => {
    for (const [action, said_] of [["activate", []], ["enable", ["error isle/end: Never goes off: something is linked to this ending, but no link activates it."]]] as const) {
      const lv = map("isle", ".....", "#####");
      put(lv, "start", "playerStart", 0, 0);
      save(lv);
      put(lv, "end", "trap", 4, 0, {}, "ending");
      put(lv, "lever", "trap", 1, 0, {}, "lever");
      link(lv, "lever", "end", action);
      expect(said(lv), action).toEqual(said_);
    }
  });
  it("one that starts disabled needs something to enable it", () => {
    const lv = map("isle", ".....", "#####");
    put(lv, "start", "playerStart", 0, 0);
    save(lv);
    put(lv, "end", "trap", 4, 0, { startsEnabled: false }, "ending");
    put(lv, "lever", "trap", 1, 0, {}, "lever");
    link(lv, "lever", "end", "activate");
    expect(said(lv)).toHaveLength(1);
    link(lv, "lever", "end", "enable");
    expect(said(lv)).toEqual([]);
  });
  it("standing beside one isn't enough", () => {
    const lv = map("isle", "..#", "###");
    put(lv, "start", "playerStart", 0, 0);
    save(lv);
    put(lv, "end", "trap", 2, 0, {}, "ending");
    expect(said(lv)).toEqual(["error isle/end: The party can't reach this ending, or any other."]);
  });
});

describe("what monsters and tides give", () => {
  it("a key that a monster drops opens the door, on this side of it", () => {
    const front = hall({ keyItemIds: ["gold"] });
    put(front, "boss", "monster", 1, 0, { dropItemIds: ["gold"] });
    expect(said(front)).toEqual([]);
    const behind = hall({ keyItemIds: ["gold"] });
    put(behind, "boss", "monster", 4, 0, { dropItemIds: ["gold"] });
    expect(said(behind)).toEqual(["error hall/door: Stays locked: the party can't get to the key \"gold key\"."]);
  });
  it("a tide sets its token wherever the Sea stands", () => {
    const lv = hall({ keyTokens: "tide=low" });
    put(lv, "sea", "trap", 4, 1, { tide: true }, "sea");
    expect(said(lv)).toEqual([]);
  });
});

describe("music", () => {
  it("warns about an area that waits for a token nothing sets, or for none", () => {
    const lv = map("hall", "...");
    put(lv, "sea", "trap", 1, 0, { tide: true }, "sea");
    const check = (tokens: string) => checkProject({ ...project(lv), music: { cues: [{ cue: layeredCue("a"), when: [{ area: "3", hp: 0.3 }, { area: "4", tokens }] }] } }).map((p) => p.message).filter((m) => m.startsWith("Area"));
    expect(check("tide=high")).toEqual([]);
    expect(check("flood")).toEqual(['Area 4 of the music "My music" waits for the quest token "flood", which nothing sets. Fine if your game does.']);
    expect(check("")).toEqual(['Area 4 of the music "My music" waits for a quest token, but none is filled in.']);
    expect(check("tide<3")).toEqual(['Area 4 of the music "My music" can\'t read tide<3 (use name, name=value or name>=n).']);
  });

  it("warns of a deleted piece, areas the level's piece doesn't have, and missing files once per piece", () => {
    const lv = hall({ keyItemIds: ["gold"] });
    lv.music = "gone";
    lv.rooms = { 1: { id: 1, name: "Crypt", type: "normal", color: "#000000", music: "9" } as never, 2: { id: 2, name: "Hall", type: "normal", color: "#000000", music: "1" } as never };
    put(lv, "area", "trap", 1, 0, { music: "8" }, "areaTrigger");
    put(lv, "fine", "trap", 1, 0, { music: "2" }, "areaTrigger");
    put(lv, "plate", "trap", 1, 0, { music: "8" }, "pressurePlate");
    const cue = layeredCue("a");
    const sounds = cue.stems.slice(1).map((s) => ({ name: s.assetId!, data: "data:audio/ogg;base64,AA==" }));
    const check = (music: ProjectMusic | undefined) => checkProject({ ...project(lv), sounds, music }).filter((p) => /music/i.test(p.message)).map((p) => [p.severity, p.levelId, p.objectId, p.message]);
    expect(check({ cues: [{ cue }], defaultCue: "a" })).toEqual([
      ["warning", null, undefined, 'The project doesn\'t have the sound "pad.ogg" of the music "My music". Fine if your game has the file.'],
      ["warning", "hall", undefined, "Its music was deleted, so it plays the project's default."],
      ["warning", "hall", undefined, 'Crypt: Music area "9" isn\'t in "My music", so it changes nothing.'],
      ["warning", "hall", "area", 'Music area "8" isn\'t in "My music", so it changes nothing.'],
    ]);
    lv.music = null;
    expect(check({ cues: [{ cue }], defaultCue: "a" })).toHaveLength(1);
    delete lv.music;
    lv.musicPick = { cue: "a", stems: ["pad", "flute"] };
    expect(check({ cues: [{ cue }], defaultCue: "a" }).map((p) => p[3])).toContain('Its music "My music" no longer has "flute", which this level picked. Look at the ticks in the Level tab.');
    delete lv.musicPick;
    expect(check(undefined)).toEqual([]);
  });
});

describe("missing sounds", () => {
  it("warns of those of the project, an object and a Broadcast, but not of a URL or a path", () => {
    const lv = hall({ keyItemIds: ["gold"] });
    put(lv, "torch", "decoration", 1, 0, { sounds: { ambient: { sound: "fire.ogg" }, lightOff: { sound: "have.ogg" }, lightOn: { sound: "" } } });
    put(lv, "horn", "trap", 1, 0, { sound: " horn.ogg ", sounds: { trap: { sound: "toot.ogg" } } }, "broadcast");
    put(lv, "web", "trap", 1, 0, { sound: "https://x.test/a.ogg" }, "broadcast");
    put(lv, "path", "trap", 1, 0, { sound: "creaks/a.ogg" }, "broadcast");
    const sounds = [{ name: "have.ogg", data: "data:audio/ogg;base64,AA==" }];
    const found = checkProject({ ...project(lv), sounds, sfx: { step: { sound: "step.ogg" }, blocked: { sound: "have.ogg" } } }).filter((p) => p.message.includes("sound"));
    expect(found.map((p) => [p.severity, p.levelId, p.objectId, p.message])).toEqual([
      ["warning", null, undefined, 'The project doesn\'t have the sound "step.ogg" of the Audio tab. Fine if your game has the file.'],
      ["warning", "hall", "torch", 'The project doesn\'t have the sound "fire.ogg". Fine if your game has the file.'],
      ["warning", "hall", "horn", 'The project doesn\'t have the sounds "horn.ogg", "toot.ogg". Fine if your game has the file.'],
    ]);
  });
});

describe("voices", () => {
  it("warns of a line whose recording the project doesn't have", () => {
    const lv = hall({ startsLocked: false });
    put(lv, "npc", "npc", 1, 0, { dialogue: { lines: [{ id: "l1", pages: "Hi", voice: "hi.ogg" }, { id: "l2", pages: "Oh", voice: "oh.ogg" }] } });
    const voices = checkProject({ ...project(lv), sounds: [{ name: "hi.ogg", data: "data:audio/ogg;base64,AA==" }] }).filter((p) => p.message.includes("voice"));
    expect(voices).toEqual([{ severity: "warning", levelId: "hall", objectId: "npc", message: 'The project doesn\'t have the voice of line l2 ("oh.ogg"). Fine if your game has the file.' }]);
  });
});
