import { describe, expect, it } from "vitest";
import { TRAP_TYPES } from "../traps/registry";
import { findPlace, HURTS, placeGroups, placeKey, recentPlace } from "./placeGroups";

const groups = placeGroups();
const all = groups.flatMap((g) => g.entries);

describe("placeGroups", () => {
  it("lists every type once", () => {
    const keys = all.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    const kinds = ["playerStart", "stairs", "decoration", "monster", "npc", "loot", "item"];
    const traps = TRAP_TYPES.filter((t) => !t.deprecated).map((t) => `trap:${t.id}`);
    expect([...keys].sort()).toEqual([...kinds, ...traps].sort());
  });
  it("keeps the 8 basics together, Door included", () => {
    expect(groups[0].entries.map((e) => e.label)).toEqual(["Player start", "Stairs", "Furniture", "Monster", "NPC", "Loot", "Item", "Door"]);
  });
  it("sorts traps by what they do", () => {
    const of = (id: string) => groups.find((g) => g.entries.some((e) => e.key === `trap:${id}`))?.id;
    expect(of("pressurePlate")).toBe("triggers");
    expect(of("spikes")).toBe("traps");
    expect(of("broadcast")).toBe("other");
    expect(groups.find((g) => g.id === "gates")!.entries.length).toBeGreaterThan(0);
  });
  it("HURTS names real types", () => {
    for (const id of HURTS) expect(TRAP_TYPES.some((t) => t.id === id), id).toBe(true);
  });
  it("keys", () => {
    expect(placeKey({ kind: "monster" })).toBe("monster");
    expect(placeKey({ kind: "trap", trapType: "pit" })).toBe("trap:pit");
  });
});

describe("findPlace", () => {
  const spikes = all.find((e) => e.key === "trap:spikes")!;
  it("finds by label, label matches first", () => {
    expect(findPlace(groups, " SPIKE ")[0]).toBe(spikes);
    const hits = findPlace(groups, "door");
    const labels = hits.map((e) => e.label.toLowerCase().includes("door"));
    expect(labels.indexOf(false) === -1 || labels.lastIndexOf(true) < labels.indexOf(false)).toBe(true);
  });
  it("finds by a word only the description has, and by two words", () => {
    const labels = new Set(all.flatMap((e) => e.label.toLowerCase().split(/\W+/)));
    const word = (spikes.description ?? "").toLowerCase().split(/\W+/).find((w) => w.length > 3 && ![...labels].some((l) => l.includes(w)))!;
    expect(findPlace(groups, word)).toContain(spikes);
    expect(findPlace(groups, `spike ${word}`)).toContain(spikes);
    expect(findPlace(groups, "spike zzzz")).toEqual([]);
  });
  it("a blank query finds nothing", () => expect(findPlace(groups, "  ")).toEqual([]));
});

describe("recentPlace", () => {
  it("keeps the order and skips unknown keys", () => {
    expect(recentPlace(groups, ["trap:spikes", "trap:gone", "monster"]).map((e) => e.key)).toEqual(["trap:spikes", "monster"]);
  });
});
