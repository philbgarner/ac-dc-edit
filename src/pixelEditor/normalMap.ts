// Height maps → tangent-space normal maps for texture-pack tiles (bump lighting), and CPU
// references of atomic-core's NORMAL_MAP shader (the tangent-axis rotation and the torch shade).
// Pure: no DOM.
//
// Normal encoding (atomic-core `normalAtlas`): R = 128 + round(x·127), G = 128 + round(y·127),
// +x = texture right, +y = texture up (the image's −y). 128 decodes to exactly 0, so (128,128)
// is flat.

export type Vec3 = [number, number, number];

/** Texels of rise from black to white at bump 1. */
export const BUMP_DEPTH = 2;

export const TILE_BUMP_MIN = 0;
export const TILE_BUMP_MAX = 4;
export const TILE_BUMP_STEP = 0.25;

/** A tile's bump strength: 1 for anything that isn't a finite number, else rounded to 0.25 in [0, 4]. */
export function clampTileBump(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 1;
  const stepped = Math.round(v / TILE_BUMP_STEP) * TILE_BUMP_STEP;
  return Math.min(TILE_BUMP_MAX, Math.max(TILE_BUMP_MIN, stepped));
}

/** Heights 0..1 from RGBA bytes (R = height); a pixel with alpha < 128 is 0 (transparent = low). */
export function heightsFromRgba(data: ArrayLike<number>, w: number, h: number): Float32Array {
  const n = w * h;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = data[i * 4 + 3] < 128 ? 0 : data[i * 4] / 255;
  }
  return out;
}

/** One normal component (−1..1, clamped) as a byte 1..255; 0 → 128. */
export function encodeAxis(v: number): number {
  return 128 + Math.round(Math.max(-1, Math.min(1, v)) * 127);
}

/** A byte back to a normal component: (b − 128) / 127. */
export function decodeAxis(b: number): number {
  return (b - 128) / 127;
}

/**
 * Sobel normals for one tile, wrapping at both edges (so tiling walls have no seams). Returns RGBA
 * of length w·h·4: [encodeAxis(x), encodeAxis(y), round(z·255), 255]. `bump` goes through
 * `clampTileBump`; 0 (or any constant height) is flat [128,128,255,255].
 */
export function sobelNormals(heights: Float32Array, w: number, h: number, bump: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  if (w <= 0 || h <= 0) return out;
  const hAt = (x: number, y: number): number => heights[((y % h + h) % h) * w + ((x % w + w) % w)];
  const k = BUMP_DEPTH * clampTileBump(bump);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx =
        (hAt(x + 1, y - 1) + 2 * hAt(x + 1, y) + hAt(x + 1, y + 1)
          - hAt(x - 1, y - 1) - 2 * hAt(x - 1, y) - hAt(x - 1, y + 1)) / 4;
      const gy =
        (hAt(x - 1, y + 1) + 2 * hAt(x, y + 1) + hAt(x + 1, y + 1)
          - hAt(x - 1, y - 1) - 2 * hAt(x, y - 1) - hAt(x + 1, y - 1)) / 4;
      // Texture up is canvas −y, so the y component is +k·gy.
      const nx = -k * gx;
      const ny = k * gy;
      const len = Math.sqrt(nx * nx + ny * ny + 1);
      const o = (y * w + x) * 4;
      out[o] = encodeAxis(nx / len);
      out[o + 1] = encodeAxis(ny / len);
      out[o + 2] = Math.round((1 / len) * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

/** True when every pixel's R and G are 128 (no tilt anywhere). */
export function isFlat(normals: Uint8ClampedArray): boolean {
  for (let i = 0; i < normals.length; i += 4) {
    if (normals[i] !== 128 || normals[i + 1] !== 128) return false;
  }
  return true;
}

/**
 * CPU mirror of the vertex shader's tangent frame: the texture +u (t) and +v (b) axes in plane-axis
 * coordinates (plane +u = [1,0], +v = [0,1]) for a quarter-turn UV rotation.
 */
export function textureAxes(rot: 0 | 1 | 2 | 3): { t: [number, number]; b: [number, number] } {
  switch (rot) {
    case 1: return { t: [0, 1], b: [-1, 0] };
    case 2: return { t: [-1, 0], b: [0, -1] };
    case 3: return { t: [0, -1], b: [1, 0] };
    default: return { t: [1, 0], b: [0, 1] };
  }
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (v: Vec3): Vec3 => {
  const l = Math.sqrt(dot(v, v));
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};

/**
 * CPU mirror of the fragment shader's bump shade: the factor a texel with tangent normal xy `n`
 * is multiplied by, for a face frame (T, B, N) and a direction to the light. 1 = unchanged.
 * Like the shader, a texel whose scaled tilt is zero (n = [0,0] or amount 0) returns exactly 1.
 */
export function bumpShade(
  n: [number, number],
  amount: number,
  frameT: Vec3,
  frameB: Vec3,
  frameN: Vec3,
  toLight: Vec3,
): number {
  const bx = n[0] * amount;
  const by = n[1] * amount;
  if (bx === 0 && by === 0) return 1;
  const z0 = Math.sqrt(Math.max(0, 1 - (n[0] * n[0] + n[1] * n[1])));
  const nT = normalize([bx, by, Math.max(z0, 0.001)]);
  const nV = normalize([
    frameT[0] * nT[0] + frameB[0] * nT[1] + frameN[0] * nT[2],
    frameT[1] * nT[0] + frameB[1] * nT[1] + frameN[1] * nT[2],
    frameT[2] * nT[0] + frameB[2] * nT[1] + frameN[2] * nT[2],
  ]);
  const nF = normalize(frameN);
  const L = normalize(toLight);
  return Math.min(2, Math.max(0, 1 + dot(nV, L) - dot(nF, L)));
}

/**
 * The texture pack editor's "Lit" view: the colour tile shaded as a head-on wall with the torch
 * above (frame T = +x, B = +y, N = +z; light toward [0, 0.5, 1]). Alpha is copied.
 */
export function shadeTileRgba(
  colour: ArrayLike<number>,
  normals: ArrayLike<number>,
  w: number,
  h: number,
): Uint8ClampedArray {
  const n = w * h;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const s = bumpShade(
      [decodeAxis(normals[o]), decodeAxis(normals[o + 1])],
      1,
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0, 0.5, 1],
    );
    out[o] = Math.round(colour[o] * s);
    out[o + 1] = Math.round(colour[o + 1] * s);
    out[o + 2] = Math.round(colour[o + 2] * s);
    out[o + 3] = colour[o + 3];
  }
  return out;
}
