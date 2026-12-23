/**
 * Colour palettes: the named colours of the editor chrome and placeholder art (PAL), the "Roguelike 32"
 * preset (ROGUELIKE_32), the VGA 16 default for levels (PALETTE), and the helpers that read, clean and
 * build level palettes.
 */
// export const PALETTE = [
// 	"#ce3d48", "#2d1625", "#cb60a7", "#5b2a70",
// 	"#6a646d", "#11101f", "#282859", "#4153d8",
// 	"#bcd0fb", "#4883ff", "#1c4568", "#8398a4",
// 	"#44bfdc", "#4e4f4f", "#1d2523", "#217b53",
// 	"#4fac1c", "#81dd36", "#324e1b", "#767f31",
// 	"#faee20", "#383213", "#70541c", "#3f3c38",
// 	"#ce894b", "#e9b282", "#d55614", "#763c24",
// 	"#4b231c", "#971d1d", "#ffffff", "#000000"
// ] as const;

/**
 * ROGUELIKE_32: the "Roguelike 32" level palette preset, and what {@link nearestPaletteColor}
 * searches. The array order is the swatch order of public/palette-32-8x.png. A level's colours are
 * `level.palette`.
 */
export const ROGUELIKE_32 = [
  "#000000",
  "#ffffff",
  "#111122",
  "#331133",
  "#551133",
  "#881133",
  "#cc1133",
  "#ff1133",
  "#222233",
  "#665566",
  "#aa8899",
  "#ddcccc",
  "#553344",
  "#aa6666",
  "#ddaa99",
  "#ffddcc",
  "#224444",
  "#227755",
  "#22bb55",
  "#22ee55",
  "#aa4444",
  "#dd7744",
  "#eeaa44",
  "#ffdd44",
  "#223355",
  "#225588",
  "#2288bb",
  "#22ccee",
  "#441166",
  "#771177",
  "#bb1188",
  "#ff1199"
] as const;

/**
 * The default palette for new levels (standard VGA 16); a level's own palette is `level.palette`,
 * read it with {@link levelPalette}. Also the fallback for a level with no or an invalid palette.
 */
export const PALETTE = [
  "#000000", "#0000aa", "#00aa00", "#00aaaa", "#aa0000", "#aa00aa", "#aa5500", "#aaaaaa",
  "#555555", "#5555ff", "#55ff55", "#55ffff", "#ff5555", "#ff55ff", "#ffff55", "#ffffff",
] as const;

/** The most colours a level palette may have. */
export const MAX_PALETTE_COLORS = 255;

/** The background of a level with none set (VGA black). */
export const DEFAULT_BACKGROUND = "#000000";

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#rgb` / `#rrggbb` in any case to lowercase `#rrggbb`; `undefined` for anything else. */
export function normaliseHex(v: unknown): string | undefined {
  if (typeof v !== "string" || !HEX.test(v)) return undefined;
  const s = v.toLowerCase();
  return s.length === 4 ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` : s;
}

/**
 * A stored or host-given palette, cleaned: valid hex entries only (lowercase `#rrggbb`), duplicates
 * dropped (the first kept), cut to {@link MAX_PALETTE_COLORS}. `undefined` when it isn't an array or
 * nothing valid is left.
 */
export function normalisePalette(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  for (const e of v) {
    const h = normaliseHex(e);
    if (h === undefined || seen.has(h)) continue;
    seen.add(h);
    if (seen.size >= MAX_PALETTE_COLORS) break;
  }
  return seen.size ? [...seen] : undefined;
}

/** A level's palette: its own when it is a non-empty array, else {@link PALETTE} (VGA 16). */
export function levelPalette(level: { palette?: readonly string[] }): readonly string[] {
  return Array.isArray(level.palette) && level.palette.length > 0 ? level.palette : PALETTE;
}

function rgbOf(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The colour of `palette` nearest to `hex` ("#rrggbb") by squared RGB distance; the lowest index wins a tie. */
export function nearestIn(palette: readonly string[], hex: string): string {
  const [r, g, b] = rgbOf(hex);
  let best = palette[0] ?? hex;
  let bestD = Infinity;
  for (const c of palette) {
    const [cr, cg, cb] = rgbOf(c);
    const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/** OKLab lightness, chroma and hue (degrees 0..360) of "#rrggbb". */
export function oklchOf(hex: string): { L: number; C: number; H: number } {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

/** Below this chroma a colour counts as grey. */
export const NEUTRAL_CHROMA = 0.03;

/**
 * The colour of `palette` that reads as `hex` ("#rrggbb"): greys match greys by lightness, other colours match by
 * hue first (unlike {@link nearestIn}, which palette remaps use). The lowest index wins a tie.
 */
export function nearestHue(palette: readonly string[], hex: string): string {
  const t = oklchOf(hex);
  const grey = t.C < NEUTRAL_CHROMA;
  const all = palette.map((colour) => ({ colour, ...oklchOf(colour) }));
  const alike = all.filter((p) => (p.C < NEUTRAL_CHROMA) === grey);
  let best = hex;
  let bestD = Infinity;
  for (const p of alike.length ? alike : all) {
    let d = Math.abs(p.L - t.L);
    if (!grey) {
      let dh = Math.abs(p.H - t.H);
      if (dh > 180) dh = 360 - dh;
      d = dh / 45 + 2 * d + Math.abs(p.C - t.C);
    }
    if (d < bestD) { bestD = d; best = p.colour; }
  }
  return best;
}

/** Nearest {@link ROGUELIKE_32} colour by squared RGB distance (the lowest index wins a tie). Input is "#rrggbb". */
export function nearestPaletteColor(hex: string): string {
  return nearestIn(ROGUELIKE_32, hex);
}

const hex2 = (n: number) => n.toString(16).padStart(2, "0");

/**
 * The distinct colours of RGBA pixel data (lowercase `#rrggbb`) in row-major, first-seen order.
 * Fully transparent pixels are skipped and alpha is otherwise ignored; stops once `max` colours are found.
 */
export function paletteFromPixels(rgba: Uint8ClampedArray | Uint8Array, max: number = MAX_PALETTE_COLORS): string[] {
  const seen = new Set<number>();
  const out: string[] = [];
  for (let i = 0; i + 3 < rgba.length && out.length < max; i += 4) {
    if (rgba[i + 3] === 0) continue;
    const key = (rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${hex2(rgba[i]!)}${hex2(rgba[i + 1]!)}${hex2(rgba[i + 2]!)}`);
  }
  return out;
}

/** Named colour roles of the editor chrome and placeholder art, as fixed hex values (not indices into any palette). */
export const PAL = {
  black: "#000000",
  uiBg: "#111122",
  uiPanel: "#665566",
  uiBorder: "#282859",
  uiAccent: "#4883ff",
  uiText: "#bcd0fb",
  uiTextDim: "#8398a4",
  wall: "#4e4f4f",
  wallDark: "#6a646d",
  floor: "#8398a4",
  floorDark: "#3f3c38",
  ceiling: "#2d1625",
  playerStart: "#4fac1c",
  stairs: "#44bfdc",
  decoration: "#ce894b",
  monster: "#ce3d48",
  /** NPCs (friendly characters): their map icons, filter chip and area overlay. */
  npc: "#2ed9a3",
  loot: "#faee20",
  /** Placed floor items (a potion, a coin pile). */
  item: "#cb60a7",
  trigger: "#faee20",
  trap: "#d55614",
  /** Logic gates (AND, OR, NOT): their map icons and filter chip. */
  gate: "#a97be0",
  /** Where a trap's effect lands (its target area). */
  trapTarget: "#971d1d",
  link: "#faee20",
  selection: "#4883ff",
  ghostDig: "#81dd36",
  ghostWall: "#ce3d48",
  /** Placeholder art: the letter on dark tokens. */
  glyph: "#ffffff",
  ceilingFleck: "#5b2a70",
  lootOpen: "#767f31",
  consumable: "#971d1d",
  junk: "#6a646d",
  /** Placeholder blade trap, half and fully out. */
  bladeMid: "#971d1d",
  bladeFull: "#ffffff",
} as const;

/**
 * A new room's colour from a palette: `palette[id % palette.length]`, so room 1 gets the second
 * colour (`#0000aa` in VGA 16, not black) and ids wrap with the palette length.
 */
export function roomColor(id: number, palette: readonly string[]): string {
  const n = palette.length;
  return palette[((id % n) + n) % n]!;
}
