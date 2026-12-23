import { afterEach, describe, expect, it, vi } from "vitest";
import type { TextureAtlasJson } from "atomic-core";
import { planNormalFrames } from "./normalAtlas";

type Frame = TextureAtlasJson["frames"][string];
const frame = (x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}): Frame =>
  ({
    frame: { x, y, w, h },
    rotated: false,
    trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w, h },
    sourceSize: { w, h },
    pivot: { x: 0.5, y: 0.5 },
    ...extra,
  }) as Frame;

/** A W×H opaque height image: white where `bright`, else black. */
function heightImage(W: number, H: number, bright: (x: number, y: number) => boolean) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const v = bright(x, y) ? 255 : 0;
      data[o] = v;
      data[o + 1] = v;
      data[o + 2] = v;
      data[o + 3] = 255;
    }
  return { data, width: W, height: H };
}

// Two 4×4 frames side by side: "bumpy" (bright column at x = 1) and "flat" (all black).
const img = heightImage(8, 4, (x) => x === 1);
const rects: Record<string, { x: number; y: number; w: number; h: number }> = {
  bumpy: { x: 32, y: 16, w: 4, h: 4 },
  flat: { x: 40, y: 16, w: 4, h: 4 },
  big: { x: 0, y: 0, w: 8, h: 8 },
  outside: { x: 50, y: 0, w: 4, h: 4 },
};
const spriteRect = (n: string) => rects[n] ?? null;

afterEach(() => vi.restoreAllMocks());

describe("planNormalFrames", () => {
  it("places a bumpy frame at its sprite rect", () => {
    const plan = planNormalFrames({ bumpy: frame(0, 0, 4, 4) }, img, spriteRect);
    expect(plan).toHaveLength(1);
    const p = plan[0];
    expect([p.name, p.dx, p.dy, p.w, p.h]).toEqual(["bumpy", 32, 16, 4, 4]);
    expect(p.normals.length).toBe(64);
    // Pixel (0, 0): its right neighbour is the bright column → tilts toward −u.
    expect(p.normals[0]).toBeLessThan(128);
  });

  it("skips names that aren't packed", () => {
    expect(planNormalFrames({ nope: frame(0, 0, 4, 4) }, img, spriteRect)).toEqual([]);
  });

  it("skips a size mismatch (trimmed or rotated import)", () => {
    expect(planNormalFrames({ big: frame(0, 0, 4, 4) }, img, spriteRect)).toEqual([]);
  });

  it("skips a frame outside the height image, warning once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(planNormalFrames({ outside: frame(6, 0, 4, 4) }, img, spriteRect)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("outside");
  });

  it("skips a flat frame", () => {
    expect(planNormalFrames({ flat: frame(4, 0, 4, 4) }, img, spriteRect)).toEqual([]);
  });

  it("reads bump from the frame (0 → flat → skipped; 2 tilts more than 1)", () => {
    expect(planNormalFrames({ bumpy: frame(0, 0, 4, 4, { bump: 0 }) }, img, spriteRect)).toEqual([]);
    const one = planNormalFrames({ bumpy: frame(0, 0, 4, 4) }, img, spriteRect)[0].normals[0];
    const two = planNormalFrames({ bumpy: frame(0, 0, 4, 4, { bump: 2 }) }, img, spriteRect)[0].normals[0];
    expect(two).toBeLessThan(one);
  });

  it("keeps frame order", () => {
    const img2 = heightImage(8, 4, (x) => x === 1 || x === 5);
    const plan = planNormalFrames({ flat: frame(4, 0, 4, 4), bumpy: frame(0, 0, 4, 4) }, img2, spriteRect);
    expect(plan.map((p) => [p.name, p.dx])).toEqual([["flat", 40], ["bumpy", 32]]);
  });
});
