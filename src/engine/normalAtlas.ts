/**
 * The normal atlas for atomic-core's bump lighting (`normalAtlas`): the texture pack's heights,
 * turned into Sobel normals and drawn at each pack sprite's rect in the packed atlas, so it has
 * exactly the packed texture's layout. Everything else (padding, built-in tiles, flat tiles) is
 * flat (128,128,255).
 */
import type { PackedAtlas, TextureAtlasJson } from "atomic-core";
import { heightsFromRgba, isFlat, sobelNormals } from "../pixelEditor/normalMap";
import { decodeRawImage } from "./rawImage";

/** The texture pack's height image and the frames that lay it out (the colour atlas's frames). */
export interface HeightSource {
  imageUrl: string;
  frames: TextureAtlasJson["frames"];
}

/** buildNormalAtlas couldn't fetch or decode the height image (the message says why). */
export class HeightLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HeightLoadError";
  }
}

export interface NormalFramePlacement {
  name: string;
  dx: number;
  dy: number;
  w: number;
  h: number;
  normals: Uint8ClampedArray;
}

/**
 * Pure: for each frame (in order) with a packed sprite of the same size, its normals from the
 * height image, placed at the sprite's rect. Skips frames that aren't packed, trimmed or rotated
 * frames (size mismatch), frames outside the height image (one warning per name) and flat ones.
 */
export function planNormalFrames(
  frames: TextureAtlasJson["frames"],
  heightRgba: { data: ArrayLike<number>; width: number; height: number },
  spriteRect: (name: string) => { x: number; y: number; w: number; h: number } | null,
): NormalFramePlacement[] {
  const out: NormalFramePlacement[] = [];
  const warned = new Set<string>();
  for (const [name, f] of Object.entries(frames)) {
    const r = spriteRect(name);
    if (!r) continue;
    const { x, y, w, h } = f.frame;
    if (w !== r.w || h !== r.h) continue;
    if (x < 0 || y < 0 || x + w > heightRgba.width || y + h > heightRgba.height) {
      if (!warned.has(name)) {
        warned.add(name);
        console.warn(`Texture pack height: frame "${name}" lies outside the height image; drawn flat`);
      }
      continue;
    }
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let row = 0; row < h; row++) {
      const src = ((y + row) * heightRgba.width + x) * 4;
      for (let i = 0; i < w * 4; i++) rgba[row * w * 4 + i] = heightRgba.data[src + i];
    }
    const bump = (f as { bump?: unknown }).bump;
    const normals = sobelNormals(heightsFromRgba(rgba, w, h), w, h, typeof bump === "number" ? bump : 1);
    if (isFlat(normals)) continue;
    out.push({ name, dx: r.x, dy: r.y, w, h, normals });
  }
  return out;
}

/**
 * The normal atlas for `packed` from the pack's heights, or null when no packed tile has a
 * non-flat height. Rejects with a HeightLoadError when the height image can't be fetched or decoded.
 */
export async function buildNormalAtlas(packed: PackedAtlas, heights: HeightSource): Promise<HTMLCanvasElement | null> {
  let bitmap: ImageBitmap;
  try {
    const res = await fetch(heights.imageUrl);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    bitmap = await decodeRawImage(await res.blob());
  } catch (e) {
    throw new HeightLoadError(e instanceof Error ? e.message : String(e));
  }
  try {
    const scratch = document.createElement("canvas");
    scratch.width = bitmap.width;
    scratch.height = bitmap.height;
    const sctx = scratch.getContext("2d", { willReadFrequently: true })!;
    sctx.drawImage(bitmap, 0, 0);
    const img = sctx.getImageData(0, 0, Math.max(1, bitmap.width), Math.max(1, bitmap.height));
    const W = packed.texture.width;
    const H = packed.texture.height;
    const spriteRect = (name: string) => {
      const sp = packed.getByName(name);
      if (!sp) return null;
      return { x: Math.round(sp.uvX * W), y: Math.round(sp.uvY * H), w: Math.round(sp.uvW * W), h: Math.round(sp.uvH * H) };
    };
    const plan = planNormalFrames(heights.frames, img, spriteRect);
    if (!plan.length) return null;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "rgb(128,128,255)";
    ctx.fillRect(0, 0, W, H);
    for (const p of plan) ctx.putImageData(new ImageData(new Uint8ClampedArray(p.normals), p.w, p.h), p.dx, p.dy);
    return canvas;
  } finally {
    bitmap.close();
  }
}
