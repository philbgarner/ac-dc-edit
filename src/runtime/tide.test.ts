import { describe, expect, it } from "vitest";
import { hasTide, tideAt, tideTokenOf } from "./tide";

const sea = (props: Record<string, unknown> = {}) =>
  ({ id: "sea", kind: "trap" as const, trapType: "sea", props: { tide: true, lowHeight: -2, lowTurns: 10, risingTurns: 4, highTurns: 6, fallingTurns: 8, ...props } });
/** High water at floor height 1. */
const at = (turn: number, props = {}) => tideAt(sea(props), turn, 7, -100);

describe("tideAt", () => {
  it("goes low, rising, high, falling and round again, by the turn alone", () => {
    const phases = Array.from({ length: 29 }, (_, t) => at(t)!.phase);
    expect(phases).toEqual([
      ...Array(10).fill("low"), ...Array(4).fill("rising"), ...Array(6).fill("high"), ...Array(8).fill("falling"), "low",
    ]);
    expect(at(28 * 1000 + 12)).toEqual(at(12));
  });

  it("moves the surface between low and high water, slowly at both ends, and never jumps", () => {
    expect(at(0)).toMatchObject({ part: 0, surface: -14, turnsLeft: 10 });
    expect([11, 13].map((t) => at(t)!.surface)).toEqual([-11, 4]);
    expect(at(12)!.part).toBeCloseTo(0.5);
    expect(at(14)).toMatchObject({ phase: "high", part: 1, surface: 7, turnsLeft: 6 });
    const long = Array.from({ length: 1000 }, (_, t) => at(t, { lowTurns: 1, risingTurns: 499, highTurns: 1, fallingTurns: 499 })!.surface);
    for (let t = 1; t < long.length; t++) expect(Math.abs(long[t] - long[t - 1])).toBeLessThanOrEqual(1);
  });

  it("starts where Tide starts says", () => {
    expect(at(0, { tideStart: "high" })).toMatchObject({ phase: "high", turnsLeft: 6 });
    expect(at(6, { tideStart: "high" })!.phase).toBe("falling");
    expect(at(0, { tideStart: "nonsense" })!.phase).toBe("low");
  });

  it("cleans bad settings: missing ones get the defaults, and low water is no higher than high water", () => {
    expect(tideAt({ ...sea(), props: { tide: true } }, 479, 7, -100)).toMatchObject({ phase: "low", surface: -14, turnsLeft: 1, token: "tide" });
    expect(at(0, { lowHeight: 9 })!.surface).toBe(7);
    expect(at(0, { lowHeight: -1e9 })!.surface).toBe(-700);
    expect(at(0, { lowTurns: 0, risingTurns: NaN })).toMatchObject({ phase: "low", turnsLeft: 1 });
  });

  it("is only for a Sea with Tide on", () => {
    expect(hasTide(sea({ tide: undefined }))).toBe(false);
    expect(at(0, { tide: false })).toBeNull();
    expect(tideAt({ ...sea(), trapType: "drain" }, 0, 7, -100)).toBeNull();
  });
});

describe("tideTokenOf", () => {
  it("is trimmed, \"tide\" when missing, and none when blank or without a tide", () => {
    expect(tideTokenOf(sea())).toBe("tide");
    expect(tideTokenOf(sea({ tideToken: " moon " }))).toBe("moon");
    expect(tideTokenOf(sea({ tideToken: "  " }))).toBeNull();
    expect(tideTokenOf(sea({ tide: false }))).toBeNull();
  });
});
