export interface PackInput {
  id: string;
  width: number;
  height: number;
}

export interface PackedRect extends PackInput {
  x: number;
  y: number;
}

export interface PackResult {
  rects: PackedRect[];
  width: number;
  height: number;
}

/**
 * Simple shelf/first-fit packer for freeform tile sizes. No rotation —
 * tiles are drawn by us, so there's nothing to gain from rotating them.
 */
export function packShelves(tiles: PackInput[], padding = 2): PackResult {
  if (tiles.length === 0) return { rects: [], width: 0, height: 0 };

  const totalArea = tiles.reduce(
    (sum, t) => sum + (t.width + padding) * (t.height + padding),
    0,
  );
  const maxTileWidth = Math.max(...tiles.map((t) => t.width));
  const targetWidth = Math.max(
    maxTileWidth + padding,
    Math.ceil(Math.sqrt(totalArea) * 1.2),
  );

  const sorted = [...tiles].sort((a, b) => b.height - a.height);

  const rects: PackedRect[] = [];
  let shelfX = padding;
  let shelfY = padding;
  let shelfHeight = 0;
  let contentWidth = 0;

  for (const tile of sorted) {
    if (shelfX + tile.width + padding > targetWidth && shelfX > padding) {
      shelfX = padding;
      shelfY += shelfHeight + padding;
      shelfHeight = 0;
    }
    rects.push({ ...tile, x: shelfX, y: shelfY });
    shelfX += tile.width + padding;
    shelfHeight = Math.max(shelfHeight, tile.height);
    contentWidth = Math.max(contentWidth, shelfX);
  }

  return {
    rects,
    width: contentWidth,
    height: shelfY + shelfHeight + padding,
  };
}
