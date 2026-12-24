import { describe, expect, it } from "vitest";
import { buildMipLevel, type MipRect } from "atomic-core";

type Px = [number, number, number, number];
const CLEAR: Px = [0, 0, 0, 0];
const BLACK: Px = [0, 0, 0, 255];
const WHITE: Px = [255, 255, 255, 255];

/** An RGBA image from a colour per pixel. */
function image(w: number, h: number, at: (x: number, y: number) => Px): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(at(x, y), (y * w + x) * 4);
  return data;
}
const texel = (l: { data: Uint8ClampedArray; width: number }, x: number, y: number) =>
  Array.from(l.data.slice((y * l.width + x) * 4, (y * l.width + x) * 4 + 4));
const ALL: MipRect[] = [{ x: 0, y: 0, w: 4, h: 4 }];
/** A 4x4 image whose top-left 2x2 block holds these four pixels; the rest repeats the first. */
const block = (px: Px[]) => image(4, 4, (x, y) => (x < 2 && y < 2 ? px[y * 2 + x] : px[0]));

describe("buildMipLevel: colour", () => {
  it("averages a block", () => {
    const l = buildMipLevel(block([[200, 0, 0, 255], [100, 0, 0, 255], [90, 0, 0, 255], [10, 0, 0, 255]]), 4, 4, ALL, 1, "colour");
    expect([l.width, l.height]).toEqual([2, 2]);
    expect(texel(l, 0, 0)).toEqual([100, 0, 0, 255]);
  });

  it("half black, half white blocks turn even grey", () => {
    const l = buildMipLevel(image(4, 4, (x, y) => ((x + y) % 2 ? WHITE : BLACK)), 4, 4, ALL, 1, "colour");
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) expect(texel(l, x, y)).toEqual([128, 128, 128, 255]);
  });

  it("clear pixels lower the alpha, never the colour", () => {
    const red: Px = [200, 40, 20, 255];
    expect(texel(buildMipLevel(block([red, red, CLEAR, CLEAR]), 4, 4, ALL, 1, "colour"), 0, 0)).toEqual([200, 40, 20, 128]);
    expect(texel(buildMipLevel(block([red, CLEAR, CLEAR, CLEAR]), 4, 4, ALL, 1, "colour"), 0, 0)).toEqual([200, 40, 20, 64]);
    expect(texel(buildMipLevel(image(4, 4, () => CLEAR), 4, 4, ALL, 1, "colour"), 0, 0)).toEqual(CLEAR);
  });

  it("a tile that is faint all over keeps its alpha", () => {
    const l = buildMipLevel(image(4, 4, () => [10, 20, 30, 100]), 4, 4, ALL, 1, "colour");
    expect(texel(l, 1, 1)).toEqual([10, 20, 30, 100]);
  });

  it("level 2 averages all 16 pixels of a 4x4", () => {
    const l = buildMipLevel(image(4, 4, (x, y) => [(y * 4 + x) * 10, 0, 0, 255]), 4, 4, ALL, 2, "colour");
    expect([l.width, l.height]).toEqual([1, 1]);
    expect(texel(l, 0, 0)).toEqual([75, 0, 0, 255]);
  });

  it("never mixes two sprites or fades their edges", () => {
    const RED: Px = [255, 0, 0, 255];
    const BLUE: Px = [0, 0, 255, 255];
    const rects: MipRect[] = [{ x: 2, y: 2, w: 8, h: 8 }, { x: 14, y: 2, w: 8, h: 8 }];
    const inside = (r: MipRect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
    const src = image(32, 16, (x, y) => (inside(rects[0], x, y) ? RED : inside(rects[1], x, y) ? BLUE : CLEAR));
    for (const level of [1, 2] as const) {
      const s = 1 << level;
      const l = buildMipLevel(src, 32, 16, rects, level, "colour");
      const touches = (r: MipRect, tx: number, ty: number) =>
        tx * s < r.x + r.w && (tx + 1) * s > r.x && ty * s < r.y + r.h && (ty + 1) * s > r.y;
      for (let ty = 0; ty < l.height; ty++) for (let tx = 0; tx < l.width; tx++) {
        const want = touches(rects[0], tx, ty) ? RED : touches(rects[1], tx, ty) ? BLUE : CLEAR;
        expect(texel(l, tx, ty)).toEqual(want);
      }
    }
  });

  it("each channel stays between its block's lowest and highest", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256;
    const src = image(16, 16, () => [rnd(), rnd(), rnd(), 255]);
    for (const level of [1, 2] as const) {
      const s = 1 << level;
      const l = buildMipLevel(src, 16, 16, [{ x: 0, y: 0, w: 16, h: 16 }], level, "colour");
      for (let ty = 0; ty < l.height; ty++) for (let tx = 0; tx < l.width; tx++) for (let c = 0; c < 4; c++) {
        const vs: number[] = [];
        for (let y = ty * s; y < (ty + 1) * s; y++) for (let x = tx * s; x < (tx + 1) * s; x++) vs.push(src[(y * 16 + x) * 4 + c]);
        expect(texel(l, tx, ty)[c]).toBeGreaterThanOrEqual(Math.min(...vs));
        expect(texel(l, tx, ty)[c]).toBeLessThanOrEqual(Math.max(...vs));
      }
    }
  });
});

describe("buildMipLevel: normal", () => {
  const n = (r: number): Px => [r, 128, 255, 255];
  it("averages, so opposite slopes cancel to flat", () => {
    const red = (rs: number[]) => texel(buildMipLevel(block(rs.map(n)), 4, 4, ALL, 1, "normal"), 0, 0)[0];
    expect(red([188, 68, 188, 68])).toBe(128);
    expect(red([128, 128, 128, 128])).toBe(128);
    expect(red([255, 128, 128, 128])).toBe(160);
  });

  it("is flat outside every sprite", () => {
    const l = buildMipLevel(image(8, 8, () => n(255)), 8, 8, ALL, 1, "normal");
    expect(texel(l, 3, 3)).toEqual([128, 128, 255, 255]);
    expect(texel(l, 0, 0)).toEqual([255, 128, 255, 255]);
  });
});
