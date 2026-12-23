import { describe, expect, it } from "vitest";
import { isHexColor, isOffPalette, normaliseHex, paletteIndexOf } from "./paletteColor";

const PAL = ["#000000", "#ff5555", "#55ff55"];

describe("paletteColor", () => {
  it("isHexColor accepts #rrggbb in any case and rejects the rest", () => {
    expect(isHexColor("#aabbcc")).toBe(true);
    expect(isHexColor("#AABBCC")).toBe(true);
    for (const v of ["#abc", "#GGGGGG", "aabbcc", "#aabbccdd", "", 5, null, undefined]) expect(isHexColor(v)).toBe(false);
  });
  it("normaliseHex lowercases and expands shorthand", () => {
    expect(normaliseHex("#AABBCC")).toBe("#aabbcc");
    expect(normaliseHex("#ABC")).toBe("#aabbcc");
    expect(normaliseHex("red")).toBeUndefined();
  });
  it("paletteIndexOf is case-insensitive", () => {
    expect(paletteIndexOf(PAL, "#FF5555")).toBe(1);
    expect(paletteIndexOf(PAL, "#123456")).toBe(-1);
    expect(paletteIndexOf(PAL, undefined)).toBe(-1);
  });
  it("isOffPalette", () => {
    expect(isOffPalette(PAL, "#123456")).toBe(true);
    expect(isOffPalette(PAL, "#55FF55")).toBe(false);
    expect(isOffPalette(PAL, undefined)).toBe(false);
  });
});
