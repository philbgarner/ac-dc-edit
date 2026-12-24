import { describe, expect, it } from "vitest";
import {
  BUILTIN_FLUIDS, bandRangeLabels, DEFAULT_FRAME_MS, DEFAULT_SHADE_OPACITY, effectiveFluids, fluidIdOrWater, fluidLookFor, isDefaultFluids,
  customFluidDefaults, DEFAULT_FOAM, foamLabel, mergeFluidLook, normaliseFoam, normaliseFluidLook,
  DROWN_LEVEL, FLUID_LEVELS_PER_STEP, fluidDamageType, MAX_BAND_FRAMES, MAX_FLUID_BANDS, MAX_FLUID_TYPES, MAX_FRAME_MS, MAX_FROM_LEVEL, normaliseBands, normaliseFluidLooks, normaliseFluids, viewUnderLevels,
} from "./fluids";

describe("fluid types", () => {
  it("defaults to the built-ins, without bands, with the default shade and flow speed", () => {
    const list = normaliseFluids(undefined);
    expect(list.map((f) => f.id)).toEqual(["water", "sand", "mud", "acid"]);
    expect(list.every((f) => f.bands.length === 0)).toBe(true);
    expect(list.every((f) => f.shadeOpacity === DEFAULT_SHADE_OPACITY && f.frameMs === DEFAULT_FRAME_MS)).toBe(true);
    expect(list.find((f) => f.id === "water")!.flows).toBe(true);
    expect(list.find((f) => f.id === "sand")!.flows).toBe(false);
    expect(list.find((f) => f.id === "acid")!.damage).toBe("1d4");
    expect(isDefaultFluids(list)).toBe(true);
    expect(effectiveFluids({})).toEqual(list);
  });

  it("merges edits over the built-ins and keeps them first, in order", () => {
    const list = normaliseFluids([
      { id: "custom1", name: "Oil", shadeColour: "#111111", shadeOpacity: 0.5, flows: true, bands: [] },
      { id: "water", shadeColour: "#0000FF", frameMs: 250, bands: [{ fromLevel: 1, frames: ["a", "b"] }] },
    ]);
    expect(list.map((f) => f.id)).toEqual(["water", "sand", "mud", "acid", "custom1"]);
    expect(list[0]).toMatchObject({ name: "Water", shadeColour: "#0000ff", frameMs: 250, bands: [{ fromLevel: 1, frames: ["a", "b"] }], flows: true });
    expect(list[4]).toMatchObject({ name: "Oil", shadeColour: "#111111", shadeOpacity: 0.5 });
    expect(isDefaultFluids(list)).toBe(false);
  });

  it("caps the list at 15 types and keeps ids unique and valid", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, name: `C${i}` }));
    const list = normaliseFluids([...many, { id: "c1", name: "dup" }, { id: "Bad Id!" }, { id: "__proto__" }, { id: 3 }]);
    expect(list).toHaveLength(MAX_FLUID_TYPES);
    expect(new Set(list.map((f) => f.id)).size).toBe(MAX_FLUID_TYPES);
    expect(list.find((f) => f.id === "c1")!.name).toBe("C1");
    expect(normaliseFluids([{ id: "Oil" }]).some((f) => f.id === "oil")).toBe(true);
  });

  it("clamps shade opacity and flow speed, and a bad colour or dice falls back", () => {
    const [water] = normaliseFluids([{ id: "water", shadeOpacity: 3, frameMs: 99999, shadeColour: "blue", damage: "lots" }]);
    expect(water.shadeOpacity).toBe(1);
    expect(water.frameMs).toBe(MAX_FRAME_MS);
    expect(water.shadeColour).toBe(BUILTIN_FLUIDS[0].shadeColour);
    expect(water.damage).toBeUndefined();
    expect(normaliseFluids([{ id: "water", shadeOpacity: -1, frameMs: -5 }])[0]).toMatchObject({ shadeOpacity: 0, frameMs: 0 });
    expect(normaliseFluids([{ id: "water", frameMs: 333.6 }])[0].frameMs).toBe(334);
    expect(normaliseFluids([{ id: "acid", damage: "2d6" }])[3].damage).toBe("2d6");
  });

  it("contact damage type: defaults by id (acid, else magic), kept only when it differs, cleaned", () => {
    const list = normaliseFluids(undefined);
    expect(list.every((f) => f.damageType === undefined)).toBe(true);
    expect(fluidDamageType(list[3])).toBe("acid");
    expect(fluidDamageType(list[0])).toBe("magic");
    const [water, , , acid] = normaliseFluids([{ id: "water", damageType: " Fire " }, { id: "acid", damageType: "acid" }]);
    expect(water.damageType).toBe("fire");
    expect(acid.damageType).toBeUndefined(); // the default isn't stored
    expect(normaliseFluids([{ id: "acid", damageType: "cold" }])[3].damageType).toBe("cold");
    expect(normaliseFluids([{ id: "water", damageType: "water" }])[0].damageType).toBeUndefined(); // not a damage type
    expect(normaliseFluids([{ id: "water", damageType: "drowning" }])[0].damageType).toBe("drowning");
    expect(normaliseFluids([{ id: "water", damageType: "not a word!" }])[0].damageType).toBeUndefined();
    expect(normaliseFluids([{ id: "water", damageType: 5 }])[0].damageType).toBeUndefined();
    const custom = normaliseFluids([{ id: "lava", damage: "2d6" }])[4];
    expect(fluidDamageType(custom)).toBe("magic");
    expect(DROWN_LEVEL).toBe(FLUID_LEVELS_PER_STEP);
  });

  it("migrates the interim look (colour, opacity, glow, depth bands)", () => {
    const [water] = normaliseFluids([{
      id: "water", colour: "#123456", opacity: 0.4, glow: 0.5, glowColour: "#ffffff",
      bands: [{ tile: "light", minDepth: 0 }, { tile: "mid", minDepth: 0.5 }, { tile: "deep", minDepth: 1 }],
    }]);
    expect(water).toEqual({
      ...BUILTIN_FLUIDS[0],
      shadeColour: "#123456",
      bands: [{ fromLevel: 1, frames: ["light"] }, { fromLevel: 4, frames: ["mid"] }, { fromLevel: 7, frames: ["deep"] }],
    });
    expect(water).not.toHaveProperty("opacity");
    expect(water).not.toHaveProperty("glow");
    expect(water).not.toHaveProperty("colour");
  });

  it("allows no shade colour (null), and keeps a band's foreground colour (white = absent)", () => {
    const [water] = normaliseFluids([{ id: "water", shadeColour: null, bands: [{ fromLevel: 1, frames: ["a"], colour: "#80C0FF" }, { fromLevel: 7, frames: ["b"], colour: "#ffffff" }, { fromLevel: 9, frames: ["c"], colour: "nope" }] }]);
    expect(water.shadeColour).toBeNull();
    expect(water.bands).toEqual([{ fromLevel: 1, frames: ["a"], colour: "#80c0ff" }, { fromLevel: 7, frames: ["b"] }, { fromLevel: 9, frames: ["c"] }]);
    // A bad shade colour falls back to the default; only null means none.
    expect(normaliseFluids([{ id: "water", shadeColour: "blue" }])[0].shadeColour).toBe(BUILTIN_FLUIDS[0].shadeColour);
  });

  it("ignores old or unknown fields (scroll, ripple)", () => {
    const [water] = normaliseFluids([{ id: "water", scroll: [1, 0], ripple: 2, tile: "x" }]);
    expect(water).not.toHaveProperty("scroll");
    expect(water).not.toHaveProperty("ripple");
    expect(water).not.toHaveProperty("tile");
  });

  it("fluidIdOrWater keeps known ids and falls back to water", () => {
    const project = { fluids: normaliseFluids([{ id: "oil" }]) };
    expect(fluidIdOrWater(project, "oil")).toBe("oil");
    expect(fluidIdOrWater(project, "sand")).toBe("sand");
    expect(fluidIdOrWater(project, "lava")).toBe("water");
    expect(fluidIdOrWater({}, 7)).toBe("water");
  });
});

describe("normaliseBands", () => {
  const band = (fromLevel: number, ...frames: string[]) => ({ fromLevel, frames: frames.length ? frames : [`t${fromLevel}`] });

  it("cuts to 8 bands and 8 frames per band", () => {
    expect(normaliseBands(Array.from({ length: 10 }, (_, i) => band(i * 2 + 1)))).toHaveLength(MAX_FLUID_BANDS);
    const many = Array.from({ length: 12 }, (_, i) => `f${i}`);
    expect(normaliseBands([band(1, ...many)])[0].frames).toHaveLength(MAX_BAND_FRAMES);
  });

  it("forces the first to level 1 and sorts out-of-order levels", () => {
    expect(normaliseBands([band(9, "deep"), band(5, "mid"), band(3, "low")]))
      .toEqual([band(1, "low"), band(5, "mid"), band(9, "deep")]);
  });

  it("drops repeated levels, rounds to whole levels and clamps to 1..28", () => {
    expect(normaliseBands([band(1, "a"), band(4.4, "b"), band(4, "c"), band(99, "d")]))
      .toEqual([band(1, "a"), band(4, "b"), band(MAX_FROM_LEVEL, "d")]);
  });

  it("drops bad frames and bands without frames", () => {
    expect(normaliseBands([{ fromLevel: 1 }, { fromLevel: 2, frames: [4, " "] }, null, "x", { fromLevel: 5, frames: ["ok", 3, ""] }]))
      .toEqual([band(1, "ok")]);
    expect(normaliseBands("nope")).toEqual([]);
  });

  it("labels the level ranges", () => {
    expect(bandRangeLabels([band(1), band(3), band(7)])).toEqual(["1–2", "3–6", "7+"]);
    expect(bandRangeLabels([band(1), band(2)])).toEqual(["1", "2+"]);
    expect(bandRangeLabels([band(1)])).toEqual(["all levels"]);
  });
});

describe("level fluid looks", () => {
  const project = { fluids: normaliseFluids([{ id: "water", bands: [{ fromLevel: 1, frames: ["a"] }, { fromLevel: 7, frames: ["b"] }] }]) };

  it("override only look fields; an overriding band list replaces the list", () => {
    const level = { fluidLooks: normaliseFluidLooks({ water: { shadeColour: "#00ff00", bands: [{ fromLevel: 1, frames: ["z"] }], flows: false, damage: "9d9" } }) };
    expect(level.fluidLooks!.water).toEqual({ shadeColour: "#00ff00", bands: [{ fromLevel: 1, frames: ["z"] }] });
    const look = fluidLookFor(project, level, "water");
    expect(look.shadeColour).toBe("#00ff00");
    expect(look.bands).toEqual([{ fromLevel: 1, frames: ["z"] }]);
    expect(look.shadeOpacity).toBe(BUILTIN_FLUIDS[0].shadeOpacity);
    expect(look.frameMs).toBe(BUILTIN_FLUIDS[0].frameMs);
  });

  it("a level can override the shade colour to none (null), and a type's none to a colour", () => {
    const level = { fluidLooks: normaliseFluidLooks({ water: { shadeColour: null } }) };
    expect(level.fluidLooks).toEqual({ water: { shadeColour: null } });
    expect(fluidLookFor(project, level, "water").shadeColour).toBeNull();
    const none = { fluids: normaliseFluids([{ id: "water", shadeColour: null }]) };
    expect(fluidLookFor(none, {}, "water").shadeColour).toBeNull();
    expect(fluidLookFor(none, { fluidLooks: { water: { shadeColour: "#112233" } } }, "water").shadeColour).toBe("#112233");
  });

  it("without an override the project's look shows; an unknown id looks like water", () => {
    expect(fluidLookFor(project, {}, "water").bands).toHaveLength(2);
    expect(fluidLookFor(project, undefined, "lava").bands).toHaveLength(2);
  });

  it("drops invalid entries and empty overrides, and migrates the interim colour", () => {
    expect(normaliseFluidLooks({ "Bad id": { shadeColour: "#fff" }, sand: {}, mud: "x" })).toBeUndefined();
    expect(normaliseFluidLooks([1])).toBeUndefined();
    expect(normaliseFluidLooks({ MUD: { shadeOpacity: 4, frameMs: 100, scroll: 1, glow: 1 } })).toEqual({ mud: { shadeOpacity: 1, frameMs: 100 } });
    expect(normaliseFluidLooks({ water: { colour: "#00FF00", opacity: 0.2 } })).toEqual({ water: { shadeColour: "#00ff00" } });
  });

  it("clearing acid's contact damage sticks as none (an explicit blank), and a missing key keeps the default", () => {
    const cleared = normaliseFluids([{ id: "acid", damage: "" }]).find((t) => t.id === "acid")!;
    expect(cleared.damage).toBe("");
    const again = normaliseFluids(JSON.parse(JSON.stringify([cleared]))).find((t) => t.id === "acid")!;
    expect(again.damage).toBe("");
    expect(normaliseFluids([{ id: "acid" }]).find((t) => t.id === "acid")!.damage).toBe("1d4");
    // A custom type with no default never stores a blank.
    const c = normaliseFluids([{ id: "custom1", name: "Ooze", damage: "" }]).find((t) => t.id === "custom1");
    if (c) expect(c.damage).toBeUndefined();
  });
});


describe("foam under falling water", () => {
  const byId = (list: ReturnType<typeof normaliseFluids>, id: string) => list.find((t) => t.id === id)!;

  it("water and acid foam by default, sand, mud and custom types don't", () => {
    const list = normaliseFluids(undefined);
    expect(DEFAULT_FOAM).toEqual({ minDrop: 7, frames: [], colour: "#ffffff", opacity: 0.7, frameMs: 400 });
    expect(byId(list, "water").foam).toEqual(DEFAULT_FOAM);
    expect(byId(list, "acid").foam).toEqual(DEFAULT_FOAM);
    expect(byId(list, "sand").foam).toBeNull();
    expect(byId(list, "mud").foam).toBeNull();
    expect(customFluidDefaults("custom1").foam).toBeNull();
    expect(byId(normaliseFluids([{ id: "custom1" }]), "custom1").foam).toBeNull();
    expect(byId(list, "water").foam).not.toBe(byId(normaliseFluids(undefined), "water").foam); // copies
    expect(isDefaultFluids(normaliseFluids(undefined))).toBe(true);
  });

  it("normaliseFoam cleans each field, keeps null and returns the fallback for a non-record", () => {
    expect(normaliseFoam({ minDrop: 0 }, "fb")).toMatchObject({ minDrop: 1 });
    expect(normaliseFoam({ minDrop: 40 }, "fb")).toMatchObject({ minDrop: 28 });
    expect(normaliseFoam({ minDrop: 6.6 }, "fb")).toMatchObject({ minDrop: 7 });
    const frames = normaliseFoam({ frames: [" a ", "", 3, ...Array.from({ length: 10 }, (_, i) => `f${i}`)] }, null)!;
    expect(frames.frames).toEqual(["a", "f0", "f1", "f2", "f3", "f4", "f5", "f6"]);
    expect(normaliseFoam({ colour: "nope" }, null)!.colour).toBe("#ffffff");
    expect(normaliseFoam({ colour: "#AABBCC" }, null)!.colour).toBe("#aabbcc");
    expect(normaliseFoam({ opacity: 4, frameMs: 99999 }, null)).toMatchObject({ opacity: 1, frameMs: MAX_FRAME_MS });
    expect(normaliseFoam({ opacity: -1, frameMs: -5 }, null)).toMatchObject({ opacity: 0, frameMs: 0 });
    expect(normaliseFoam({}, null)).toEqual(DEFAULT_FOAM);
    expect(normaliseFoam(null, "fb")).toBeNull();
    expect(normaliseFoam("x", "fb")).toBe("fb");
    expect(normaliseFoam([1], undefined)).toBeUndefined();
  });

  it("a stored water entry without foam gets the default; foam: null stays off; junk falls back", () => {
    expect(byId(normaliseFluids([{ id: "water", frameMs: 100 }]), "water").foam).toEqual(DEFAULT_FOAM);
    expect(byId(normaliseFluids([{ id: "water", foam: null }]), "water").foam).toBeNull();
    expect(byId(normaliseFluids([{ id: "water", foam: 5 }]), "water").foam).toEqual(DEFAULT_FOAM);
    expect(byId(normaliseFluids([{ id: "sand", foam: { minDrop: 3 } }]), "sand").foam).toMatchObject({ minDrop: 3 });
  });

  it("normaliseFluidLook keeps foam: null and a valid record, and drops junk", () => {
    expect(normaliseFluidLook({ foam: null })).toEqual({ foam: null });
    expect(normaliseFluidLook({ foam: { minDrop: 14, colour: "#00ff00" } })).toEqual({ foam: { ...DEFAULT_FOAM, minDrop: 14, colour: "#00ff00" } });
    expect(normaliseFluidLook({ foam: "lots" })).toBeUndefined();
    expect(normaliseFluidLook({ frameMs: 10, foam: 3 })).toEqual({ frameMs: 10 });
  });

  it("mergeFluidLook: an override's foam replaces the block, null turns it off, absent inherits", () => {
    const water = byId(normaliseFluids([{ id: "water", foam: { minDrop: 9, frames: ["a"] } }]), "water");
    expect(mergeFluidLook(water, undefined).foam).toEqual({ ...DEFAULT_FOAM, minDrop: 9, frames: ["a"] });
    expect(mergeFluidLook(water, { frameMs: 1 }).foam).toEqual({ ...DEFAULT_FOAM, minDrop: 9, frames: ["a"] });
    expect(mergeFluidLook(water, { foam: null }).foam).toBeNull();
    const over = { ...DEFAULT_FOAM, frames: ["b"], opacity: 0.2 };
    expect(mergeFluidLook(water, { foam: over }).foam).toEqual(over);
    expect(mergeFluidLook(water, { foam: over }).foam).not.toBe(over);
  });

  it("labels the threshold in levels and floor steps", () => {
    expect(foamLabel({ minDrop: 7 })).toBe("Foam from a drop of ≥ 7 levels (1 step)");
    expect(foamLabel({ minDrop: 14 })).toBe("Foam from a drop of ≥ 14 levels (2 steps)");
    expect(foamLabel({ minDrop: 1 })).toBe("Foam from a drop of ≥ 1 level (0.1 steps)");
  });
});

describe("viewUnderLevels", () => {
  it("is the whole levels from the floor to the eye, at least 1; a bad value uses the default eye", () => {
    expect(viewUnderLevels(0.66)).toBe(28);
    expect(viewUnderLevels(0.1)).toBe(5);
    expect(viewUnderLevels(0.5)).toBe(21); // exactly on a level
    expect(viewUnderLevels(0)).toBe(1);
    expect(viewUnderLevels(NaN)).toBe(28);
    expect(viewUnderLevels(Infinity)).toBe(28);
  });
});
