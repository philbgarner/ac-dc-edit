import { describe, expect, it } from "vitest";
import { MAX_VOXEL_FRAMES, normaliseVoxelFoam } from "atomic-core";
import { normaliseFluids } from "../model/fluids";
import { foamMinDrops, hexToRgb01, lerpMasses, staticFluidIds, toCoreVoxelLooks } from "./fluidLook";

describe("fluid looks for atomic-core", () => {
  const types = normaliseFluids([
    { id: "water", shadeColour: "#ff8000", shadeOpacity: 0.25, frameMs: 300, bands: [{ fromLevel: 1, frames: ["light"] }, { fromLevel: 7, frames: ["dark1", "dark2"] }] },
    { id: "oil", flows: false },
  ]);

  it("hex to 0..1 rgb", () => {
    expect(hexToRgb01("#ff8000")).toEqual([1, 128 / 255, 0]);
    expect(hexToRgb01("nope")).toEqual([0, 0, 0]);
  });

  it("type ids are index + 1; bands, shade and flow speed pass through", () => {
    const looks = toCoreVoxelLooks(types);
    expect(Object.keys(looks).map(Number)).toEqual([1, 2, 3, 4, 5]);
    expect(looks[1]).toEqual({
      bands: [{ fromLevel: 1, frames: ["light"] }, { fromLevel: 7, frames: ["dark1", "dark2"] }],
      shadeColor: [1, 128 / 255, 0],
      shadeOpacity: 0.25,
      frameMs: 300,
      foam: { frames: [], color: [1, 1, 1], opacity: 0.7, frameMs: 400 }, // water's default foam
    });
    expect(looks[2].bands).toEqual([]); // sand: flat shade colour
  });

  it("band colours become 0..1 rgb, and no shade colour becomes null", () => {
    const t = normaliseFluids([{ id: "water", shadeColour: null, bands: [{ fromLevel: 1, frames: ["a"], colour: "#ff0000" }, { fromLevel: 7, frames: ["b"] }] }]);
    const looks = toCoreVoxelLooks(t);
    expect(looks[1].shadeColor).toBeNull();
    expect(looks[1].bands).toEqual([{ fromLevel: 1, frames: ["a"], color: [1, 0, 0] }, { fromLevel: 7, frames: ["b"] }]);
  });

  it("a level override wins", () => {
    const looks = toCoreVoxelLooks(types, { water: { bands: [{ fromLevel: 1, frames: ["green"] }], shadeColour: "#00ff00", frameMs: 0 } });
    expect(looks[1].bands).toEqual([{ fromLevel: 1, frames: ["green"] }]);
    expect(looks[1].shadeColor).toEqual([0, 1, 0]);
    expect(looks[1].frameMs).toBe(0);
    expect(looks[1].shadeOpacity).toBe(0.25);
  });

  it("foam maps to core (hex to 0..1, frames copied); null for foam off and for static types", () => {
    const t = normaliseFluids([
      { id: "water", foam: { minDrop: 3, frames: ["f1", "f2"], colour: "#ff0000", opacity: 0.5, frameMs: 250 } },
      { id: "acid", foam: null },
      { id: "sand", foam: { minDrop: 7 } }, // doesn't flow
    ]);
    const looks = toCoreVoxelLooks(t);
    expect(looks[1].foam).toEqual({ frames: ["f1", "f2"], color: [1, 0, 0], opacity: 0.5, frameMs: 250 });
    expect(looks[4].foam).toBeNull();
    expect(looks[2].foam).toBeNull();
    // A level override replaces the block, null turns it off.
    expect(toCoreVoxelLooks(t, { water: { foam: null } })[1].foam).toBeNull();
    expect(toCoreVoxelLooks(t, { acid: { foam: { minDrop: 7, frames: [], colour: "#00ff00", opacity: 1, frameMs: 0 } } })[4].foam).toEqual({ frames: [], color: [0, 1, 0], opacity: 1, frameMs: 0 });
  });

  it("foamMinDrops gives each core id's threshold, 0 for no foam or a static type, honouring level overrides", () => {
    const t = normaliseFluids([{ id: "acid", foam: { minDrop: 14 } }, { id: "sand", foam: { minDrop: 7 } }, { id: "oil" }]);
    expect(foamMinDrops(t)).toEqual([0, 7, 0, 0, 14, 0]);
    expect(foamMinDrops(t, { water: { foam: null }, acid: { foam: { minDrop: 3, frames: [], colour: "#ffffff", opacity: 1, frameMs: 0 } } })).toEqual([0, 0, 0, 0, 3, 0]);
  });

  it("atomic-core's normaliseVoxelFoam: null stays null, frames are capped, opacity clamped", () => {
    expect(normaliseVoxelFoam(null)).toBeNull();
    expect(normaliseVoxelFoam(undefined)).toBeNull();
    let cut = 0;
    const f = normaliseVoxelFoam({ frames: Array.from({ length: 12 }, (_, i) => `f${i}`), opacity: 3 }, () => cut++)!;
    expect(f.frames).toHaveLength(MAX_VOXEL_FRAMES);
    expect(cut).toBeGreaterThan(0);
    expect(f.opacity).toBe(1);
    expect(normaliseVoxelFoam({ opacity: -1 })!.opacity).toBe(0);
  });

  it("static ids come from flows: false", () => {
    expect(staticFluidIds(types)).toEqual([2, 3, 5]);
  });

  it("lerps masses at t = 0, 0.5 and 1 (clamped)", () => {
    const from = new Float32Array([0, 1, 2]);
    const to = new Float32Array([1, 1, 0]);
    const out = new Float32Array(3);
    expect(Array.from(lerpMasses(from, to, 0, out))).toEqual([0, 1, 2]);
    expect(Array.from(lerpMasses(from, to, 0.5, out))).toEqual([0.5, 1, 1]);
    expect(Array.from(lerpMasses(from, to, 1, out))).toEqual([1, 1, 0]);
    expect(Array.from(lerpMasses(from, to, 7, out))).toEqual([1, 1, 0]);
  });
});
