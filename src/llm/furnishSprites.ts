// Picks the look of a furnished object from its free-text name: a project object of the same name, an atlas
// sprite of that name, a styled project object of the matching type, else an ASCII glyph for its shape. Pure.
import type { Project } from "../model/types";
import { cleanItemLook, type ItemLook } from "../model/items";
import { parseItemFrame } from "../model/quality";
import { asciiName, isAsciiName } from "../engine/asciiGlyphs";
import { templateSprite } from "./catalogue";
import type { Form } from "./concepts";

/** The decoration type each shape becomes. */
export const FORM_TYPES: Readonly<Record<Form, string>> = Object.freeze({
  bed: "bed", seat: "chair", table: "table", shelf: "bookshelf", container: "chest", vessel: "urn", statue: "statue", pillar: "pillar",
  coffin: "coffin", remains: "bones", lamp: "torch",
  heap: "custom", fire: "custom", hanging: "custom", rug: "custom", machine: "custom", tool: "custom", plant: "custom",
});

/** Code page 437 codes. */
export const FORM_GLYPHS: Readonly<Record<Form, number>> = Object.freeze({
  bed: 240, // ≡
  seat: 210, // ╥
  table: 209, // ╤
  shelf: 20, // ¶
  container: 40, // (
  vessel: 235, // δ
  heap: 247, // ≈
  fire: 15, // ☼
  lamp: 173, // ¡
  hanging: 178, // ▓
  rug: 177, // ▒
  statue: 234, // Ω
  pillar: 9, // ○
  coffin: 124, // |
  machine: 232, // Φ
  tool: 244, // ⌠
  remains: 37, // %
  plant: 5, // ♣
});

const NOISE = new Set(["a", "an", "the", "of", "with", "and"]);

const singular = (w: string) => (w.endsWith("ies") && w.length > 4 ? `${w.slice(0, -3)}y` : w.endsWith("s") && !w.endsWith("ss") && w.length > 2 ? w.slice(0, -1) : w);

/** The words that matter, singular and in order of appearance. Digits are dropped ("chair_01" is "chair"). */
const words = (name: string): string[] =>
  name.toLowerCase().split(/[^\p{L}\p{N}]+/u).map((w) => w.replace(/\p{N}+/gu, "")).filter((w) => w !== "" && !NOISE.has(w)).map(singular);

/** "pile of furs" and "fur pile" share a key; "" when nothing is left. */
export function nameKey(name: string): string {
  return words(name).sort().join(" ");
}

const skipAtlasName = (n: string) => n.startsWith("ascii/") || n.startsWith("SB_") || n.includes("~rot");

/** Key → atlas name, built once per names array (ghosts are rebuilt on every edit). */
const atlasKeys = new WeakMap<readonly string[], Map<string, string>>();
function atlasIndex(spriteNames: readonly string[]): Map<string, string> {
  let index = atlasKeys.get(spriteNames);
  if (!index) {
    index = new Map();
    for (const n of spriteNames) {
      if (skipAtlasName(n)) continue;
      const key = nameKey(n);
      if (key && !index.has(key)) index.set(key, n);
    }
    atlasKeys.set(spriteNames, index);
  }
  return index;
}

/** The decoration type a name ends in ("oak table" is a table), when it is the shape's own type. */
function namedType(name: string, form: Form): string | null {
  const type = FORM_TYPES[form];
  return type !== "custom" && words(name).slice(-1)[0] === singular(type) ? type : null;
}

/** The first project decoration with this name key and a sprite. `drawn` skips ASCII glyphs. */
function objectSprite(project: Project, key: string, drawn: boolean): { sprite: string; look: ItemLook } | null {
  for (const level of project.levels) {
    for (const o of level.objects) {
      const { name, sprite } = o.props;
      if (o.kind !== "decoration" || typeof name !== "string" || typeof sprite !== "string" || sprite === "" || (drawn && isAsciiName(sprite))) continue;
      if (nameKey(name) === key) return { sprite, look: cleanItemLook(o.props) };
    }
  }
  return null;
}

/** Keys of the name without its leading words ("carved oak stool": "oak stool", then "stool"). */
function shorterKeys(name: string): string[] {
  const w = words(name);
  return [2, 1].filter((n) => n < w.length).map((n) => w.slice(-n).sort().join(" "));
}

/** Name key → item frame ("items/0030 {v} ceramic vase" under "ceramic vase"), built once per names array. */
const itemKeys = new WeakMap<readonly string[], Map<string, string>>();
function itemIndex(spriteNames: readonly string[]): Map<string, string> {
  let index = itemKeys.get(spriteNames);
  if (!index) {
    index = new Map();
    for (const n of spriteNames) {
      const frame = parseItemFrame(n);
      const key = frame ? nameKey(frame.baseName) : "";
      if (key && !index.has(key)) index.set(key, n);
    }
    itemKeys.set(spriteNames, index);
  }
  return index;
}

/** An atlas sprite for an item of this name: item art first, then any sprite of exactly that name. Null when there is none. */
export function itemArt(name: string, spriteNames: readonly string[]): string | null {
  const key = nameKey(name);
  if (!key) return null;
  const items = itemIndex(spriteNames);
  for (const k of [key, ...shorterKeys(name)]) {
    const art = items.get(k);
    if (art !== undefined) return art;
  }
  return atlasIndex(spriteNames).get(key) ?? null;
}

/**
 * First match wins: the exact name (project object, then atlas), the name without its leading words (models like
 * to add a material), a styled project object of the type the name ends in, then the glyph for the shape.
 * `own` is the tint and effects of the matched project object, when it has any.
 */
export function spriteFor(name: string, form: Form, project: Project, spriteNames: readonly string[]): { sprite: string; type: string; from: "object" | "atlas" | "type" | "glyph"; own?: ItemLook } {
  const type = FORM_TYPES[form];
  const key = nameKey(name);
  if (key) {
    const atlas = atlasIndex(spriteNames);
    for (const k of [key, ...shorterKeys(name)]) {
      // A shortened name only takes real art: another object's glyph says less than this one's own.
      const object = objectSprite(project, k, k !== key);
      if (object !== null) return { sprite: object.sprite, type, from: "object", ...(Object.keys(object.look).length ? { own: object.look } : {}) };
      const drawn = atlas.get(k);
      if (drawn !== undefined) return { sprite: drawn, type, from: "atlas" };
    }
    const styled = namedType(name, form);
    const sprite = styled && templateSprite(project, "decoration", styled);
    if (sprite) return { sprite, type, from: "type" };
  }
  return { sprite: asciiName(FORM_GLYPHS[form]), type, from: "glyph" };
}
