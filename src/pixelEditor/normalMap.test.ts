import { describe, expect, it } from "vitest";
import {
  bumpShade,
  clampTileBump,
  decodeAxis,
  encodeAxis,
  heightsFromRgba,
  isFlat,
  shadeTileRgba,
  sobelNormals,
  textureAxes,
  type Vec3,
} from "./normalMap";

/** Heights from a function of (x, y). */
function heights(w: number, h: number, f: (x: number, y: number) => number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = f(x, y);
  return out;
}
const px = (n: Uint8ClampedArray, w: number, x: number, y: number) => Array.from(n.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

describe("clampTileBump", () => {
  it("returns 1 for anything that isn't a finite number", () => {
    for (const v of [undefined, null, "2", NaN, Infinity, -Infinity, {}]) expect(clampTileBump(v)).toBe(1);
  });
  it("rounds to 0.25 and clamps to [0, 4]", () => {
    expect(clampTileBump(0.3)).toBe(0.25);
    expect(clampTileBump(0.4)).toBe(0.5);
    expect(clampTileBump(-1)).toBe(0);
    expect(clampTileBump(9)).toBe(4);
    expect(clampTileBump(2)).toBe(2);
  });
});

describe("heightsFromRgba", () => {
  it("reads R/255, with alpha < 128 as 0", () => {
    const data = [255, 0, 0, 255, 51, 9, 9, 128, 255, 255, 255, 127, 200, 0, 0, 0];
    expect(Array.from(heightsFromRgba(data, 2, 2))).toEqual([1, Math.fround(51 / 255), 0, 0]);
  });
});

describe("encodeAxis / decodeAxis", () => {
  it("0 is exactly 128 and back", () => {
    expect(encodeAxis(0)).toBe(128);
    expect(decodeAxis(128)).toBe(0);
  });
  it("±1 is 255 / 1 and back", () => {
    expect(encodeAxis(1)).toBe(255);
    expect(encodeAxis(-1)).toBe(1);
    expect(decodeAxis(255)).toBe(1);
    expect(decodeAxis(1)).toBe(-1);
  });
  it("clamps beyond ±1", () => {
    expect(encodeAxis(5)).toBe(255);
    expect(encodeAxis(-5)).toBe(1);
  });
});

describe("sobelNormals", () => {
  it("is flat for any constant height", () => {
    for (const c of [0, 0.5, 1]) {
      const n = sobelNormals(heights(4, 3, () => c), 4, 3, 1);
      expect(n.length).toBe(48);
      for (let i = 0; i < n.length; i += 4) expect(Array.from(n.slice(i, i + 4))).toEqual([128, 128, 255, 255]);
    }
  });
  it("a ramp rising to the right faces −u (R < 128, G = 128)", () => {
    const w = 8;
    const n = sobelNormals(heights(w, 4, (x) => x / 8), w, 4, 1);
    const [r, g] = px(n, w, 3, 1);
    expect(r).toBeLessThan(128);
    expect(g).toBe(128);
  });
  it("a ramp rising downward on the canvas faces +v (G > 128)", () => {
    const h = 8;
    const n = sobelNormals(heights(4, h, (_x, y) => y / 8), 4, h, 1);
    const [r, g] = px(n, 4, 1, 3);
    expect(g).toBeGreaterThan(128);
    expect(r).toBe(128);
  });
  it("wraps at the tile edges", () => {
    const w = 6;
    const n = sobelNormals(heights(w, 3, (x) => (x === 0 ? 1 : 0)), w, 3, 1);
    // x = w−1: its right neighbour (x = 0, wrapped) is high, so it rises to the right.
    expect(px(n, w, w - 1, 1)[0]).toBeLessThan(128);
    // x = 1: its left neighbour is high.
    expect(px(n, w, 1, 1)[0]).toBeGreaterThan(128);
    // x = 3 sees no change.
    expect(px(n, w, 3, 1)[0]).toBe(128);
  });
  it("bump 0 is flat", () => {
    const n = sobelNormals(heights(8, 4, (x) => x / 8), 8, 4, 0);
    expect(isFlat(n)).toBe(true);
  });
  it("bump 2 tilts more than bump 1", () => {
    const hs = heights(8, 4, (x) => x / 8);
    const r1 = px(sobelNormals(hs, 8, 4, 1), 8, 3, 1)[0];
    const r2 = px(sobelNormals(hs, 8, 4, 2), 8, 3, 1)[0];
    expect(r2).toBeLessThan(r1);
  });
  it("an empty tile gives an empty array", () => {
    expect(sobelNormals(new Float32Array(0), 0, 0, 1).length).toBe(0);
  });
});

describe("isFlat", () => {
  it("is true only when every R and G is 128", () => {
    expect(isFlat(new Uint8ClampedArray([128, 128, 255, 255, 128, 128, 0, 0]))).toBe(true);
    expect(isFlat(new Uint8ClampedArray([128, 128, 255, 255, 128, 129, 255, 255]))).toBe(false);
    expect(isFlat(new Uint8ClampedArray([127, 128, 255, 255]))).toBe(false);
    expect(isFlat(new Uint8ClampedArray(0))).toBe(true);
  });
});

describe("textureAxes", () => {
  it("mirrors the shader's rotation", () => {
    expect(textureAxes(0)).toEqual({ t: [1, 0], b: [0, 1] });
    expect(textureAxes(1)).toEqual({ t: [0, 1], b: [-1, 0] });
    expect(textureAxes(2)).toEqual({ t: [-1, 0], b: [0, -1] });
    expect(textureAxes(3)).toEqual({ t: [0, -1], b: [1, 0] });
  });
  it("keeps handedness (t × b = +1)", () => {
    for (const r of [0, 1, 2, 3] as const) {
      const { t, b } = textureAxes(r);
      expect(t[0] * b[1] - t[1] * b[0]).toBe(1);
    }
  });
});

describe("bumpShade", () => {
  const T: Vec3 = [1, 0, 0];
  const B: Vec3 = [0, 1, 0];
  const N: Vec3 = [0, 0, 1];
  it("a flat normal is exactly 1 for any frame and light", () => {
    expect(bumpShade([0, 0], 1, T, B, N, [0, 0.5, 1])).toBe(1);
    expect(bumpShade([0, 0], 2, [0, 0, -1], [0, 1, 0], [1, 0, 0], [3, -2, 0.1])).toBe(1);
  });
  it("amount 0 is exactly 1", () => {
    expect(bumpShade([0.6, -0.4], 0, T, B, N, [0, 0.5, 1])).toBe(1);
  });
  it("tilted toward the light is brighter, away is darker", () => {
    expect(bumpShade([0, 0.5], 1, T, B, N, [0, 0.5, 1])).toBeGreaterThan(1);
    expect(bumpShade([0, -0.5], 1, T, B, N, [0, 0.5, 1])).toBeLessThan(1);
  });
  it("is clamped to [0, 2]", () => {
    // Light grazing the face from +x; normal tilted fully toward / away from it.
    const toward = bumpShade([1, 0], 4, T, B, N, [1, 0, -0.2]);
    const away = bumpShade([-1, 0], 4, T, B, N, [1, 0, 0.2]);
    expect(toward).toBeLessThanOrEqual(2);
    expect(toward).toBeGreaterThan(1.5);
    expect(away).toBeGreaterThanOrEqual(0);
    expect(away).toBeLessThan(0.5);
    expect(bumpShade([1, 0], 50, T, B, N, [1, 0, -0.9])).toBe(2);
    expect(bumpShade([-1, 0], 50, T, B, N, [1, 0, 0.9])).toBe(0);
  });
  it("a rotated frame lights a texel like rotation 0 with the light turned to match", () => {
    // Plane axes in 3D: plane +u = X, plane +v = Y, normal Z.
    const plane = (a: [number, number]): Vec3 => [a[0], a[1], 0];
    const n: [number, number] = [0.4, -0.3];
    const r0 = textureAxes(0);
    const r1 = textureAxes(1);
    const light0: Vec3 = [0.3, 0.8, 1];
    // The same light expressed in the rotated texture frame: its texture-axis components match.
    const tl = light0[0] * r0.t[0] + light0[1] * r0.t[1];
    const bl = light0[0] * r0.b[0] + light0[1] * r0.b[1];
    const light1: Vec3 = [tl * r1.t[0] + bl * r1.b[0], tl * r1.t[1] + bl * r1.b[1], light0[2]];
    const s0 = bumpShade(n, 1, plane(r0.t), plane(r0.b), N, light0);
    const s1 = bumpShade(n, 1, plane(r1.t), plane(r1.b), N, light1);
    expect(s1).toBeCloseTo(s0, 12);
    expect(s0).not.toBe(1);
  });
});

describe("shadeTileRgba", () => {
  it("flat normals return the colour unchanged, alpha preserved", () => {
    const colour = [10, 200, 30, 77, 255, 0, 128, 0];
    const normals = [128, 128, 255, 255, 128, 128, 255, 255];
    expect(Array.from(shadeTileRgba(colour, normals, 2, 1))).toEqual(colour);
  });
  it("shades tilted texels and keeps alpha", () => {
    const colour = [100, 100, 100, 200, 100, 100, 100, 50];
    const normals = [128, 200, 255, 255, 128, 56, 255, 255]; // up (toward the torch), down
    const out = shadeTileRgba(colour, normals, 2, 1);
    expect(out[0]).toBeGreaterThan(100);
    expect(out[4]).toBeLessThan(100);
    expect(out[3]).toBe(200);
    expect(out[7]).toBe(50);
  });
});
