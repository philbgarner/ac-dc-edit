import { describe, expect, it } from "vitest";
import { clampAmbient, DEFAULT_LIGHT, givesLight, lightOf, lightSwitch, toCellLight } from "./lights";
import { LINK_ACTIONS } from "./types";

const deco = (props: Record<string, unknown>) => ({ kind: "decoration" as const, props });

describe("lights", () => {
  it("only furniture with Gives light ticked is a light", () => {
    expect(givesLight(deco({ light: true }))).toBe(true);
    expect(givesLight(deco({}))).toBe(false);
    expect(givesLight(deco({ light: "yes" }))).toBe(false);
    expect(givesLight({ kind: "monster", props: { light: true } })).toBe(false);
    expect(lightOf(deco({ lightRadius: 3 }))).toBeNull();
  });

  it("lightOf: defaults, clamps and cleans", () => {
    expect(lightOf(deco({ light: true }))).toEqual(DEFAULT_LIGHT);
    expect(lightOf(deco({ light: true, lightColour: "#ABCDEF", lightBrightness: 9, lightRadius: 99 }))).toEqual({ colour: "#abcdef", brightness: 2, radius: 12 });
    expect(lightOf(deco({ light: true, lightColour: "red", lightBrightness: 0, lightRadius: 0 }))).toEqual({ colour: DEFAULT_LIGHT.colour, brightness: 0.1, radius: 1 });
    expect(lightOf(deco({ light: true, lightColour: 7, lightBrightness: NaN, lightRadius: "5" }))).toEqual(DEFAULT_LIGHT);
    expect(lightOf(deco({ light: true, lightRadius: 2.5 }))!.radius).toBe(2.5);
  });

  it("clampAmbient: 0..1 to 0.01; 1 and junk are unset", () => {
    expect([0, 0.2, 0.123, -3].map(clampAmbient)).toEqual([0, 0.2, 0.12, 0]);
    for (const v of [1, 5, 0.999, NaN, Infinity, "0.5", null, undefined]) expect(clampAmbient(v)).toBeUndefined();
  });

  it("toCellLight: hex channels as 0..1", () => {
    expect(toCellLight({ colour: "#ff0033", brightness: 1.5, radius: 3 }, 4, 5)).toEqual({ x: 4, z: 5, color: [1, 0, 0.2], brightness: 1.5, radius: 3 });
  });

  it("lightSwitch: every link action, from lit and from out", () => {
    const flips = ["activate", "toggle"], on = ["enable", "open", "unlock"];
    for (const a of LINK_ACTIONS) for (const was of [true, false]) expect(lightSwitch(a, was), `${a} from ${was}`).toBe(flips.includes(a) ? !was : on.includes(a));
  });
});
