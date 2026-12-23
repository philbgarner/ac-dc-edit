/** Pure gas cloud helpers. */
import { describe, expect, it } from "vitest";
import { cloudSizeOf, DEFAULT_CLOUD_SIZE, DEFAULT_FADE_TURNS, fadeTurnsOf, GAS_THRESHOLD, gasMayEnter, gasVariant, MAX_CLOUD_SIZE, MAX_FADE_TURNS } from "./gas";

describe("gasVariant", () => {
  it("reads the gas prop by its start, defaulting to poison", () => {
    expect(gasVariant("poison")).toBe("poison");
    expect(gasVariant("sleep")).toBe("sleep");
    expect(gasVariant("mist (harmless)")).toBe("mist");
    expect(gasVariant("acid")).toBe("acid");
    expect(gasVariant("smoke")).toBe("poison");
    expect(gasVariant("")).toBe("poison");
    expect(gasVariant(undefined)).toBe("poison");
    expect(gasVariant(3)).toBe("poison");
  });
});

describe("cloudSizeOf and fadeTurnsOf", () => {
  it("round and clamp a finite number", () => {
    expect(cloudSizeOf(0)).toBe(1);
    expect(cloudSizeOf(1.4)).toBe(1);
    expect(cloudSizeOf(50)).toBe(MAX_CLOUD_SIZE);
    expect(cloudSizeOf(100)).toBe(MAX_CLOUD_SIZE);
    expect(cloudSizeOf(12)).toBe(12);
    expect(fadeTurnsOf(0)).toBe(1);
    expect(fadeTurnsOf(1.4)).toBe(1);
    expect(fadeTurnsOf(50)).toBe(50);
    expect(fadeTurnsOf(100)).toBe(MAX_FADE_TURNS);
  });
  it("use the default for anything else", () => {
    for (const v of [NaN, Infinity, "9", undefined, null, {}]) {
      expect(cloudSizeOf(v), String(v)).toBe(DEFAULT_CLOUD_SIZE);
      expect(fadeTurnsOf(v), String(v)).toBe(DEFAULT_FADE_TURNS);
    }
  });
});

describe("gasMayEnter", () => {
  it("always allows clear air", () => {
    expect(gasMayEnter(0, 0)).toBe(true);
    expect(gasMayEnter(0, GAS_THRESHOLD - 0.01)).toBe(true);
    expect(gasMayEnter(0.8, 0)).toBe(true);
  });
  it("allows gas only when it isn't gassier than here", () => {
    expect(gasMayEnter(0, GAS_THRESHOLD)).toBe(false);
    expect(gasMayEnter(0.8, 0.5)).toBe(true);
    expect(gasMayEnter(0.8, 0.8)).toBe(true);
    expect(gasMayEnter(0.8, 0.9)).toBe(false);
  });
});
