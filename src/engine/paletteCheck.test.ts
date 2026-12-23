import { describe, expect, it } from "vitest";
import { PALETTE, ROGUELIKE_32 } from "../palette";
import {
  checkPaletteFor, clampTolerance, hexToRgb, isOnPalette, normalizeHex, PALETTE_CHECK_MAX_COLORS, PALETTE_CHECK_MAX_TOLERANCE, resolvePaletteCheck, validatePaletteTolerance,
} from "./paletteCheck";
import { load } from "../runtime/index";

describe("clampTolerance", () => {
  it("passes 0..16 through, clamps the rest and rounds", () => {
    expect(PALETTE_CHECK_MAX_TOLERANCE).toBe(16);
    for (const v of [0, 7, 16]) expect(clampTolerance(v)).toBe(v);
    expect(clampTolerance(17)).toBe(16);
    expect(clampTolerance(999)).toBe(16);
    expect(clampTolerance(-3)).toBe(0);
    expect(clampTolerance(3.7)).toBe(4);
  });
  it("treats non-finite and non-numbers as 0", () => {
    for (const v of [NaN, Infinity, -Infinity, "x", undefined, null, "5"]) expect(clampTolerance(v)).toBe(0);
  });
});

describe("resolvePaletteCheck", () => {
  it("is off for undefined, null and false", () => {
    expect(resolvePaletteCheck(undefined)).toBeNull();
    expect(resolvePaletteCheck(null)).toBeNull();
    expect(resolvePaletteCheck(false, 4)).toBeNull();
  });
  it("true checks against the level's palette with the clamped tolerance", () => {
    expect(resolvePaletteCheck(true)).toEqual({ palette: "level", tolerance: 0 });
    expect(resolvePaletteCheck(true, 40)).toEqual({ palette: "level", tolerance: 16 });
    expect(resolvePaletteCheck(true, NaN)?.tolerance).toBe(0);
  });
  it("takes a custom hex palette, normalised to lowercase #rrggbb", () => {
    expect(resolvePaletteCheck(["#F0a", "#123456"], 2)).toEqual({ palette: ["#ff00aa", "#123456"], tolerance: 2 });
  });
  it("throws a readable Error on a bad palette", () => {
    expect(() => resolvePaletteCheck([])).toThrow(/empty/);
    expect(() => resolvePaletteCheck(["#000000", "red"])).toThrow(/paletteCheck\[1\].*"red"/);
    expect(() => resolvePaletteCheck(["#12345"])).toThrow(/paletteCheck\[0\]/);
    expect(() => resolvePaletteCheck([0xff00ff])).toThrow(/paletteCheck\[0\]/);
    expect(() => resolvePaletteCheck(Array.from({ length: 257 }, () => "#000000"))).toThrow(/257 colours; at most 256/);
    expect(() => resolvePaletteCheck("true")).toThrow(/true, false or an array/);
    expect(() => resolvePaletteCheck(1)).toThrow(/true, false or an array/);
    expect(resolvePaletteCheck(Array.from({ length: 256 }, () => "#000000"))?.palette).toHaveLength(256);
    expect(PALETTE_CHECK_MAX_COLORS).toBe(256);
  });
});

describe("checkPaletteFor", () => {
  it("resolves \"level\" to the given palette (a copy) and passes arrays through", () => {
    const lv = ["#000000", "#ffffff"];
    const c = checkPaletteFor({ palette: "level", tolerance: 3 }, lv)!;
    expect(c).toEqual({ palette: lv, tolerance: 3 });
    expect(c.palette).not.toBe(lv);
    expect(checkPaletteFor({ palette: ["#123456"], tolerance: 0 }, lv)).toEqual({ palette: ["#123456"], tolerance: 0 });
  });
  it("is null when off", () => {
    expect(checkPaletteFor(null, PALETTE)).toBeNull();
    expect(checkPaletteFor(undefined, PALETTE)).toBeNull();
  });
  it("keeps a full 255-colour level palette (the 256 cap never bites)", () => {
    const big = Array.from({ length: 255 }, (_, i) => `#0000${i.toString(16).padStart(2, "0")}`);
    expect(checkPaletteFor({ palette: "level", tolerance: 0 }, big)!.palette).toHaveLength(255);
  });
});

describe("validatePaletteTolerance", () => {
  it("accepts undefined and numbers 0..16 (rounded)", () => {
    expect(validatePaletteTolerance(undefined)).toBeUndefined();
    expect(validatePaletteTolerance(0)).toBe(0);
    expect(validatePaletteTolerance(4.4)).toBe(4);
    expect(validatePaletteTolerance(16)).toBe(16);
  });
  it("throws a readable Error otherwise", () => {
    for (const v of [-1, 17, NaN, Infinity, "4", null, true]) expect(() => validatePaletteTolerance(v)).toThrow(/paletteTolerance must be a number from 0 to 16/);
  });
});

describe("isOnPalette (CPU reference of the shader rule)", () => {
  const pal = [...PALETTE];
  it("matches every PALETTE colour exactly", () => {
    for (const c of PALETTE) expect(isOnPalette(hexToRgb(c), pal, 0)).toBe(true);
  });
  it("one off in one channel fails at 0 and passes at 1", () => {
    const [r, g, b] = hexToRgb(PALETTE[5]);
    expect(isOnPalette([r, g + 1, b], pal, 0)).toBe(false);
    expect(isOnPalette([r, g + 1, b], pal, 1)).toBe(true);
  });
  it("a mid blend of two palette colours fails at 0", () => {
    const a = hexToRgb(PALETTE[0]), b = hexToRgb(PALETTE[15]);
    expect(isOnPalette([(a[0] + b[0]) >> 1, (a[1] + b[1]) >> 1, (a[2] + b[2]) >> 1], pal, 0)).toBe(false);
  });
  it("pure magenta fails unless magenta is in the palette", () => {
    expect(isOnPalette([255, 0, 255], pal, 0)).toBe(false);
    expect(isOnPalette([255, 0, 255], [...pal, "#ff00ff"], 0)).toBe(true);
  });
  it("a difference of exactly the tolerance passes, one over fails", () => {
    expect(isOnPalette([10, 20, 30], ["#000000", "#0a141e"], 0)).toBe(true);
    expect(isOnPalette([15, 20, 30], ["#0a141e"], 5)).toBe(true);
    expect(isOnPalette([16, 20, 30], ["#0a141e"], 5)).toBe(false);
    expect(isOnPalette([10, 14, 30], ["#0a141e"], 6)).toBe(true);
    expect(isOnPalette([10, 13, 30], ["#0a141e"], 6)).toBe(false);
  });
});

describe("the built-in palettes are valid check palettes", () => {
  it("PALETTE (VGA 16) and ROGUELIKE_32 hold distinct lowercase #rrggbb colours", () => {
    expect(PALETTE).toHaveLength(16);
    expect(new Set(PALETTE).size).toBe(16);
    expect(new Set(ROGUELIKE_32).size).toBe(32);
    for (const c of [...PALETTE, ...ROGUELIKE_32]) expect(normalizeHex(c)).toBe(c);
  });
});

describe("Roguelike.load palette options", () => {
  const container = {} as HTMLElement;
  it("rejects a bad paletteCheck or paletteTolerance with a readable Error", async () => {
    await expect(load({} as never, { container, paletteCheck: ["red"] })).rejects.toThrow(/Roguelike\.load: paletteCheck\[0\]/);
    await expect(load({} as never, { container, paletteCheck: "yes" as never })).rejects.toThrow(/Roguelike\.load: paletteCheck must be/);
    await expect(load({} as never, { container, paletteCheck: true, paletteTolerance: 99 })).rejects.toThrow(/Roguelike\.load: paletteTolerance/);
  });
  it("accepts (and ignores) paletteTolerance while the check is off", async () => {
    // Past option validation, the empty bundle is what fails.
    const err = await load({} as never, { container, paletteTolerance: 4 }).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).not.toMatch(/palette/i);
  });
});
