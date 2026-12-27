import { describe, expect, it } from "vitest";
import { DEFAULT_RAIN, normaliseRain, rainShown } from "./rain";

describe("normaliseRain", () => {
  it("is none for anything but an object, and fills in and clamps the rest", () => {
    for (const bad of [undefined, null, true, 3, "rain", []]) expect(normaliseRain(bad)).toBeUndefined();
    expect(normaliseRain({})).toEqual(DEFAULT_RAIN);
    expect(normaliseRain({ amount: 1e9, speed: 0, colour: "#ABC" })).toEqual({ amount: 100, speed: 1, colour: "#aabbcc" });
    expect(normaliseRain({ amount: "9", speed: NaN, colour: "blue" })).toEqual(DEFAULT_RAIN);
  });
});

describe("rainShown", () => {
  const own = { amount: 9, speed: 9, colour: "#ffffff" };
  it("is the level's unless the host turns it on or off", () => {
    expect([rainShown(own, null), rainShown(undefined, null)]).toEqual([own, null]);
    expect([rainShown(own, true), rainShown(undefined, true)]).toEqual([own, DEFAULT_RAIN]);
    expect([rainShown(own, false), rainShown(undefined, false)]).toEqual([null, null]);
  });
});
