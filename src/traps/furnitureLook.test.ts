import { describe, expect, it } from "vitest";
import { furnitureLook, furnitureStage, lowHpThresholdOf } from "./furnitureLook";

const fs = (hp: number, maxHp = 4, destroyed = false) => ({ hp, maxHp, destroyed });
const all = { damagedSprite: "dmg", lowHpSprite: "low", destroyedSprite: "rub" };

describe("lowHpThresholdOf", () => {
  it("defaults to 0.5 and clamps to 0.01..0.99", () => {
    expect(lowHpThresholdOf({})).toBe(0.5);
    expect(lowHpThresholdOf({ lowHpThreshold: 0.25 })).toBe(0.25);
    expect(lowHpThresholdOf({ lowHpThreshold: 0 })).toBe(0.01);
    expect(lowHpThresholdOf({ lowHpThreshold: -3 })).toBe(0.01);
    expect(lowHpThresholdOf({ lowHpThreshold: 1 })).toBe(0.99);
    expect(lowHpThresholdOf({ lowHpThreshold: 50 })).toBe(0.99);
  });
  it("falls back to 0.5 for garbage", () => {
    for (const v of ["0.2", null, NaN, Infinity, {}, [], true]) expect(lowHpThresholdOf({ lowHpThreshold: v })).toBe(0.5);
  });
});

describe("furnitureLook", () => {
  it("orders destroyed, low HP, damaged, normal", () => {
    expect(furnitureLook(all, fs(0, 4, true))).toEqual({ stage: "destroyed", sprite: "rub" });
    expect(furnitureLook(all, fs(2))).toEqual({ stage: "lowHp", sprite: "low" });
    expect(furnitureLook(all, fs(3))).toEqual({ stage: "damaged", sprite: "dmg" });
    expect(furnitureLook(all, fs(4))).toEqual({ stage: "normal", sprite: "" });
  });
  it("the boundary hp == threshold * maxHp is low, and nothing is rounded", () => {
    expect(furnitureStage({ lowHpSprite: "low", lowHpThreshold: 0.25 }, fs(1))).toBe("lowHp");
    expect(furnitureStage({ lowHpSprite: "low" }, fs(1, 3))).toBe("lowHp");
    expect(furnitureStage({ lowHpSprite: "low" }, fs(2, 3))).toBe("damaged");
  });
  it("a low sprite alone looks normal above the threshold, and replaces the damaged one when both are set", () => {
    expect(furnitureLook({ lowHpSprite: "low" }, fs(3))).toEqual({ stage: "damaged", sprite: "" });
    expect(furnitureLook({ lowHpSprite: "low" }, fs(2)).sprite).toBe("low");
    expect(furnitureLook({ lowHpSprite: "low", damagedSprite: "dmg" }, fs(1)).sprite).toBe("low");
  });
  it("reports the stage with no sprites authored (low HP needs its sprite)", () => {
    expect(furnitureLook({}, fs(1))).toEqual({ stage: "damaged", sprite: "" });
    expect(furnitureLook({}, fs(4))).toEqual({ stage: "normal", sprite: "" });
    expect(furnitureLook({ lowHpSprite: null }, fs(1)).stage).toBe("damaged");
    expect(furnitureLook({}, fs(0, 4, true))).toEqual({ stage: "destroyed", sprite: null });
    expect(furnitureLook({ destroyedSprite: null }, fs(0, 4, true)).sprite).toBeNull();
  });
  it("a 1 HP piece never shows the low look, and the threshold applies", () => {
    expect(furnitureStage({ lowHpSprite: "low", lowHpThreshold: 0.99 }, fs(1, 1))).toBe("normal");
    expect(furnitureStage({ lowHpSprite: "low", lowHpThreshold: 0.9 }, fs(3))).toBe("lowHp");
    expect(furnitureStage({ lowHpSprite: "low", lowHpThreshold: "bad" }, fs(2))).toBe("lowHp");
  });
});
