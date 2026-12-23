import { describe, expect, it } from "vitest";
import { PALETTE, ROGUELIKE_32 } from "../palette";
import { defaultNewLevelSettings, levelSettingsFrom, paletteChoiceIndex, paletteChoices, withDefaultTexture } from "./levelSettings";
import type { LevelDefaultTextures } from "./types";

const custom = ["#000000", "#ff0000"];

describe("new level settings", () => {
  it("defaults to 64×64, VGA 16 and no textures, sharing no arrays", () => {
    const a = defaultNewLevelSettings();
    expect(a).toEqual({ width: 64, height: 64, palette: [...PALETTE], defaultTextures: {} });
    expect(defaultNewLevelSettings().palette).not.toBe(a.palette);
  });

  it("copies a level's palette and textures", () => {
    const level = { palette: [...custom], defaultTextures: { wallTile: "w", topTile: null } };
    const s = levelSettingsFrom(level, 20, 30);
    expect(s).toEqual({ width: 20, height: 30, palette: custom, defaultTextures: { wallTile: "w", topTile: null } });
    s.palette.push("#00ff00");
    s.defaultTextures.wallTile = "x";
    expect(level).toEqual({ palette: custom, defaultTextures: { wallTile: "w", topTile: null } });
  });

  it("gives VGA 16 and no textures for a level with none", () => {
    for (const level of [{}, { palette: [] }]) {
      const s = levelSettingsFrom(level, 8, 8);
      expect(s.palette).toEqual([...PALETTE]);
      expect(s.defaultTextures).toEqual({});
    }
  });
});

describe("palette choices", () => {
  const level = (name: string, palette: string[]) => ({ name, palette });

  it("always lists the two built-ins, once", () => {
    const builtIns = [{ label: "VGA 16", colours: [...PALETTE] }, { label: "Roguelike 32", colours: [...ROGUELIKE_32] }];
    expect(paletteChoices([])).toEqual(builtIns);
    expect(paletteChoices([level("A", [...PALETTE])])).toEqual(builtIns);
  });

  it("lists identical level palettes once, and order matters", () => {
    expect(paletteChoices([level("A", custom), level("B", [...custom])]).slice(2)).toEqual([{ label: "Palette of A, B", colours: custom }]);
    expect(paletteChoices([level("A", custom), level("B", [...custom].reverse())])).toHaveLength(4);
  });

  it("names at most three levels", () => {
    const choices = paletteChoices(["A", "B", "C", "D", "E"].map((n) => level(n, custom)));
    expect(choices[2].label).toBe("Palette of A, B, C +2 more");
  });

  it("finds the choice for a palette", () => {
    const choices = paletteChoices([level("A", custom)]);
    expect(paletteChoiceIndex(choices, [...ROGUELIKE_32])).toBe(1);
    expect(paletteChoiceIndex(choices, [...custom])).toBe(2);
    expect(paletteChoiceIndex(choices, ["#123456"])).toBe(-1);
  });
});

describe("withDefaultTexture", () => {
  it("sets, clears and sets None on the top only, without mutating", () => {
    const t: LevelDefaultTextures = Object.freeze({ wallTile: "w" });
    expect(withDefaultTexture(t, "floorTile", "f")).toEqual({ wallTile: "w", floorTile: "f" });
    expect(withDefaultTexture(t, "wallTile", undefined)).toEqual({});
    expect(withDefaultTexture(t, "topTile", null)).toEqual({ wallTile: "w", topTile: null });
    const same = withDefaultTexture(t, "wallTile", null);
    expect(same).toEqual({ wallTile: "w" });
    expect(same).not.toBe(t);
    expect(t).toEqual({ wallTile: "w" });
  });
});
