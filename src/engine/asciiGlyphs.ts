/**
 * Names and labels for the built-in ASCII glyph sprites (src/assets/asciiAtlas.png). Pure, no DOM.
 * Code page 437 glyphs, named `ascii/NNN` (decimal code, zero-padded to 3). The bake script
 * (scripts/bake-ascii-atlas.mjs) repeats the name rule inline; asciiGlyphs.test.ts checks them together.
 */

/** Codes with a glyph: 1..254 except 32 (0x00, 0x20 and 0xFF are blank). */
export const ASCII_CODES: readonly number[] = Array.from({ length: 254 }, (_, i) => i + 1).filter((c) => c !== 32);

export const ASCII_CREDIT = "ASCII glyph sprites: IBM BIOS 8x8 font from the Ultimate Oldschool PC Font Pack v2.2 by VileR (c) 2016-2020, CC BY-SA 4.0, https://int10h.org/oldschool-pc-fonts/";

/**
 * Code page 437 to Unicode, one string per code. 0x00, 0x20 and 0xFF are blank or no-break space;
 * 0x01-0x1F and 0x7F use the picture characters the IBM display showed.
 */
const CP437 =
  "\u0000☺☻♥♦♣♠•◘○◙♂♀♪♫☼" +
  "►◄↕‼¶§▬↨↑↓→←∟↔▲▼" +
  " !\"#$%&'()*+,-./0123456789:;<=>?" +
  "@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_" +
  "`abcdefghijklmnopqrstuvwxyz{|}~⌂" +
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒ" +
  "áíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐" +
  "└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀" +
  "αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";

export const CP437_CHARS: readonly string[] = Array.from(CP437);

export const asciiName = (code: number): string => `ascii/${String(code).padStart(3, "0")}`;

/** The code of an `ascii/NNN` name that has a glyph, else null (`ascii/32`, `ascii/064~rot90` and others). */
export function asciiCode(name: string): number | null {
  const m = /^ascii\/(\d{3})$/.exec(name);
  if (!m) return null;
  const code = Number(m[1]);
  return code >= 1 && code <= 254 && code !== 32 ? code : null;
}

export const isAsciiName = (name: string): boolean => asciiCode(name) !== null;

/** `@ 064` for `ascii/064`; any other name comes back unchanged. */
export function asciiLabel(name: string): string {
  const code = asciiCode(name);
  return code === null ? name : `${CP437_CHARS[code]} ${String(code).padStart(3, "0")}`;
}

/** True when any string anywhere in `value` (a project, a level, a brush) is an ascii glyph name. */
export function usesAsciiName(value: unknown): boolean {
  const seen = new Set<object>();
  const walk = (v: unknown): boolean => {
    if (typeof v === "string") return v.startsWith("ascii/") && isAsciiName(v);
    if (!v || typeof v !== "object" || ArrayBuffer.isView(v) || seen.has(v)) return false;
    seen.add(v);
    return Array.isArray(v) ? v.some(walk) : Object.values(v).some(walk);
  };
  return walk(value);
}
