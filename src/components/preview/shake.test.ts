import { describe, expect, it } from "vitest";
import { shakeFor, STRONG_SHAKE_DAMAGE } from "./shake";

describe("shakeFor", () => {
  it("10+ damage in one strike, or a lethal hit, gives the strong shake", () => {
    expect(STRONG_SHAKE_DAMAGE).toBe(10);
    for (const n of [10, 14, 40]) expect(shakeFor(n)).toEqual({ ms: 450, amplitudePx: 10 });
    expect(shakeFor(2, true)).toEqual({ ms: 450, amplitudePx: 10 });
  });

  it("scales from a light tap at 1 to a firm jolt at 9", () => {
    expect(shakeFor(1)).toEqual({ ms: 150, amplitudePx: 2 });
    expect(shakeFor(9)).toEqual({ ms: 260, amplitudePx: 5 });
    expect(shakeFor(0)).toEqual(shakeFor(1));
  });

  it("grows with damage and stays below strong under 10", () => {
    const amps = [1, 3, 5, 7, 9].map((n) => shakeFor(n).amplitudePx);
    for (let i = 1; i < amps.length; i++) expect(amps[i]).toBeGreaterThan(amps[i - 1]);
    expect(shakeFor(9).amplitudePx).toBeLessThan(shakeFor(10).amplitudePx);
  });
});
