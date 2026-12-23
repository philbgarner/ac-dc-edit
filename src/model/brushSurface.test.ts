import { describe, expect, it } from "vitest";
import { addLayer, setSurfaceMode, surfaceLabel, surfaceMode, type Surface } from "./brushSurface";

const layers = (...value: string[]): Surface => ({ enabled: true, value });

describe("brush surfaces", () => {
  it("reads every mode, and setting a mode gives that mode", () => {
    expect(surfaceMode(undefined)).toBe("keep");
    expect(surfaceMode({ enabled: false, value: ["a"] })).toBe("keep");
    expect(surfaceMode(layers())).toBe("default");
    expect(surfaceMode({ enabled: true, value: null })).toBe("none");
    expect(surfaceMode(layers("a"))).toBe("layers");
    for (const from of [undefined, layers(), layers("a", "b"), { enabled: true, value: null }, { enabled: false, value: null }])
      for (const mode of ["keep", "default", "none", "layers"] as const) expect(surfaceMode(setSurfaceMode(from, mode, "first"))).toBe(mode);
  });
  it("remembers the layers through keep", () => {
    const kept = setSurfaceMode(layers("a", "b"), "keep", "first");
    expect(kept).toEqual({ enabled: false, value: ["a", "b"] });
    expect(setSurfaceMode(kept, "layers", "first")).toEqual(layers("a", "b"));
  });
  it("keeps none as null through keep", () => {
    expect(setSurfaceMode(setSurfaceMode(layers("a"), "none", "f"), "keep", "f")).toEqual({ enabled: false, value: null });
  });
  it("starts layers with the first tile, or none without tiles", () => {
    expect(setSurfaceMode(undefined, "layers", "first")).toEqual(layers("first"));
    expect(setSurfaceMode(undefined, "layers", "")).toEqual(layers());
  });
  it("adds a layer: a copy of the last, the first tile, nothing, up to the cap", () => {
    expect(addLayer(layers("a", "b"), "first", 4)).toEqual(layers("a", "b", "b"));
    expect(addLayer(undefined, "first", 4)).toEqual(layers("first"));
    expect(addLayer({ enabled: true, value: null }, "first", 4)).toEqual(layers("first"));
    expect(addLayer(undefined, "", 4)).toEqual(layers());
    expect(addLayer({ enabled: false, value: ["a", "b"] }, "first", 2)).toEqual(layers("a", "b"));
  });
  it("labels", () => {
    expect([undefined, layers(), { enabled: true, value: null }, layers("a"), layers("a", "b")].map(surfaceLabel)).toEqual(["keep", "level default", "none", "1 layer", "2 layers"]);
  });
  it("never shares arrays with the old surface", () => {
    const s = layers("a");
    expect(setSurfaceMode(s, "layers", "f").value).not.toBe(s.value);
    expect(addLayer(s, "f", 1).value).not.toBe(s.value);
  });
});
