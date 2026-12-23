import { describe, expect, it } from "vitest";
import type { ItemDef, ItemGear } from "./types";
import { activeGear, equipSlotOf, gearText, gearTotals, normaliseGear, resistHit, staleEquipped, type GearEntry } from "./gear";

const def = (id: string, gear?: ItemGear): ItemDef => ({ id, name: id, sprite: "", kind: "treasure", valueTier: 0, slots: 1, ...(gear ? { gear } : {}) });
const byId = new Map(
  [
    def("sword", { slot: "weapon", damageType: "fire", attackBonus: 2, damageBonus: 3 }),
    def("axe", { slot: "weapon", damageType: "cold" }),
    def("cloak", { slot: "worn", resist: "fire", acBonus: 2 }),
    def("charm", { slot: "carried", resist: "fire", attackBonus: 1 }),
    def("ring", { slot: "carried", resist: "cold", acBonus: -1 }),
    def("rock"),
  ].map((d) => [d.id, d]),
);
const entry = (uid: string, defId: string | null, equipped?: boolean, kind = "treasure"): GearEntry => ({ uid, defId, kind, ...(equipped ? { equipped } : {}) });

describe("normaliseGear", () => {
  it("needs an object with a known slot", () => {
    for (const bad of [undefined, null, 3, "weapon", [], [{ slot: "weapon" }], {}, { slot: "head" }]) expect(normaliseGear(bad)).toBeUndefined();
    expect(normaliseGear({ slot: "worn" })).toEqual({ slot: "worn" });
  });

  it("cleans types and bonuses", () => {
    expect(normaliseGear({ slot: "weapon", damageType: " Fire ", resist: "goo" })).toEqual({ slot: "weapon", damageType: "fire" });
    expect(normaliseGear({ slot: "worn", damageType: "fire" })).toEqual({ slot: "worn" });
    expect(normaliseGear({ slot: "carried", damageType: "fire" })).toEqual({ slot: "carried" });
    expect(normaliseGear({ slot: "worn", attackBonus: 12, damageBonus: -12, acBonus: 1.6 })).toEqual({ slot: "worn", attackBonus: 9, damageBonus: -9, acBonus: 2 });
    expect(normaliseGear({ slot: "worn", attackBonus: 0, damageBonus: NaN, acBonus: "3" })).toEqual({ slot: "worn" });
  });

  it("writes its keys in a fixed order", () => {
    const a = normaliseGear({ slot: "weapon", damageType: "fire", resist: "cold", attackBonus: 1, acBonus: 2 });
    const b = normaliseGear({ acBonus: 2, attackBonus: 1, resist: "cold", damageType: "fire", slot: "weapon" });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("equipSlotOf", () => {
  it("is the slot for weapons and worn items only", () => {
    expect(equipSlotOf("treasure", { slot: "weapon" })).toBe("weapon");
    expect(equipSlotOf("junk", { slot: "worn" })).toBe("worn");
    expect(equipSlotOf("key", { slot: "carried" })).toBeNull();
    expect(equipSlotOf("consumable", { slot: "weapon" })).toBeNull();
    expect(equipSlotOf("treasure", undefined)).toBeNull();
  });
});

describe("gearTotals", () => {
  const base = { damageType: "slashing", resists: [], attackBonus: 0, damageBonus: 0, acBonus: 0 };

  it("is the base with nothing in use", () => {
    expect(gearTotals([], byId, "slashing")).toEqual(base);
    expect(gearTotals([entry("a", "sword"), entry("b", "cloak"), entry("c", "rock", true)], byId, "slashing")).toEqual(base);
  });

  it("adds up an equipped weapon and worn item, ignoring a second weapon", () => {
    expect(gearTotals([entry("a", "sword", true), entry("b", "cloak", true), entry("c", "axe", true)], byId, "slashing"))
      .toEqual({ damageType: "fire", resists: ["fire"], attackBonus: 2, damageBonus: 3, acBonus: 2 });
  });

  it("counts each carried catalogue item once, and a resisted type once", () => {
    const t = gearTotals([entry("a", "charm"), entry("b", "charm"), entry("c", "ring"), entry("d", "cloak", true)], byId, "piercing");
    expect(t).toEqual({ damageType: "piercing", resists: ["fire", "cold"], attackBonus: 1, damageBonus: 0, acBonus: 1 });
    expect(activeGear([entry("a", "charm"), entry("b", "charm")], byId)).toHaveLength(1);
  });

  it("ignores consumables, unknown and missing catalogue ids", () => {
    expect(gearTotals([entry("a", "charm", false, "consumable"), entry("b", "nope"), entry("c", null)], byId, "slashing")).toEqual(base);
  });
});

describe("staleEquipped", () => {
  it("lists what shouldn't be equipped", () => {
    const list = [entry("a", "nope", true), entry("b", "charm", true), entry("c", "sword", true), entry("d", "axe", true), entry("e", "cloak", true)];
    expect(staleEquipped(list, byId)).toEqual(["a", "b", "d"]);
    expect(staleEquipped([entry("c", "sword", true), entry("e", "cloak", true)], byId)).toEqual([]);
  });
});

describe("resistHit", () => {
  it("halves a resisted type, rounded down, at least 1", () => {
    expect(resistHit({ amount: 7, type: "fire" }, ["fire"])).toEqual({ amount: 3, resisted: 4 });
    expect(resistHit({ amount: 2, type: "fire" }, ["fire"])).toEqual({ amount: 1, resisted: 1 });
    expect(resistHit({ amount: 1, type: "fire" }, ["fire"])).toEqual({ amount: 1, resisted: 0 });
    expect(resistHit({ amount: 0, type: "fire" }, ["fire"])).toEqual({ amount: 0, resisted: 0 });
    expect(resistHit({ amount: 7, type: "cold" }, ["fire"])).toEqual({ amount: 7, resisted: 0 });
  });
});

describe("gearText", () => {
  it("shows only what applies", () => {
    expect(gearText(gearTotals([], byId, "slashing"))).toBe("slashing");
    expect(gearText({ damageType: "fire", resists: ["cold", "acid"], attackBonus: 1, damageBonus: 2, acBonus: -1 }))
      .toBe("fire · resists cold, acid · +1 to hit · +2 damage · -1 AC");
  });
});
