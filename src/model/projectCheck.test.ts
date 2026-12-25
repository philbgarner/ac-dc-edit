import { describe, expect, it } from "vitest";
import { createLevel, createProject } from "./ops";
import type { Level, Link, PlacedObject } from "./types";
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
