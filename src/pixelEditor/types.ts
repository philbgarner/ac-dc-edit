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
}

export interface AtlasDraft {
  id: string;
  name: string;
  tiles: TileDraft[];
  /** Hex colors (#rrggbb) scanned from an imported lospec palette PNG. */
  palette: string[];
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
