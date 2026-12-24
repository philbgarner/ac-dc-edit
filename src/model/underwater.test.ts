import { describe, expect, it } from "vitest";
import { BUILTIN_FLUIDS, type FluidTypeDef } from "./fluids";
import { cameraFluidCell, clampUnderwater, underwaterColour, underwaterLooks, UNDERWATER_FALLBACK_COLOUR } from "./underwater";

const water = BUILTIN_FLUIDS[0] as FluidTypeDef;

describe("clampUnderwater", () => {
  it("is on by default and clamps to 0..1", () => {
    for (const v of [undefined, null, "0", NaN, Infinity]) expect(clampUnderwater(v)).toBe(1);
    expect([clampUnderwater(-1), clampUnderwater(0), clampUnderwater(0.4), clampUnderwater(7)]).toEqual([0, 0, 0.4, 1]);
  });
});

describe("underwaterColour", () => {
  it("the shade colour, the level's first; then a coloured band; then blue", () => {
    expect(underwaterColour(water)).toBe("#3a6fd8");
    expect(underwaterColour(water, { shadeColour: "#112233" })).toBe("#112233");
    const bands = [{ fromLevel: 1, frames: [] }, { fromLevel: 3, frames: [], colour: "#aabbcc" }];
    expect(underwaterColour(water, { shadeColour: null, bands })).toBe("#aabbcc");
    expect(underwaterColour({ shadeColour: null, bands: [] })).toBe(UNDERWATER_FALLBACK_COLOUR);
  });
  it("underwaterLooks: by core id, only flowing types, with the level's looks", () => {
    const looks = underwaterLooks(BUILTIN_FLUIDS as FluidTypeDef[], { acid: { shadeColour: "#010203" } });
    expect(looks.map((l) => l?.id ?? null)).toEqual([null, "water", null, null, "acid"]);
    expect(looks[4]!.colour).toBe("#010203");
  });
});

describe("cameraFluidCell", () => {
  const open = (x: number, z: number) => x >= 0 && z >= 0 && x < 5 && z < 5 && !(x === 2 && z === 3);
  const party = { x: 2, z: 2 };
  it("the default eye, on the border half a cell back, is in the party's cell for every facing", () => {
    // Eye half a cell behind the centre (2.5, 2.5), looking the other way.
    for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]])
      expect(cameraFluidCell({ x: 2.5 - dx / 2, z: 2.5 - dz / 2 }, { x: dx, z: dz }, party, open)).toEqual(party);
  });
  it("pulled further back it is in the cell behind, or the party's when that is a wall or off the level", () => {
    expect(cameraFluidCell({ x: 1.5, z: 2.5 }, { x: 1, z: 0 }, party, open)).toEqual({ x: 1, z: 2 });
    expect(cameraFluidCell({ x: 2.5, z: 3.5 }, { x: 0, z: -1 }, party, open)).toEqual(party);
    expect(cameraFluidCell({ x: 0.5, z: -0.5 }, { x: 0, z: 1 }, { x: 0, z: 0 }, open)).toEqual({ x: 0, z: 0 });
  });
  it("copes with no horizontal look direction, and is null when nothing is open", () => {
    expect(cameraFluidCell({ x: 1.2, z: 1.2 }, { x: 0, z: 0 }, party, open)).toEqual({ x: 1, z: 1 });
    expect(cameraFluidCell({ x: 1.2, z: 1.2 }, { x: 0, z: 1 }, party, () => false)).toBeNull();
  });
});
