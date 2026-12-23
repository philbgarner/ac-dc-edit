/**
 * Sky images: from the files a user picks to PNG data URLs, from stored faces to decoded images, and
 * from those to the cube texture the first-person view shows (see src/model/sky.ts).
 */
import * as THREE from "three";
import { SKY_FACE_LABELS, SKY_FACES, SKY_FACE_SIZE, type SkyFace } from "../model/sky";

export type SkyImage = HTMLCanvasElement | ImageBitmap;
export type SkyImages = Partial<Record<SkyFace, SkyImage>>;

function canvasOf(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't get a 2D canvas");
  return { canvas, ctx };
}

/** A picked file → a square PNG data URL of at most SKY_FACE_SIZE pixels. Throws a readable Error. */
export async function skyFaceFromFile(file: Blob): Promise<string> {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) throw new Error("Not an image this browser can read (use PNG, JPEG or WebP)");
  try {
    if (img.width !== img.height) throw new Error(`Sky images must be square (this one is ${img.width}x${img.height})`);
    const size = Math.min(img.width, SKY_FACE_SIZE);
    const { canvas, ctx } = canvasOf(size);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, size, size);
    return canvas.toDataURL("image/png");
  } finally {
    img.close();
  }
}

/** Decode a sky's faces, one at a time. `urlOf` turns a stored face into something fetch() reads (default: it already is). */
export async function decodeSky(faces: Partial<Record<SkyFace, string>>, urlOf: (v: string) => string = (v) => v): Promise<SkyImages> {
  const out: SkyImages = {};
  for (const face of SKY_FACES) {
    const value = faces[face];
    if (!value) continue;
    try {
      const res = await fetch(urlOf(value));
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      out[face] = await createImageBitmap(await res.blob());
    } catch (e) {
      throw new Error(`couldn't load sky image ${value.startsWith("data:") ? SKY_FACE_LABELS[face] : value} (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  return out;
}

/**
 * What three.js draws in each compass direction: it mirrors a cube texture's east and west, so its +x
 * image is the one seen looking west. Up and down turn half round, so they join the side images the
 * usual way: Up's bottom edge meets North's top, and Down's top edge meets North's bottom.
 */
const CUBE_SLOTS: readonly { face: SkyFace; turned?: boolean }[] = [{ face: "nx" }, { face: "px" }, { face: "py", turned: true }, { face: "ny", turned: true }, { face: "pz" }, { face: "nz" }];

/** The cube texture of a sky, missing faces filled with `background`; null when it has no images. The caller disposes it. */
export function buildSkyTexture(images: SkyImages, background: string): THREE.CubeTexture | null {
  const given = SKY_FACES.flatMap((f) => images[f] ?? []);
  if (!given.length) return null;
  // A cube's six images must have one size.
  const size = Math.max(...given.map((i) => i.width));
  const tex = new THREE.CubeTexture(CUBE_SLOTS.map(({ face, turned }) => {
    const { canvas, ctx } = canvasOf(size);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, size, size);
    const img = images[face];
    if (turned) ctx.setTransform(-1, 0, 0, -1, size, size);
    if (img) ctx.drawImage(img, 0, 0, size, size);
    return canvas;
  }));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
