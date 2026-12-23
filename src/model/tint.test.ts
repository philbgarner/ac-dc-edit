import { describe, expect, it } from "vitest";
import { cleanTint, effectivePlateTint, mergeRuntimeTint, plateTintOf, tintOf } from "./tint";
import { recolourLevel } from "./paletteRemap";
import { createLevel } from "./ops";
import type { PlacedObject } from "./types";

const o = (props: Record<string, unknown>) => ({ props });

describe("tintOf", () => {
  it("is null for absent, white, strength 0 and malformed values", () => {
    expect(tintOf(o({}))).toBeNull();
    expect(tintOf(o({ tint: "" }))).toBeNull();
    expect(tintOf(o({ tint: "#ffffff" }))).toBeNull();
    expect(tintOf(o({ tint: "#FFFFFF" }))).toBeNull();
    expect(tintOf(o({ tint: "#ff0000", tintStrength: 0 }))).toBeNull();
    expect(tintOf(o({ tint: "red" }))).toBeNull();
    expect(tintOf(o({ tint: "#f00" }))).toBeNull();
    expect(tintOf(o({ tint: 16711680 }))).toBeNull();
    expect(tintOf(null)).toBeNull();
  });
  it("returns the lowercase colour and a clamped strength", () => {
    expect(tintOf(o({ tint: "#FF0000", tintStrength: 0.5 }))).toEqual({ tint: "#ff0000", strength: 0.5 });
    expect(tintOf(o({ tint: "#ff0000", tintStrength: 7 }))).toEqual({ tint: "#ff0000", strength: 1 });
    expect(tintOf(o({ tint: "#ff0000", tintStrength: -3 }))).toBeNull();
  });
  it("a missing or NaN strength means 1", () => {
    expect(tintOf(o({ tint: "#00ff00" }))).toEqual({ tint: "#00ff00", strength: 1 });
    expect(tintOf(o({ tint: "#00ff00", tintStrength: NaN }))).toEqual({ tint: "#00ff00", strength: 1 });
    expect(tintOf(o({ tint: "#00ff00", tintStrength: "0.2" }))).toEqual({ tint: "#00ff00", strength: 1 });
  });
});

describe("mergeRuntimeTint", () => {
  const authored = { tint: "#ff0000", strength: 1 };
  it("uses the authored tint without a runtime one", () => {
    expect(mergeRuntimeTint(authored, undefined)).toBe(authored);
    expect(mergeRuntimeTint(null, undefined)).toBeNull();
  });
  it("the runtime tint wins and can un-tint", () => {
    expect(mergeRuntimeTint(authored, { tint: "#00ff00", strength: 0.4 })).toEqual({ tint: "#00ff00", strength: 0.4 });
    expect(mergeRuntimeTint(authored, { tint: "#ffffff", strength: 1 })).toBeNull();
    expect(mergeRuntimeTint(authored, { tint: "#00ff00", strength: 0 })).toBeNull();
    expect(cleanTint("#00ff00")).toEqual({ tint: "#00ff00", strength: 1 });
  });
});

describe("palette recolour", () => {
  it("a tint colour follows a palette edit, an unset tint is left alone", () => {
    const l = createLevel("t", 4, 4);
    l.objects.push(
      { id: "a", kind: "monster", x: 1, z: 1, props: { tint: "#ff0000", tintStrength: 1 } } as PlacedObject,
      { id: "b", kind: "monster", x: 2, z: 2, props: { tint: "", tintStrength: 1 } } as PlacedObject,
    );
    const out = recolourLevel(l, ["#ff0000", "#ffffff"], ["#00ff00", "#ffffff"], new Map([["#ff0000", "#00ff00"]]));
    expect(out.objects?.find((x) => x.id === "a")?.props.tint).toBe("#00ff00");
    expect(out.objects?.find((x) => x.id === "b")?.props.tint).toBe("");
  });
});

describe("plate tints", () => {
  const plate = (props: Record<string, unknown>) => ({ props }) as never;
  it("plateTintOf picks the up or pressed tint", () => {
    const o = plate({ tintUp: "#0000FF", tintDown: "#ff0000", tintDownStrength: 0.4 });
    expect(plateTintOf(o, false)).toEqual({ tint: "#0000ff", strength: 1 });
    expect(plateTintOf(o, true)).toEqual({ tint: "#ff0000", strength: 0.4 });
  });
  it("None, white, strength 0 and malformed colours give null; strength clamps", () => {
    for (const c of [undefined, "", "#ffffff", "red", "#fff", 5]) expect(plateTintOf(plate({ tintUp: c, tintDown: c }), true)).toBeNull();
    expect(plateTintOf(plate({ tintUp: "#ff0000", tintUpStrength: 0 }), false)).toBeNull();
    expect(plateTintOf(plate({ tintUp: "#ff0000", tintUpStrength: 9 }), false)?.strength).toBe(1);
    expect(plateTintOf(plate({ tintUp: "#ff0000", tintUpStrength: "x" }), false)?.strength).toBe(1);
    expect(plateTintOf(null, false)).toBeNull();
  });
  it("effectivePlateTint falls back to the authored tint only when the state colour is None", () => {
    const o = plate({ tint: "#00ff00", tintDown: "#ff0000" });
    expect(effectivePlateTint(o, false)).toEqual({ tint: "#00ff00", strength: 1 });
    expect(effectivePlateTint(o, true)).toEqual({ tint: "#ff0000", strength: 1 });
  });
});
