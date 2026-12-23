import { describe, expect, it } from "vitest";
import { isSkyFileName, levelSky, matchSkyFiles, MAX_SKIES, normaliseSkies, normaliseSkyWalls, pngDataUrlBytes, sameSky, skyFileName, SKY_FACES } from "./sky";

const PNG = "data:image/png;base64,";

describe("normaliseSkies", () => {
  it("gives undefined for anything but a list with a usable sky", () => {
    for (const v of [undefined, null, "x", {}, [], [null], [{ name: "no id" }], [{ id: "" }], [{ id: 3 }]]) expect(normaliseSkies(v)).toBeUndefined();
  });
  it("trims names, drops repeated ids, and keeps only known faces with a PNG data URL", () => {
    expect(normaliseSkies([
      { id: "a", name: "  Dusk ", faces: { px: `${PNG}AA==`, nx: "data:image/jpeg;base64,AA==", py: "http://x/y.png", front: `${PNG}AA==`, nz: 4 }, extra: 1 },
      { id: "a", name: "again", faces: {} },
      { id: "b", name: " " },
      { id: "c", faces: "no" },
    ])).toEqual([{ id: "a", name: "Dusk", faces: { px: `${PNG}AA==` } }, { id: "b", name: "Sky", faces: {} }, { id: "c", name: "Sky", faces: {} }]);
  });
  it("an id or face name from the prototype is just text", () => {
    expect(normaliseSkies([{ id: "__proto__", faces: Object.create({ px: `${PNG}AA==` }) }])).toEqual([{ id: "__proto__", name: "Sky", faces: {} }]);
  });
  it(`keeps the first ${MAX_SKIES}`, () => {
    const out = normaliseSkies(Array.from({ length: MAX_SKIES + 3 }, (_, i) => ({ id: `s${i}` })))!;
    expect(out).toHaveLength(MAX_SKIES);
    expect(out[MAX_SKIES - 1].id).toBe(`s${MAX_SKIES - 1}`);
  });
});

describe("sky helpers", () => {
  it("normaliseSkyWalls rounds and clamps to 1..4; anything else is none", () => {
    expect([1, 2.6, 4, 9].map(normaliseSkyWalls)).toEqual([1, 3, 4, 4]);
    for (const v of [0, -2, 0.2, NaN, Infinity, "2", null, undefined]) expect(normaliseSkyWalls(v)).toBeUndefined();
  });
  it("skyFileName counts from 1", () => {
    expect(skyFileName(0, "px")).toBe("sky1_east.png");
    expect(skyFileName(2, "nz")).toBe("sky3_north.png");
  });
  it("isSkyFileName refuses folders, drives and URLs", () => {
    expect(isSkyFileName("sky1_px.png")).toBe(true);
    for (const v of ["", " ", "../a.png", "a/b.png", "a\\b.png", "http://x", "c:a.png"]) expect(isSkyFileName(v)).toBe(false);
  });
  it("pngDataUrlBytes decodes, and refuses another prefix", () => {
    expect([...pngDataUrlBytes(`${PNG}iVBORw==`)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(() => pngDataUrlBytes("data:image/jpeg;base64,AA==")).toThrow("Not a PNG data URL");
  });
  it("sameSky compares the images only", () => {
    const a = { id: "a", name: "A", faces: { px: "1" } };
    expect(sameSky(a, { id: "b", name: "B", faces: { px: "1" } })).toBe(true);
    expect(sameSky(a, { ...a, faces: { px: "1", ny: "2" } })).toBe(false);
  });
  it("levelSky finds the level's sky, or none for an unknown id", () => {
    const skies = [{ id: "a", name: "A", faces: {} }];
    expect(levelSky(skies, { skyId: "a" })).toBe(skies[0]);
    expect(levelSky(skies, { skyId: "b" })).toBeUndefined();
    expect(levelSky(skies, {})).toBeUndefined();
    expect(levelSky(undefined, { skyId: "a" })).toBeUndefined();
  });
});

describe("matchSkyFiles", () => {
  const faces = (names: string[]) => Object.fromEntries([...matchSkyFiles(names).faces].map(([f, i]) => [names[i], f]));
  it("reads each naming scheme", () => {
    for (const names of [
      ["px.png", "nx.png", "py.png", "ny.png", "nz.png", "pz.png"], // a cube map's front is pz: north
      ["dusk_east.png", "dusk_west.png", "dusk_up.png", "dusk_down.png", "dusk_south.png", "dusk_north.png"],
      ["SkyRight.JPG", "SkyLeft.JPG", "SkyTop.JPG", "SkyBottom.JPG", "SkyBack.JPG", "SkyFront.JPG"],
    ]) expect(Object.values(faces(names))).toEqual([...SKY_FACES]);
  });
  it("reads the names an export gives them", () => {
    expect(Object.values(faces(SKY_FACES.map((f) => skyFileName(0, f))))).toEqual([...SKY_FACES]);
  });
  it("takes the last direction in a name, and lists what it can't place", () => {
    expect(faces(["north_tower_east.png"])).toEqual({ "north_tower_east.png": "px" });
    expect(matchSkyFiles(["upset.png", "a_up.png", "b_top.png"])).toEqual({ faces: new Map([["py", 1]]), unmatched: ["upset.png", "b_top.png"] });
  });
});
