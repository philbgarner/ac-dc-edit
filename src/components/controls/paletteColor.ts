/** Pure helpers for the palette colour picker. Hex parsing itself lives in `../palette` (`normaliseHex`). */
export { normaliseHex } from "../../palette";

const STRICT_HEX = /^#[0-9a-f]{6}$/i;

/** True for `#rrggbb` in any case (the form colours are stored in); `#rgb` shorthand is not accepted. */
export function isHexColor(v: unknown): v is string {
  return typeof v === "string" && STRICT_HEX.test(v);
}

/** Index of `hex` in `palette`, compared case-insensitively; -1 when absent or `hex` is undefined. */
export function paletteIndexOf(palette: readonly string[], hex: string | undefined): number {
  if (hex === undefined) return -1;
  const h = hex.toLowerCase();
  return palette.findIndex((c) => c.toLowerCase() === h);
}

/** True when `hex` is set but is not one of the palette's colours. An unset colour is never off-palette. */
export function isOffPalette(palette: readonly string[], hex: string | undefined): boolean {
  return hex !== undefined && paletteIndexOf(palette, hex) < 0;
}
