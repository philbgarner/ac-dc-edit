/**
 * Palette check (section 8 / 4.2 / 11.3): every final screen pixel that isn't a palette colour
 * is drawn magenta. The pass itself lives in atomic-core (`renderer.setPaletteCheck`); this module
 * holds the pure, DOM-free parts: option resolution and validation, the tolerance clamp, and a CPU
 * reference of the shader's match rule (so the rule is tested here).
 */

/** The tolerance slider's range and the runtime's `paletteTolerance` maximum (per colour channel, 0-255 steps). */
export const PALETTE_CHECK_MAX_TOLERANCE = 16;

/** The most colours a custom palette may have (atomic-core's fixed uniform array size). */
export const PALETTE_CHECK_MAX_COLORS = 256;

/**
 * A validated palette check: lowercase `#rrggbb` colours, or `"level"` for the current level's
 * palette (resolved with checkPaletteFor), and a whole-number tolerance 0-16.
 */
export interface PaletteCheckSetting {
  palette: readonly string[] | "level";
  tolerance: number;
}

/** A palette check with concrete colours: what a live level and the renderer take. */
export interface ConcretePaletteCheck {
  palette: readonly string[];
  tolerance: number;
}

/** A whole number 0-16; non-finite or non-numeric values give 0. */
export function clampTolerance(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.min(PALETTE_CHECK_MAX_TOLERANCE, Math.max(0, Math.round(v)));
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#rgb` / `#rrggbb` (any case) to lowercase `#rrggbb`, or null when it isn't one. */
export function normalizeHex(c: unknown): string | null {
  if (typeof c !== "string" || !HEX.test(c)) return null;
  const s = c.toLowerCase();
  return s.length === 4 ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` : s;
}

/**
 * The palette check from a host's or a view's settings: `undefined`, `null` or `false` is off (`null`),
 * `true` checks against the current level's palette (`palette: "level"`, resolved per level with
 * checkPaletteFor), and an array is a custom palette of
 * `#rgb`/`#rrggbb` colours (1-64). The tolerance is clamped with clampTolerance. Throws a readable
 * Error for anything else.
 */
export function resolvePaletteCheck(input: unknown, tolerance?: unknown): PaletteCheckSetting | null {
  if (input === undefined || input === null || input === false) return null;
  if (input === true) return { palette: "level", tolerance: clampTolerance(tolerance) };
  if (!Array.isArray(input))
    throw new Error(`paletteCheck must be true, false or an array of "#rrggbb" colours (got ${describe(input)}).`);
  if (input.length === 0) throw new Error("paletteCheck: the palette is empty; give at least one \"#rrggbb\" colour.");
  if (input.length > PALETTE_CHECK_MAX_COLORS)
    throw new Error(`paletteCheck: the palette has ${input.length} colours; at most ${PALETTE_CHECK_MAX_COLORS} are allowed.`);
  const palette = input.map((c, i) => {
    const hex = normalizeHex(c);
    if (!hex) throw new Error(`paletteCheck[${i}] must be a "#rgb" or "#rrggbb" colour (got ${describe(c)}).`);
    return hex;
  });
  return { palette, tolerance: clampTolerance(tolerance) };
}

/**
 * The concrete check for a level: `"level"` becomes `levelPalette` (a copy), arrays pass through,
 * and off stays `null`. The level palette is cut to PALETTE_CHECK_MAX_COLORS (256), which never
 * bites: level palettes hold at most 255 colours.
 */
export function checkPaletteFor(setting: PaletteCheckSetting | null | undefined, levelPalette: readonly string[]): ConcretePaletteCheck | null {
  if (!setting) return null;
  const palette = setting.palette === "level" ? levelPalette.slice(0, PALETTE_CHECK_MAX_COLORS) : [...setting.palette];
  return { palette, tolerance: setting.tolerance };
}

/**
 * Validate a host's `paletteTolerance`: undefined, or a finite number 0-16 (rounded to a whole
 * number). Throws a readable Error otherwise. Accepted (and ignored) while the check is off.
 */
export function validatePaletteTolerance(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > PALETTE_CHECK_MAX_TOLERANCE)
    throw new Error(`paletteTolerance must be a number from 0 to ${PALETTE_CHECK_MAX_TOLERANCE} (got ${describe(v)}).`);
  return clampTolerance(v);
}

/** `#rrggbb` to a 0-255 triplet. */
export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * CPU reference of the shader's rule: a pixel is on-palette when, for some palette colour, the
 * largest of the three channel differences is at most `tolerance`.
 */
export function isOnPalette(rgb: readonly [number, number, number], palette: readonly string[], tolerance = 0): boolean {
  for (const c of palette) {
    const [r, g, b] = hexToRgb(c);
    if (Math.max(Math.abs(rgb[0] - r), Math.abs(rgb[1] - g), Math.abs(rgb[2] - b)) <= tolerance) return true;
  }
  return false;
}

function describe(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}...` : v);
  if (Array.isArray(v)) return "an array";
  if (v === null) return "null";
  return typeof v === "number" ? String(v) : typeof v;
}
