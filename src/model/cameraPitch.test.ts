import { describe, expect, it } from "vitest";
import {
  clampLookLimit, clampPitch, DEFAULT_CAMERA_PITCH, DEFAULT_LOOK_DOWN, DEFAULT_LOOK_UP, dragPitchDelta, isLookDrag,
  keyPitchStep, pitchLimits, restingPitch,
} from "./cameraPitch";
import { DEFAULT_GRAPHICS } from "./ops";

describe("pitch limits", () => {
  it("defaults to 45 up and 60 down", () => {
    expect(pitchLimits({})).toEqual({ min: -45, max: 60 });
    expect(pitchLimits(DEFAULT_GRAPHICS)).toEqual({ min: -45, max: 60 });
  });

  it("widens to include Camera pitch", () => {
    expect(pitchLimits({ cameraPitch: 90 }).max).toBe(90);
    expect(pitchLimits({ cameraPitch: -60 }).min).toBe(-60);
  });

  it("with limits of 0 holds only the resting pitch and 0", () => {
    expect(pitchLimits({ cameraPitch: 12, lookUpLimit: 0, lookDownLimit: 0 })).toEqual({ min: 0, max: 12 });
    expect(Object.is(pitchLimits({ lookUpLimit: 0 }).min, 0)).toBe(true);
  });

  it("falls back or clamps bad limits", () => {
    expect(clampLookLimit(NaN, 45)).toBe(45);
    expect(clampLookLimit("30", 45)).toBe(45);
    expect(clampLookLimit(Infinity, 45)).toBe(45);
    expect(clampLookLimit(-5, 45)).toBe(0);
    expect(clampLookLimit(200, 45)).toBe(90);
    expect(pitchLimits({ lookUpLimit: 1000, lookDownLimit: -1 })).toEqual({ min: -90, max: 12 });
  });

  it("clamps a pitch at both ends", () => {
    const l = { min: -45, max: 60 };
    expect([clampPitch(-100, l), clampPitch(100, l), clampPitch(5, l)]).toEqual([-45, 60, 5]);
  });

  it("rests at Camera pitch, unclamped, or the default", () => {
    expect(restingPitch({ cameraPitch: 80 })).toBe(80);
    expect(restingPitch({ cameraPitch: NaN })).toBe(12);
  });

  it("defaults match DEFAULT_GRAPHICS", () => {
    expect(DEFAULT_GRAPHICS.cameraPitch).toBe(DEFAULT_CAMERA_PITCH);
    expect(DEFAULT_GRAPHICS.lookUpLimit).toBe(DEFAULT_LOOK_UP);
    expect(DEFAULT_GRAPHICS.lookDownLimit).toBe(DEFAULT_LOOK_DOWN);
  });
});

describe("look input maths", () => {
  it("steps by the time held, capped at 100 ms", () => {
    expect(keyPitchStep(1, 50)).toBeCloseTo(4.5);
    expect(keyPitchStep(-1, 50)).toBeCloseTo(-4.5);
    expect(keyPitchStep(0, 50)).toBeCloseTo(0);
    expect(keyPitchStep(1, 5000)).toBeCloseTo(9);
    expect(keyPitchStep(1, -5)).toBeCloseTo(0);
  });

  it("scales a drag by the canvas height, mouse up looking up", () => {
    expect(dragPitchDelta(-100, 400)).toBeCloseTo(-22.5);
    expect(dragPitchDelta(400, 400)).toBeCloseTo(90);
    expect(dragPitchDelta(10, 0)).toBe(0);
  });

  it("starts a drag at 4 px", () => {
    expect(isLookDrag(3.9, 0)).toBe(false);
    expect(isLookDrag(0, -4)).toBe(true);
  });
});
