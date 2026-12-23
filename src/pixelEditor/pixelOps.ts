export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function hexToRgba(hex: string, alpha = 255): RGBA {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return { r, g, b, a: alpha };
}

export function rgbaToHex({ r, g, b }: RGBA): string {
  const toHex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export const ERASE_COLOR: RGBA = { r: 0, g: 0, b: 0, a: 0 };

function setPixel(data: Uint8ClampedArray, w: number, x: number, y: number, color: RGBA) {
  const i = (y * w + x) * 4;
  data[i] = color.r;
  data[i + 1] = color.g;
  data[i + 2] = color.b;
  data[i + 3] = color.a;
}

function getPixel(data: Uint8ClampedArray, w: number, x: number, y: number): RGBA {
  const i = (y * w + x) * 4;
  return { r: data[i], g: data[i + 1], b: data[i + 2], a: data[i + 3] };
}

function samePixel(a: RGBA, b: RGBA): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

/** Real 4-connected flood fill (iterative, no recursion) over the target color region. */
export function floodFill(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  color: RGBA,
): void {
  const { width, height } = ctx.canvas;
  if (startX < 0 || startY < 0 || startX >= width || startY >= height) return;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const target = getPixel(data, width, startX, startY);
  if (samePixel(target, color)) return;

  const stack: [number, number][] = [[startX, startY]];
  while (stack.length > 0) {
    const [x, y] = stack.pop()!;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    if (!samePixel(getPixel(data, width, x, y), target)) continue;
    setPixel(data, width, x, y, color);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }

  ctx.putImageData(imageData, 0, 0);
}

/** Fills an axis-aligned rectangle (inclusive) with a solid color — used by the marquee tool on release. */
export function fillRect(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: RGBA,
): void {
  const { width, height } = ctx.canvas;
  const minX = Math.max(0, Math.min(x0, x1));
  const maxX = Math.min(width - 1, Math.max(x0, x1));
  const minY = Math.max(0, Math.min(y0, y1));
  const maxY = Math.min(height - 1, Math.max(y0, y1));

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) setPixel(data, width, x, y, color);
  }
  ctx.putImageData(imageData, 0, 0);
}

/** Paints a single pixel — used for one-off clicks (brush/eraser without drag). */
export function paintPixel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: RGBA,
): void {
  const { width, height } = ctx.canvas;
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const imageData = ctx.getImageData(x, y, 1, 1);
  setPixel(imageData.data, 1, 0, 0, color);
  ctx.putImageData(imageData, x, y);
}

/** Bresenham line between two pixel coords, so fast drag strokes don't leave gaps. */
export function paintLine(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: RGBA,
): void {
  const { width, height } = ctx.canvas;
  const minX = Math.max(0, Math.min(x0, x1));
  const maxX = Math.min(width - 1, Math.max(x0, x1));
  const minY = Math.max(0, Math.min(y0, y1));
  const maxY = Math.min(height - 1, Math.max(y0, y1));
  if (maxX < minX || maxY < minY) return;

  const regionW = maxX - minX + 1;
  const regionH = maxY - minY + 1;
  const imageData = ctx.getImageData(minX, minY, regionW, regionH);
  const data = imageData.data;

  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;

  const plot = (px: number, py: number) => {
    if (px < minX || py < minY || px > maxX || py > maxY) return;
    setPixel(data, regionW, px - minX, py - minY, color);
  };

  for (;;) {
    plot(x, y);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }

  ctx.putImageData(imageData, minX, minY);
}

/**
 * Snap every opaque pixel to the nearest palette colour (squared RGB
 * distance); semi-transparent pixels become fully opaque or clear at 50%.
 * Handy after pasting art made outside the Roguelike palette.
 */
export function quantizeToPalette(ctx: CanvasRenderingContext2D, palette: string[]): void {
  if (!palette.length) return;
  const { width, height } = ctx.canvas;
  const pal = palette.map((h) => hexToRgba(h));
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; continue; }
    let best = pal[0], bestD = Infinity;
    for (const p of pal) {
      const dr = d[i] - p.r, dg = d[i + 1] - p.g, db = d[i + 2] - p.b;
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bestD) { bestD = dist; best = p; }
    }
    d[i] = best.r; d[i + 1] = best.g; d[i + 2] = best.b; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/** Mirror the canvas in place. */
export function flipCanvas(ctx: CanvasRenderingContext2D, axis: "h" | "v"): void {
  const { width, height } = ctx.canvas;
  const copy = document.createElement("canvas");
  copy.width = width;
  copy.height = height;
  copy.getContext("2d")!.drawImage(ctx.canvas, 0, 0);
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  if (axis === "h") { ctx.translate(width, 0); ctx.scale(-1, 1); }
  else { ctx.translate(0, height); ctx.scale(1, -1); }
  ctx.drawImage(copy, 0, 0);
  ctx.restore();
}
