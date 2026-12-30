import { describe, expect, it } from "vitest";
import { createLevel, createProject } from "./ops";
import { diceWithMean, emptyContainers, itemsHeld, levelLoot, meanDice, meanItemValue, removeLoot, setCoins, takeItems, MEAN_GEM } from "./levelLoot";
import { deriveValue } from "./items";
import { rollQuality, qualityValue } from "./quality";
import { rollDice, rollDie } from "../traps/dice";
import { gemValue } from "../traps/simulate";
import { seededRng } from "../llm/slots";
import { EditorStore } from "./store";
import type { ItemDef, Level, PlacedObject } from "./types";

const ITEMS: ItemDef[] = [
  { id: "key", name: "Coral key", sprite: "", kind: "key", valueTier: 1, slots: 1 },
  { id: "meat", name: "Crab meat", sprite: "", kind: "consumable", valueTier: 1, value: 3, slots: 1 },
  { id: "ring", name: "Ring", sprite: "", kind: "treasure", valueTier: 4, slots: 1 },
];
let next = 0;
const obj = (kind: PlacedObject["kind"], props: Record<string, unknown>, id = `o${next++}`): PlacedObject => ({ id, kind, x: 1, z: 1, facing: 0, props });
const urn = (gold = "3d6", more: Record<string, unknown> = {}, id?: string) => obj("loot", { type: "urn", gold, gems: "0", itemIds: [], items: "", ...more }, id);

function setup(objects: PlacedObject[]) {
  const level = createLevel("Ossuary", 8, 8);
  level.objects = objects;
  const project = createProject();
  project.levels = [level];
  project.items = structuredClone(ITEMS);
  return { project, level };
}
const coins = (level: Level) => level.objects.reduce((n, o) => n + (o.kind === "loot" ? meanDice(o.props.gold) : 0), 0);

describe("averages", () => {
  it("match what the game rolls", () => {
    const rng = seededRng(3);
    const mean = (roll: () => number, n = 40_000) => { let sum = 0; for (let i = 0; i < n; i++) sum += roll(); return sum / n; };
    expect(mean(() => rollDice("2d8+20", rng))).toBeCloseTo(meanDice("2d8+20"), 0);
    expect(Math.abs(mean(() => gemValue(rollDie(20, rng))) - MEAN_GEM)).toBeLessThan(5);
    for (const def of [ITEMS[1], ITEMS[2], { ...ITEMS[2], value: 40, variableQuality: true }]) {
      const got = mean(() => { const base = deriveValue(def, rng); return "variableQuality" in def ? qualityValue(base, rollQuality(3, rng)) : base; });
      expect(Math.abs(got - meanItemValue(def, 3))).toBeLessThan(Math.max(1, got * 0.02));
    }
  });
  it("read bad dice as 0, like the game", () => {
    expect([meanDice("lots"), meanDice(undefined), meanDice("0"), meanDice("5"), meanDice("1d4-9")]).toEqual([0, 0, 0, 5, 0]);
  });
  it("find dice of the same kind for another average", () => {
    expect([diceWithMean("3d6", 5.25), diceWithMean("3d6", 21), diceWithMean("3d6", 2), diceWithMean("3d6", 0.2), diceWithMean("20", 10)]).toEqual(["1d6+2", "6d6", "1d3", "0", "10"]);
    for (const text of ["3d6", "2d8+20", "1d4", "4d8+40", "0", "7"]) {
      for (const want of [1, 3.5, 12, 88, 900]) expect(Math.abs(meanDice(diceWithMean(text, want)) - want)).toBeLessThanOrEqual(0.5);
    }
  });
});

it("levelLoot counts containers, floor loot and drops by kind, and notices deleted items", () => {
  const { project, level } = setup([
    urn(), urn("0", { gems: "2" }), urn("1d4-9", { itemIds: ["ring", "gone"], items: "ring, odd bone" }),
    obj("item", { itemId: "", gold: 40 }), obj("item", { itemId: "meat" }), obj("item", { itemId: "meat" }),
    obj("monster", { type: "rat", dropItemIds: ["meat"] }), obj("monster", { type: "rat" }), obj("decoration", { type: "table" }),
  ]);
  const loot = levelLoot(project, level);
  expect(loot.groups).toEqual([
    { key: "loot:urn", label: "urn", count: 3, coins: 10.5, gems: 2 * MEAN_GEM, items: 1005, held: [{ key: "id:ring", name: "Ring", count: 2, worth: 1000 }, { key: "name:odd bone", name: "odd bone", count: 1, worth: 5 }, { key: "id:gone", name: "deleted item", count: 1, worth: 0 }] },
    { key: "coins", label: "coins on the floor", count: 1, coins: 40, gems: 0, items: 0, held: [] },
    { key: "item:meat", label: "Crab meat (floor)", count: 2, coins: 0, gems: 0, items: 6, held: [{ key: "id:meat", name: "Crab meat", count: 2, worth: 6 }] },
    { key: "drops", label: "dropped when slain or broken", count: 1, coins: 0, gems: 0, items: 3, held: [{ key: "id:meat", name: "Crab meat", count: 1, worth: 3 }] },
  ]);
  expect([loot.coins, loot.gems, loot.items, loot.total, loot.missing]).toEqual([50.5, 389, 1014, 1453.5, 1]);
});

describe("tools", () => {
  it("setCoins comes out close however many small piles there are, and keeps their proportions", () => {
    const { level } = setup([...Array.from({ length: 80 }, () => urn()), urn("30d6")]);
    for (const target of [200, 473, 5000]) {
      setCoins(level, null, target);
      expect(Math.abs(coins(level) - target)).toBeLessThanOrEqual(1);
      expect(meanDice(level.objects[80].props.gold)).toBeGreaterThan(5 * meanDice(level.objects[0].props.gold));
    }
    setCoins(level, null, 0);
    expect(coins(level)).toBe(0);
    setCoins(level, null, 810);
    expect(coins(level)).toBe(810);
    expect(level.objects.every((o) => o.props.gold === "10")).toBe(true);
  });
  it("setCoins changes only the kind chosen, and leaves an empty container empty", () => {
    const { level } = setup([urn("10"), urn("0"), obj("loot", { type: "chest", gold: "50" }), obj("item", { itemId: "", gold: 40 })]);
    expect(setCoins(level, "loot:urn", 30)).toBe(1);
    expect(level.objects.map((o) => o.props.gold)).toEqual(["30", "0", "50", 40]);
    expect(setCoins(level, "coins", 20)).toBe(1);
    expect(level.objects[3].props.gold).toBe(20);
  });
  it("emptyContainers counts those already empty and never touches one with items", () => {
    const { level } = setup([...Array.from({ length: 8 }, () => urn("3d6", { gems: "1" })), urn("0"), urn("3d6", { itemIds: ["ring"] })]);
    expect(emptyContainers(level, null, 50, seededRng(1))).toBe(4);
    expect(level.objects.filter((o) => o.props.gold === "0" && o.props.gems === "0")).toHaveLength(5);
    expect(emptyContainers(level, null, 50, seededRng(1))).toBe(0);
    expect(emptyContainers(level, null, 100, seededRng(1))).toBe(4);
    expect(level.objects[9].props.gold).toBe("3d6");
  });
  it("removeLoot leaves keys, linked things, containers with items and everything that isn't loot", () => {
    const { project, level } = setup([
      ...Array.from({ length: 6 }, () => urn()), urn("3d6", {}, "linked"), urn("3d6", { itemIds: ["ring"] }, "ring"), obj("item", { itemId: "key" }, "key"),
      obj("item", { itemId: "meat" }), obj("monster", { type: "rat", dropItemIds: ["meat"] }, "rat"),
    ]);
    level.links = [{ id: "l", from: "rat", to: "linked", action: "activate", event: "any" }];
    expect(removeLoot(project, level, "loot:urn", 50, seededRng(1))).toBe(3);
    expect(level.objects).toHaveLength(8);
    removeLoot(project, level, null, 100, seededRng(1));
    expect(level.objects.map((o) => o.id)).toEqual(["linked", "ring", "key", "rat"]);
  });
  it("takeItems takes one or all of an item from wherever it is, the last placed first, and leaves the holders", () => {
    const { project, level } = setup([
      urn("3d6", { itemIds: ["ring", "meat"], items: "ring, odd bone" }, "a"), urn("0", { itemIds: ["ring", "gone"] }, "b"),
      obj("item", { itemId: "ring" }, "floor"), obj("monster", { type: "rat", dropItemIds: ["ring"] }, "rat"),
    ]);
    level.links = [{ id: "l", from: "floor", to: "a", action: "activate", event: "any" }];
    const count = (scope: string | null = null) => itemsHeld(levelLoot(project, level), scope).find((h) => h.key === "id:ring")?.count ?? 0;
    expect([count(), count("loot:urn")]).toEqual([5, 3]);
    expect(takeItems(project, level, "loot:urn", "id:ring", 1).map((o) => o.id)).toEqual(["b"]);
    expect([count(), count("loot:urn")]).toEqual([4, 2]);
    expect(takeItems(project, level, null, "id:ring", 99)).toHaveLength(4);
    expect(count()).toBe(0);
    expect(takeItems(project, level, null, "id:gone", 1)).toHaveLength(1);
    expect(takeItems(project, level, null, "name:odd bone", 1)).toHaveLength(1);
    expect(level.objects.map((o) => o.id)).toEqual(["a", "b", "rat"]);
    expect(level.links).toEqual([]);
    expect(level.objects[0].props).toMatchObject({ gold: "3d6", itemIds: ["meat"], items: "" });
  });
  it("taking a linked item off the floor comes back whole with undo", () => {
    const { project, level } = setup([urn("0", {}, "a"), obj("item", { itemId: "ring" }, "floor")]);
    level.links = [{ id: "l", from: "floor", to: "a", action: "activate", event: "any" }];
    const store = new EditorStore();
    store.replaceProject(project);
    store.editLoot("take", level.id, (l) => takeItems(store.project, l, null, "id:ring", 1).length);
    expect([store.level.objects.length, store.level.links.length]).toEqual([1, 0]);
    store.undo();
    expect([store.level.objects.length, store.level.links.length]).toEqual([2, 1]);
  });
  it("editLoot changes a level that isn't open as one undo step, and stores nothing when nothing changed", () => {
    const { project, level } = setup([urn(), urn()]);
    const other = createLevel("Other", 8, 8);
    other.objects = [urn("10")];
    project.levels.push(other);
    const store = new EditorStore();
    store.replaceProject(project);
    store.setActiveLevel(level.id);
    expect(store.editLoot("x", other.id, () => 0)).toBe(0);
    expect(store.editLoot("halve", other.id, (l) => setCoins(l, null, 5))).toBe(1);
    expect(store.levelById(other.id)!.objects[0].props.gold).toBe("5");
    store.undo();
    expect(store.levelById(other.id)!.objects[0].props.gold).toBe("10");
    store.redo();
    expect(store.levelById(other.id)!.objects[0].props.gold).toBe("5");
  });
});
