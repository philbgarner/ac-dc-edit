export type AttributeType = "string" | "number" | "boolean";
export type AttributeValue = string | number | boolean;

export interface TileAttribute {
  key: string;
  type: AttributeType;
  value: AttributeValue;
}

export interface TileDraft {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Source-of-truth pixel buffer for this tile, painted directly. */
  canvas: HTMLCanvasElement;
  attributes: TileAttribute[];
  /** Optional greyscale height layer, same size as `canvas` (R = height, alpha < 128 = 0). Absent = flat. */
  heightMap?: HTMLCanvasElement;
  /** Bump strength 0..4 (step 0.25) baked into this tile's normals. Absent = 1. */
  bump?: number;
}

/** Which tile names the renderer uses for the default wall/floor/ceiling surfaces ("" = placeholder). */
export interface TileRoles {
  wallTile: string;
  floorTile: string;
  ceilTile: string;
  /** The default top texture (the cap seen from above). Absent or "" = None: no caps, and no placeholder. */
  topTile?: string;
}

export interface AtlasDraft {
  id: string;
  name: string;
  tiles: TileDraft[];
  /** Hex colors (#rrggbb) scanned from an imported lospec palette PNG. */
  palette: string[];
  roles: TileRoles;
}

export type PixelTool = "marquee" | "brush" | "floodFill" | "eraser";

export function attributesToRecord(
  attrs: TileAttribute[],
): Record<string, AttributeValue> {
  const record: Record<string, AttributeValue> = {};
  for (const a of attrs) record[a.key] = a.value;
  return record;
}

export function attributesFromRecord(
  record: Record<string, unknown> | undefined,
): TileAttribute[] {
  if (!record) return [];
  return Object.entries(record).map(([key, value]) => ({
    key,
    type:
      typeof value === "number"
        ? "number"
        : typeof value === "boolean"
          ? "boolean"
          : "string",
    value: (typeof value === "number" || typeof value === "boolean"
      ? value
      : String(value)) as AttributeValue,
  }));
}
