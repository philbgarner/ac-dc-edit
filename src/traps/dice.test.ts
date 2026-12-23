import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { diceRange, formatDice, isValidDice, parseDice, rollDice } from "./dice";

describe("parseDice", () => {
  it("parses common forms", () => {
    expect(parseDice("2d6")).toEqual({ count: 2, sides: 6, modifier: 0 });
    expect(parseDice("d8")).toEqual({ count: 1, sides: 8, modifier: 0 });
    expect(parseDice("1d4+1")).toEqual({ count: 1, sides: 4, modifier: 1 });
    expect(parseDice(" 3D6 - 2 ")).toEqual({ count: 3, sides: 6, modifier: -2 });
    expect(parseDice("5")).toEqual({ count: 0, sides: 0, modifier: 5 });
  });
  it("rejects junk", () => {
    for (const s of ["", "d", "2d", "0d6", "2x6", "2d6+", "abc", "2d0"]) expect(isValidDice(s)).toBe(false);
  });
  it("formats and ranges", () => {
    expect(formatDice(parseDice("2d6-1")!)).toBe("2d6-1");
    expect(diceRange("2d6")).toEqual([2, 12]);
    expect(diceRange("1d4+1")).toEqual([2, 5]);
  });
});

describe("rollDice", () => {
  it("stays within range and is deterministic per seed", () => {
    const a = makeRng(42), b = makeRng(42);
    for (let i = 0; i < 500; i++) {
      const r = rollDice("3d6+2", a);
      expect(r).toBeGreaterThanOrEqual(5);
      expect(r).toBeLessThanOrEqual(20);
      expect(rollDice("3d6+2", b)).toBe(r);
    }
  });
  it("invalid rolls 0 and never goes negative", () => {
    const rng = makeRng(1);
    expect(rollDice("nope", rng)).toBe(0);
    expect(rollDice("1d2-5", rng)).toBe(0);
  });
});
