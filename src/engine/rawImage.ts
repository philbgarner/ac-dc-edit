/**
 * Image decoding that ignores embedded colour profiles. An image editor can quietly embed one
 * (an iCCP chunk such as a monitor profile, or gAMA/cHRM/sRGB), and a browser normally applies it
 * on decode, which nudges every colour except pure black and white off the palette. Decoding
 * with `colorSpaceConversion: "none"` keeps the stored pixel values exactly, so a profile that
 * slips back into an art PNG has no effect. Every image that becomes atlas pixels goes through here.
 */

/** createImageBitmap options: stored pixel values as-is (no colour management, no premultiply rounding). */
export const RAW_DECODE: ImageBitmapOptions = { colorSpaceConversion: "none", premultiplyAlpha: "none" };

/** Decode an image blob with its exact stored pixel values (any embedded colour profile ignored). */
export function decodeRawImage(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob, RAW_DECODE);
}

/**
 * A PNG data URL of the image at `url` with its exact stored pixel values and no colour profile,
 * safe to hand to anything that decodes with the browser's default colour management.
 */
export async function rawImageUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load image ${url.slice(0, 80)} (${res.status} ${res.statusText})`);
  const bitmap = await decodeRawImage(await res.blob());
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}
