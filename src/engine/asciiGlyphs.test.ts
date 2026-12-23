// @ts-expect-error node types are not installed; vitest runs under node
import { readFileSync } from "node:fs";
// @ts-expect-error node types are not installed; vitest runs under node
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import atlasJson from "../assets/asciiAtlas.json";
// @ts-expect-error plain JS module without types
import { parseFon, scaleBitmap, encodePng } from "../../scripts/bake-ascii-lib.mjs";
import { ASCII_CODES, ASCII_CREDIT, CP437_CHARS, asciiCode, asciiLabel, asciiName, isAsciiName, usesAsciiName } from "./asciiGlyphs";

describe("ascii glyph names", () => {
  it("lists 253 codes in 1..254 without 0, 32 or 255", () => {
    expect(ASCII_CODES).toHaveLength(253);
    expect(ASCII_CODES).not.toContain(0);
    expect(ASCII_CODES).not.toContain(32);
    expect(ASCII_CODES).not.toContain(255);
    expect(Math.min(...ASCII_CODES)).toBe(1);
    expect(Math.max(...ASCII_CODES)).toBe(254);
  });
  it("names are padded decimal codes and round trip", () => {
    expect(asciiName(64)).toBe("ascii/064");
    expect(asciiName(1)).toBe("ascii/001");
    expect(asciiName(254)).toBe("ascii/254");
    for (const c of ASCII_CODES) expect(asciiCode(asciiName(c))).toBe(c);
    for (const bad of ["ascii/32", "ascii/032", "ascii/000", "ascii/0", "ascii/255", "ascii/abc", "tiles/light0/x", "ascii/064~rot90", "ascii/064~flipX"]) {
      expect(asciiCode(bad)).toBeNull();
      expect(isAsciiName(bad)).toBe(false);
    }
  });
  it("labels show the character and the code", () => {
    expect(asciiLabel("ascii/064")).toBe("@ 064");
    expect(asciiLabel("ascii/001")).toBe("\u263a 001");
    expect(asciiLabel("ascii/127")).toBe("\u2302 127");
    expect(asciiLabel("tiles/light0/x")).toBe("tiles/light0/x");
    expect(asciiLabel("ascii/064~rot90")).toBe("ascii/064~rot90");
  });
  it("the code page 437 table has 256 entries, unique except the blanks", () => {
    expect(CP437_CHARS).toHaveLength(256);
    expect(CP437_CHARS[0xb3]).toBe("\u2502");
    expect(CP437_CHARS[0xdb]).toBe("\u2588");
    const glyphs = ASCII_CODES.map((c) => CP437_CHARS[c]);
    expect(new Set(glyphs).size).toBe(glyphs.length);
  });
  it("usesAsciiName finds a glyph name anywhere, and not look-alikes", () => {
    expect(usesAsciiName({ a: [{ sprite: "ascii/064" }] })).toBe(true);
    expect(usesAsciiName([["tiles/light0/x", "ascii/001"]])).toBe(true);
    expect(usesAsciiName({ sprite: "ascii/032", other: "my ascii/064", n: 5, cells: new Uint8Array(4) })).toBe(false);
  });
});

describe("committed asciiAtlas.json", () => {
  const frames = atlasJson.frames as Record<string, { frame: { x: number; y: number; w: number; h: number }; sourceSize: { w: number; h: number }; pivot: { x: number; y: number } }>;
  it("has exactly the 253 named frames, 64x64, centred pivot", () => {
    expect(Object.keys(frames)).toEqual(ASCII_CODES.map(asciiName));
    for (const f of Object.values(frames)) {
      expect(f.frame.w).toBe(64);
      expect(f.frame.h).toBe(64);
      expect(f.sourceSize).toEqual({ w: 64, h: 64 });
      expect(f.pivot).toEqual({ x: 0.5, y: 0.5 });
    }
  });
  it("keeps frames inside meta.size and apart", () => {
    const { w, h } = atlasJson.meta.size;
    const taken = new Set<string>();
    for (const { frame: f } of Object.values(frames)) {
      expect(f.x + f.w).toBeLessThanOrEqual(w);
      expect(f.y + f.h).toBeLessThanOrEqual(h);
      const k = `${f.x},${f.y}`;
      expect(taken.has(k)).toBe(false);
      taken.add(k);
      expect(f.x % 64).toBe(0);
      expect(f.y % 64).toBe(0);
    }
  });
  it("credits VileR and CC BY-SA 4.0", () => {
    expect(atlasJson.meta.credits).toBe(ASCII_CREDIT);
    expect(ASCII_CREDIT).toMatch(/VileR/);
    expect(ASCII_CREDIT).toMatch(/CC BY-SA 4\.0/);
    expect(ASCII_CREDIT).toMatch(/IBM BIOS 8x8/);
  });
  it("glyphs and their mirrors pack into a 2048 atlas", () => {
    // A copy of atomic-core's shelf packer (computeLayout): padding 2 on every side, tallest first,
    // left to right in rows, and the texture doubles from 512 until everything fits.
    const PAD = 2;
    const items: { w: number; h: number }[] = [];
    for (const f of Object.values(frames)) items.push(f.sourceSize, f.sourceSize); // plain and ~flipX
    for (let i = 0; i < 200; i++) items.push({ w: 16, h: 16 });
    items.sort((a, b) => b.h - a.h);
    const fits = (size: number) => {
      let x = 0, y = 0, shelf = 0;
      for (const it of items) {
        const cw = it.w + PAD * 2, ch = it.h + PAD * 2;
        if (cw > size) return false;
        if (x + cw > size) { y += shelf; x = 0; shelf = 0; }
        if (y + ch > size) return false;
        x += cw;
        shelf = Math.max(shelf, ch);
      }
      return true;
    };
    let size = 512;
    while (size <= 4096 && !fits(size)) size *= 2;
    expect(size).toBeLessThanOrEqual(2048);
  });
});

const font = () => parseFon(readFileSync(new URL("../assets/fonts/Bm437_IBM_BIOS.FON", import.meta.url)));
const show = (rows: number[][]) => rows.map((r) => r.map((v) => (v ? "#" : ".")).join(""));

describe("bake script helpers", () => {
  it("parses the committed .FON as an 8x8 font", () => {
    const f = font();
    expect(f.width).toBe(8);
    expect(f.height).toBe(8);
    expect(f.firstChar).toBeLessThanOrEqual(1);
    expect(f.lastChar).toBeGreaterThanOrEqual(254);
  });
  it("glyph 64 is an @ and 0xDB is a full block", () => {
    expect(show(font().glyph(64))).toEqual([".#####..", "##...##.", "##.####.", "##.####.", "##.####.", "##......", ".####...", "........"]);
    expect(font().glyph(0xdb).every((r: number[]) => r.every((v) => v === 1))).toBe(true);
  });
  it("box drawing lines reach both edges of the cell", () => {
    expect(font().glyph(0xc4)[4]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]); // a horizontal line
    for (const row of font().glyph(0xb3)) expect(row).toEqual([0, 0, 0, 1, 1, 0, 0, 0]); // a vertical line
  });
  it("scaleBitmap turns each pixel into a 4x4 block", () => {
    const out = scaleBitmap([[1, 0], [0, 1]], 4);
    expect(show(out)).toEqual(["####....", "####....", "####....", "####....", "....####", "....####", "....####", "....####"]);
  });
  it("rejects a malformed font with a clear message", () => {
    expect(() => parseFon(new Uint8Array(10))).toThrow(/Malformed font file/);
    expect(() => parseFon(new Uint8Array(200))).toThrow(/no MZ signature/);
    const bytes = new Uint8Array(readFileSync(new URL("../assets/fonts/Bm437_IBM_BIOS.FON", import.meta.url)));
    expect(() => parseFon(bytes.slice(0, 0x100))).toThrow(/Malformed font file/);
  });
});

/** Decode a PNG (8-bit RGBA, no interlace, filter 0 as the bake script writes it) to its pixels. */
function decodePng(file: Uint8Array): { w: number; h: number; px: Uint8Array } {
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let p = 8, w = 0, h = 0;
  const idat: Uint8Array[] = [];
  while (p < file.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...file.slice(p + 4, p + 8));
    const data = file.slice(p + 8, p + 8 + len);
    if (type === "IHDR") { w = new DataView(data.buffer).getUint32(0); h = new DataView(data.buffer).getUint32(4); expect(data[8]).toBe(8); expect(data[9]).toBe(6); }
    if (type === "IDAT") idat.push(data);
    p += 12 + len;
  }
  const all = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of idat) { all.set(c, o); o += c.length; }
  const raw: Uint8Array = inflateSync(all);
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    expect(raw[y * (w * 4 + 1)]).toBe(0);
    px.set(raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1)), y * w * 4);
  }
  return { w, h, px };
}

describe("committed asciiAtlas.png", () => {
  const img = decodePng(new Uint8Array(readFileSync(new URL("../assets/asciiAtlas.png", import.meta.url))));
  it("matches meta.size", () => {
    expect(img.w).toBe(atlasJson.meta.size.w);
    expect(img.h).toBe(atlasJson.meta.size.h);
  });
  it("is pure white where opaque and fully transparent elsewhere", () => {
    let opaque = 0, bad = 0;
    for (let i = 0; i < img.px.length; i += 4) {
      const [r, g, b, a] = [img.px[i], img.px[i + 1], img.px[i + 2], img.px[i + 3]];
      if (a === 255) { opaque++; if (r !== 255 || g !== 255 || b !== 255) bad++; }
      else if (r || g || b || a) bad++;
    }
    expect(bad).toBe(0);
    expect(opaque).toBeGreaterThan(10000);
  });
  it("draws the font's pixels: every frame equals its glyph scaled 8x", () => {
    const f = font();
    for (const code of [1, 64, 179, 196, 219, 254]) {
      const fr = (atlasJson.frames as Record<string, { frame: { x: number; y: number } }>)[asciiName(code)].frame;
      const want = scaleBitmap(f.glyph(code), 8);
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) expect(img.px[((fr.y + y) * img.w + fr.x + x) * 4 + 3]).toBe(want[y][x] ? 255 : 0);
    }
  });
  it("encodePng round trips pixels", () => {
    const px = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0]);
    const back = decodePng(new Uint8Array(encodePng(2, 1, px)));
    expect([back.w, back.h, ...back.px]).toEqual([2, 1, ...px]);
  });
});
