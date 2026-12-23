import { describe, expect, it } from "vitest";
import { ATTACK_RUSH, ATTACK_TOTAL_MS, attackRushAt, lungeAt, rushPeak, screenRight, spriteFacing, swayAt, swayFlip, SWAY_DEFAULTS } from "./idleSway";

const CYCLE_MS = SWAY_DEFAULTS.hold[1] * SWAY_DEFAULTS.hops * 2 + 1000; // generous upper bound on one full cycle

describe("swayAt", () => {
  it("never strays past ±hops·hop/2, for many seeds and times", () => {
    const bound = (SWAY_DEFAULTS.hops * SWAY_DEFAULTS.hop) / 2;
    for (let seed = 0; seed < 20; seed++) {
      for (let t = 0; t < CYCLE_MS * 2; t += 137) {
        const { x } = swayAt(t, seed);
        expect(Math.abs(x)).toBeLessThanOrEqual(bound + 1e-9);
      }
    }
  });

  it("step style only takes values on the hop grid, and changes at most once per hold", () => {
    const { hop, hops } = SWAY_DEFAULTS;
    const center = (hops * hop) / 2;
    const grid = Array.from({ length: hops + 1 }, (_, k) => k * hop - center);
    const onGrid = (x: number) => grid.some((g) => Math.abs(g - x) < 1e-9);

    let prev = swayAt(0, 7).x;
    expect(onGrid(prev)).toBe(true);
    let changes = 0;
    const stepMs = 10;
    for (let t = stepMs; t < CYCLE_MS * 2; t += stepMs) {
      const { x } = swayAt(t, 7);
      expect(onGrid(x)).toBe(true);
      if (Math.abs(x - prev) > 1e-9) changes++;
      prev = x;
    }
    // Over two generous cycles there should be some hops, but nowhere near one per sample.
    expect(changes).toBeGreaterThan(0);
    expect(changes).toBeLessThan((CYCLE_MS * 2) / stepMs / 4);
  });

  it("dir flips exactly at the ends of the run, before the first hop back", () => {
    const stepMs = 5;
    let prevDir = swayAt(0, 3).dir;
    let prevX = swayAt(0, 3).x;
    const { hop, hops } = SWAY_DEFAULTS;
    const center = (hops * hop) / 2;
    for (let t = stepMs; t < CYCLE_MS * 2; t += stepMs) {
      const { x, dir } = swayAt(t, 3);
      if (dir !== prevDir) {
        // The flip itself must land exactly on a far-end hold (x at +center or -center),
        // not mid-hop, and the position must not have moved yet from the previous sample's hop.
        expect(Math.abs(Math.abs(x) - center) < 1e-9 || Math.abs(x - prevX) < 1e-9).toBe(true);
      }
      prevDir = dir;
      prevX = x;
    }
  });

  it("is deterministic for the same seed and t", () => {
    for (const t of [0, 123, 4567, 999999]) {
      expect(swayAt(t, 42)).toEqual(swayAt(t, 42));
    }
  });

  it("different seeds aren't in lockstep", () => {
    const xsA: number[] = [];
    const xsB: number[] = [];
    for (let t = 0; t < CYCLE_MS; t += 97) {
      xsA.push(swayAt(t, 1).x);
      xsB.push(swayAt(t, 2).x);
    }
    expect(xsA).not.toEqual(xsB);
  });

  it("smooth style is continuous (no jumps)", () => {
    let prev = swayAt(0, 11, { style: "smooth" }).x;
    const stepMs = 5;
    for (let t = stepMs; t < CYCLE_MS * 2; t += stepMs) {
      const { x } = swayAt(t, 11, { style: "smooth" });
      expect(Math.abs(x - prev)).toBeLessThan(0.01); // small step, no snap
      prev = x;
    }
  });
});

describe("screenRight", () => {
  it("matches atomic-core's yaw convention for the four cardinal yaws", () => {
    // facing North (yaw 0, looking toward -z): right hand points east (+x).
    expect(screenRight(0).x).toBeCloseTo(1, 9);
    expect(screenRight(0).z).toBeCloseTo(0, 9);
    // facing East (yaw -PI/2, looking toward +x): right hand points south (+z).
    expect(screenRight(-Math.PI / 2).x).toBeCloseTo(0, 9);
    expect(screenRight(-Math.PI / 2).z).toBeCloseTo(1, 9);
    // facing South (yaw -PI, looking toward +z): right hand points west (-x).
    expect(screenRight(-Math.PI).x).toBeCloseTo(-1, 9);
    expect(screenRight(-Math.PI).z).toBeCloseTo(0, 9);
    // facing West (yaw -3PI/2, looking toward -x): right hand points north (-z).
    expect(screenRight((-3 * Math.PI) / 2).x).toBeCloseTo(0, 9);
    expect(screenRight((-3 * Math.PI) / 2).z).toBeCloseTo(-1, 9);
  });
});

describe("spriteFacing", () => {
  it("defaults to right with no attribute and no override", () => {
    expect(spriteFacing(undefined)).toBe("right");
    expect(spriteFacing({})).toBe("right");
  });

  it("uses the sprite attribute when the override is auto", () => {
    expect(spriteFacing({ facing: "left" }, "auto")).toBe("left");
    expect(spriteFacing({ facing: "right" }, "auto")).toBe("right");
  });

  it("the override wins over the attribute", () => {
    expect(spriteFacing({ facing: "left" }, "right")).toBe("right");
    expect(spriteFacing({ facing: "right" }, "left")).toBe("left");
  });
});

describe("flip truth table: motion direction x art facing -> flipX", () => {
  const flip = (dir: 1 | -1, art: "left" | "right") => swayFlip(dir, art, "auto");

  it("never flips when Art faces is set to left or right, whichever way it moves", () => {
    for (const dir of [1, -1] as const) {
      expect(swayFlip(dir, "left", "left")).toBe(false);
      expect(swayFlip(dir, "right", "right")).toBe(false);
    }
  });

  it("defaults to auto", () => {
    expect(swayFlip(-1, "right")).toBe(true);
  });

  it("flips only when moving the opposite way the art already faces", () => {
    expect(flip(1, "right")).toBe(false); // moving right, art faces right: no flip
    expect(flip(1, "left")).toBe(true); // moving right, art faces left: flip
    expect(flip(-1, "right")).toBe(true); // moving left, art faces right: flip
    expect(flip(-1, "left")).toBe(false); // moving left, art faces left: no flip
  });
});

describe("lungeAt", () => {
  it("is 0 at the start and end of its window, with no discontinuity handing back", () => {
    expect(lungeAt(0, 1)).toBe(0);
    expect(lungeAt(250, 1)).toBe(0);
    expect(lungeAt(300, 1)).toBe(0);
    expect(lungeAt(-5, 1)).toBe(0);
  });

  it("eases toward the target and back inside the window, peaking in the middle", () => {
    const early = lungeAt(40, 1);
    const mid = lungeAt(125, 1);
    const late = lungeAt(210, 1);
    expect(mid).toBeGreaterThan(early);
    expect(mid).toBeGreaterThan(late);
    expect(mid).toBeCloseTo(0.2, 5); // default distance, peak at the midpoint
  });

  it("is deterministic and ignores seed (parity with swayAt's shape only)", () => {
    expect(lungeAt(100, 1)).toBe(lungeAt(100, 999));
  });
});

describe("attack rush", () => {
  it("rushPeak clamps dist - 0.3 into 0..0.7", () => {
    expect(rushPeak(1)).toBeCloseTo(0.7);
    expect(rushPeak(0.5)).toBeCloseTo(0.2);
    expect(rushPeak(0.3)).toBe(0);
    expect(rushPeak(0)).toBe(0);
    expect(rushPeak(6)).toBe(0.7);
    expect(rushPeak(NaN)).toBe(0);
  });

  it("keeps a camera gap of at least 0.3 cell", () => {
    for (let d = 0.3; d < 10; d += 0.05) expect(d - rushPeak(d)).toBeGreaterThanOrEqual(0.3 - 1e-9);
  });

  it("is 0 outside the sequence and during the hold, peaks at the rush/return boundary", () => {
    const peak = 0.7;
    expect(attackRushAt(0, peak)).toBe(0);
    expect(attackRushAt(-5, peak)).toBe(0);
    expect(attackRushAt(ATTACK_TOTAL_MS, peak)).toBe(0);
    expect(attackRushAt(ATTACK_TOTAL_MS + 50, peak)).toBe(0);
    expect(attackRushAt(ATTACK_RUSH.rushMs, peak)).toBeCloseTo(peak);
    for (let t = ATTACK_RUSH.rushMs + ATTACK_RUSH.returnMs; t < ATTACK_TOTAL_MS; t += 10) expect(attackRushAt(t, peak)).toBeCloseTo(0);
    expect(attackRushAt(50, 0)).toBe(0);
  });

  it("rises monotonically then falls, never exceeding the peak", () => {
    const peak = 0.5;
    let prev = 0;
    for (let t = 1; t <= ATTACK_RUSH.rushMs; t++) {
      const v = attackRushAt(t, peak);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(v).toBeLessThanOrEqual(peak + 1e-12);
      prev = v;
    }
    for (let t = ATTACK_RUSH.rushMs + 1; t <= ATTACK_TOTAL_MS; t++) {
      const v = attackRushAt(t, peak);
      expect(v).toBeLessThanOrEqual(prev + 1e-12);
      expect(v).toBeGreaterThanOrEqual(0);
      prev = v;
    }
  });
});
