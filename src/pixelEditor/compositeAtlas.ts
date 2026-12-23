import type { TextureAtlasJson } from "atomic-core";
import { packShelves } from "./packing";
import { clampTileBump } from "./normalMap";
import { attributesToRecord, type AtlasDraft } from "./types";

export interface CompositedAtlas {
  canvas: HTMLCanvasElement;
  json: TextureAtlasJson;
  /** The tiles' height layers in the same layout (transparent = flat), or null when no tile has one. */
  heightMap: HTMLCanvasElement | null;
}

/** Bakes the current draft's tile canvases into one packed PNG canvas + matching TexturePacker-shaped JSON. */
export function compositeAtlasDraft(draft: AtlasDraft): CompositedAtlas {
  const { rects, width, height } = packShelves(
    draft.tiles.map((t) => ({ id: t.id, width: t.width, height: t.height })),
  );

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Failed to create composite canvas context");
  ctx.imageSmoothingEnabled = false;

  const frames: TextureAtlasJson["frames"] = {};
  const tilesById = new Map(draft.tiles.map((t) => [t.id, t]));

  let heightMap: HTMLCanvasElement | null = null;
  let hctx: CanvasRenderingContext2D | null = null;
  if (draft.tiles.some((t) => t.heightMap)) {
    heightMap = document.createElement("canvas");
    heightMap.width = canvas.width;
    heightMap.height = canvas.height;
    hctx = heightMap.getContext("2d");
    if (!hctx) throw new Error("Failed to create height composite canvas context");
    hctx.imageSmoothingEnabled = false;
  }

  for (const rect of rects) {
    const tile = tilesById.get(rect.id);
    if (!tile) continue;
    ctx.drawImage(tile.canvas, rect.x, rect.y);
    if (tile.heightMap && hctx) hctx.drawImage(tile.heightMap, rect.x, rect.y);
    frames[tile.name] = {
      frame: { x: rect.x, y: rect.y, w: tile.width, h: tile.height },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: tile.width, h: tile.height },
      sourceSize: { w: tile.width, h: tile.height },
      pivot: { x: 0.5, y: 0.5 },
      // Non-standard extra field — safe to carry through, since consumers
      // only read the known TexturePacker fields off this object.
      attributes: attributesToRecord(tile.attributes),
      // Also non-standard: the tile's bump strength, only for tiles with a height.
      ...(tile.heightMap ? { bump: clampTileBump(tile.bump ?? 1) } : {}),
    } as TextureAtlasJson["frames"][string];
  }

  const json: TextureAtlasJson = {
    frames,
    meta: {
      image: `${draft.name}.png`,
      size: { w: canvas.width, h: canvas.height },
      scale: 1,
    },
  };

  return { canvas, json, heightMap };
}
