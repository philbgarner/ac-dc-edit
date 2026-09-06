/**
 * Scans an imported PNG (e.g. a lospec.com palette export) for its set of
 * unique opaque colors, in first-encountered order.
 */
export function scanPaletteImage(img: HTMLImageElement): string[] {
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.drawImage(img, 0, 0);

  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const seen = new Set<string>();
  const colors: string[] = [];

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;
    const hex = `#${data[i].toString(16).padStart(2, "0")}${data[i + 1]
      .toString(16)
      .padStart(2, "0")}${data[i + 2].toString(16).padStart(2, "0")}`;
    if (!seen.has(hex)) {
      seen.add(hex);
      colors.push(hex);
    }
  }

  return colors;
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}
