import { describe, expect, it } from "vitest";
import { BOUNCE_PEAK, TOSS_PEAK, tossAt } from "./toss";

const from = { x: 5.5, z: 5.5 };
const to = { x: 5.2, z: 5.6 };

describe("tossAt", () => {
  it("starts at the source, raised, and ends on the floor at the landing spot", () => {
    expect(tossAt(0, from, to, 0.25)).toEqual({ x: 5.5, z: 5.5, y: 0.25 });
    expect(tossAt(1, from, to)).toEqual({ x: 5.2, z: 5.6, y: 0 });
    expect(tossAt(-1, from, to)).toEqual(tossAt(0, from, to));
    expect(tossAt(2, from, to)).toEqual(tossAt(1, from, to));
  });

  it("arcs above its start and then bounces once, lower", () => {
    const ys = Array.from({ length: 101 }, (_, i) => tossAt(i / 100, from, to, 0).y);
    const arc = Math.max(...ys.slice(0, 80));
    const bounce = Math.max(...ys.slice(81));
    expect(arc).toBeCloseTo(TOSS_PEAK, 2);
    expect(bounce).toBeCloseTo(BOUNCE_PEAK, 2);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  });
});
