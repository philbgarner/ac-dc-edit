import { describe, expect, it } from "vitest";
import { DAMAGE_TYPES, damageTypeList, damageTypeOf, isDamageType, PICKABLE_DAMAGE_TYPES } from "./damage";

describe("damage types", () => {
  it("is one fixed list", () => {
    expect(DAMAGE_TYPES).toEqual(["piercing", "slashing", "bludgeoning", "poison", "fire", "cold", "acid", "lightning", "magic", "drowning"]);
  });

  it("damageTypeOf trims and lowercases a saved word, else falls back", () => {
    expect(damageTypeOf(" Fire ", "magic")).toBe("fire");
    for (const bad of ["water", 5, undefined]) expect(damageTypeOf(bad, "magic")).toBe("magic");
  });

  it("isDamageType is exact", () => {
    expect(isDamageType("fire")).toBe(true);
    expect(isDamageType("Fire")).toBe(false);
  });

  it("the pickers don't offer drowning", () => {
    expect(PICKABLE_DAMAGE_TYPES).toEqual(DAMAGE_TYPES.filter((t) => t !== "drowning"));
    expect(PICKABLE_DAMAGE_TYPES).not.toContain("drowning");
  });
});

describe("damageTypeList", () => {
  it("gives [] for anything that isn't an array", () => {
    for (const v of [undefined, null, "fire", 3, { fire: true }]) expect(damageTypeList(v)).toEqual([]);
  });

  it("cleans, drops unknowns and repeats, and keeps DAMAGE_TYPES order", () => {
    expect(damageTypeList([" Fire ", "COLD", "fire", "water", 3])).toEqual(["fire", "cold"]);
  });
});
