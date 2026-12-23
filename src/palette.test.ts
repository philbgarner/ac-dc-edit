import { describe, expect, it } from "vitest";
import {
  DEFAULT_BACKGROUND, MAX_PALETTE_COLORS, PAL, PALETTE, ROGUELIKE_32,
  levelPalette, nearestHue, nearestIn, nearestPaletteColor, normaliseHex, normalisePalette, paletteFromPixels, roomColor,
} from "./palette";

describe("palette", () => {
  it("PALETTE is the 16 VGA colours in order; ROGUELIKE_32 has 32 distinct entries", () => {
    expect([...PALETTE]).toEqual([
      "#000000", "#0000aa", "#00aa00", "#00aaaa", "#aa0000", "#aa00aa", "#aa5500", "#aaaaaa",
      "#555555", "#5555ff", "#55ff55", "#55ffff", "#ff5555", "#ff55ff", "#ffff55", "#ffffff",
    ]);
    expect(ROGUELIKE_32).toHaveLength(32);
    expect(new Set(ROGUELIKE_32).size).toBe(32);
    expect(DEFAULT_BACKGROUND).toBe("#000000");
    expect(MAX_PALETTE_COLORS).toBe(255);
  });

  it("nearestPaletteColor finds the closest ROGUELIKE_32 colour", () => {
    expect(nearestPaletteColor("#fefefe")).toBe("#ffffff");
    expect(nearestPaletteColor("#010101")).toBe("#000000");
  });

  it("PAL roles are lowercase #rrggbb", () => {
    for (const c of Object.values(PAL)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("PAL keeps its colours", () => {
    expect(PAL).toEqual({
      black: "#000000", uiBg: "#111122", uiPanel: "#665566", uiBorder: "#282859", uiAccent: "#4883ff",
      uiText: "#bcd0fb", uiTextDim: "#8398a4", wall: "#4e4f4f", wallDark: "#6a646d", floor: "#8398a4",
      floorDark: "#3f3c38", ceiling: "#2d1625", playerStart: "#4fac1c", stairs: "#44bfdc", decoration: "#ce894b",
      monster: "#ce3d48", npc: "#2ed9a3", loot: "#faee20", item: "#cb60a7", trigger: "#faee20", trap: "#d55614",
      gate: "#a97be0", trapTarget: "#971d1d", link: "#faee20", selection: "#4883ff", ghostDig: "#81dd36",
      ghostWall: "#ce3d48", glyph: "#ffffff", ceilingFleck: "#5b2a70", lootOpen: "#767f31",
      consumable: "#971d1d", junk: "#6a646d", bladeMid: "#971d1d", bladeFull: "#ffffff",
    });
  });

  it("normaliseHex accepts #rgb and #rrggbb in any case", () => {
    expect(normaliseHex("#abc")).toBe("#aabbcc");
    expect(normaliseHex("#AABBCC")).toBe("#aabbcc");
    expect(normaliseHex("#a1B2c3")).toBe("#a1b2c3");
    for (const v of ["red", "", "#12345", "#1234567", "aabbcc", 5, null, undefined, {}, ["#000000"]]) expect(normaliseHex(v)).toBeUndefined();
  });

  it("normalisePalette cleans, dedupes (first kept) and cuts to 255", () => {
    expect(normalisePalette(["#FFF", "#ffffff", "#000", "junk", 4, "#00AA00"])).toEqual(["#ffffff", "#000000", "#00aa00"]);
    const many = Array.from({ length: 300 }, (_, i) => `#${i.toString(16).padStart(6, "0")}`);
    const cut = normalisePalette(many)!;
    expect(cut).toHaveLength(255);
    expect(cut[254]).toBe(many[254]);
    expect(normalisePalette([])).toBeUndefined();
    expect(normalisePalette(["junk"])).toBeUndefined();
    expect(normalisePalette("#000000")).toBeUndefined();
    expect(normalisePalette(undefined)).toBeUndefined();
  });

  it("levelPalette falls back to PALETTE when absent or empty", () => {
    expect(levelPalette({ palette: ["#123456"] })).toEqual(["#123456"]);
    expect(levelPalette({})).toBe(PALETTE);
    expect(levelPalette({ palette: [] })).toBe(PALETTE);
  });

  it("nearestIn finds exact and nearest colours; the lowest index wins a tie", () => {
    expect(nearestIn(PALETTE, "#aa0000")).toBe("#aa0000");
    expect(nearestIn(PALETTE, "#0101a0")).toBe("#0000aa");
    expect(nearestIn(["#000000", "#020202"], "#010101")).toBe("#000000");
    expect(nearestIn(["#020202", "#000000"], "#010101")).toBe("#020202");
  });

  it("paletteFromPixels reads first-seen colours row by row, skipping transparent pixels", () => {
    const px = new Uint8ClampedArray([
      255, 0, 0, 255, /* transparent */ 0, 255, 0, 0, 0, 0, 255, 128, 255, 0, 0, 255,
      0, 255, 0, 10, 0, 0, 255, 255,
    ]);
    expect(paletteFromPixels(px)).toEqual(["#ff0000", "#0000ff", "#00ff00"]);
    expect(paletteFromPixels(px, 2)).toEqual(["#ff0000", "#0000ff"]);
    expect(paletteFromPixels(new Uint8Array([1, 2, 3, 0]))).toEqual([]);
  });

  it("paletteFromPixels stops at exactly 255 colours", () => {
    const px = new Uint8Array(300 * 4);
    for (let i = 0; i < 300; i++) { px[i * 4] = i & 255; px[i * 4 + 1] = i >> 8; px[i * 4 + 3] = 255; }
    const out = paletteFromPixels(px);
    expect(out).toHaveLength(255);
    expect(out[0]).toBe("#000000");
    expect(out[254]).toBe("#fe0000");
  });

  it("roomColor picks palette[id % length], so room 1 gets the second colour, and wraps", () => {
    expect(roomColor(1, PALETTE)).toBe("#0000aa");
    expect(roomColor(16, PALETTE)).toBe("#000000");
    expect(roomColor(17, PALETTE)).toBe("#0000aa");
    expect(roomColor(5, ["#123456"])).toBe("#123456");
  });
});

describe("nearestHue", () => {
  it.each([
    ["dark oak", "#5c4033", "#aa5500"], ["pale pine", "#c19a6b", "#aa5500"], ["moss", "#4a5d23", "#00aa00"], ["wine", "#722f37", "#aa0000"],
    ["soot", "#222222", "#555555"], ["stone grey", "#8a8d8f", "#aaaaaa"], ["brass", "#b5a642", "#ffff55"],
  ])("%s keeps its hue on VGA 16", (_name, hex, want) => expect(nearestHue(PALETTE, hex)).toBe(want));
  it("matches greys by lightness, falls back to the whole palette and takes the first of a tie", () => {
    expect(nearestHue(["#aa0000", "#777777"], "#808080")).toBe("#777777");
    expect(nearestHue(["#000000", "#ffffff"], "#aa0000")).toBe("#000000");
    expect(nearestHue([], "#123456")).toBe("#123456");
    expect(nearestHue(["#AA0000", "#aa0000"], "#aa0000")).toBe("#AA0000");
  });
  it("leaves nearestIn as squared RGB distance", () => expect(nearestIn(PALETTE, "#5c4033")).toBe("#555555"));
});
