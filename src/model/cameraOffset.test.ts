import { describe, expect, it } from "vitest";
import { cameraOffsetWorld, clampCameraOffset, eyeFromOffset, MAX_OFFSET_Y_CELLS, MIN_OFFSET_Y_CELLS, offsetToTenths, tenthsToOffset } from "./cameraOffset";

describe("clampCameraOffset", () => {
  it("leaves 0,0,0 alone", () => {
    expect(clampCameraOffset({ x: 0, y: 0, z: 0 })).toEqual({ x: 0, y: 0, z: 0 });
  });
  it("clamps right and back to -10..10", () => {
    expect(clampCameraOffset({ x: 50, y: 0, z: -50 })).toEqual({ x: 10, y: 0, z: -10 });
    expect(clampCameraOffset({ x: -50, y: 0, z: 50 })).toEqual({ x: -10, y: 0, z: 10 });
  });
  it("clamps y so the eye stays within 0.1..10 cells", () => {
    expect(clampCameraOffset({ x: 0, y: -9, z: 0 }).y).toBeCloseTo(-0.5);
    expect(clampCameraOffset({ x: 0, y: 99, z: 0 }).y).toBeCloseTo(9.3);
    expect(MIN_OFFSET_Y_CELLS).toBeCloseTo(-0.5);
    expect(MAX_OFFSET_Y_CELLS).toBeCloseTo(9.3);
    expect(0.66 + MIN_OFFSET_Y_CELLS).toBeGreaterThanOrEqual(0.1);
    expect(0.66 + MAX_OFFSET_Y_CELLS).toBeLessThanOrEqual(10);
  });
  it("turns NaN, Infinity and non-numbers into 0", () => {
    for (const bad of [NaN, Infinity, -Infinity, "x", null, undefined, {}]) {
      expect(clampCameraOffset({ x: bad, y: bad, z: bad })).toEqual({ x: 0, y: 0, z: 0 });
    }
  });
  it("rounds to tenths and never returns -0", () => {
    expect(clampCameraOffset({ x: 0.26, y: 0.34, z: 0.04 })).toEqual({ x: 0.3, y: 0.3, z: 0 });
    expect(Object.is(clampCameraOffset({ x: -0.04, y: -0.04, z: -0.04 }).x, 0)).toBe(true);
  });
});

describe("eyeFromOffset", () => {
  it("gives the default eye for 0,0,0", () => {
    expect(eyeFromOffset({ x: 0, y: 0, z: 0 })).toEqual({ height: 0.66, back: 0.5, side: 0 });
  });
  it("adds the offset", () => {
    expect(eyeFromOffset({ x: 0.2, y: 0.3, z: -0.5 })).toEqual({ height: 0.96, back: 0, side: 0.2 });
  });
});

describe("cameraOffsetWorld", () => {
  it("multiplies by the tile size", () => {
    const w = cameraOffsetWorld({ x: 0.1, y: 0.3, z: 0.5 }, 3);
    expect(w.x).toBeCloseTo(0.3);
    expect(w.y).toBeCloseTo(0.9);
    expect(w.z).toBeCloseTo(1.5);
  });
});

describe("panel conversion", () => {
  it("tenths in, cells out", () => {
    expect(offsetToTenths(0.3)).toBe(3);
    expect(offsetToTenths(undefined)).toBe(0);
    expect(offsetToTenths(NaN)).toBe(0);
    expect(tenthsToOffset(-4)).toBe(-0.4);
    expect(Object.is(tenthsToOffset(-0), 0)).toBe(true);
  });
});
