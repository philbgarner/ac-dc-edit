/** The settings a new level is created with (the prompt window's fields). Pure. */
import type { Level, LevelDefaultTextures } from "./types";
import { levelPalette, PALETTE, ROGUELIKE_32 } from "../palette";
import { normaliseDefaultTextures } from "./ops";

export interface NewLevelSettings {
  width: number;
  height: number;
  palette: string[];
  defaultTextures: LevelDefaultTextures;
}

export interface PaletteChoice {
  label: string;
  colours: readonly string[];
}

export const MIN_LEVEL_SIDE = 8;
export const MAX_NEW_LEVEL_SIDE = 256;

export const SURFACE_ROWS: readonly { key: keyof LevelDefaultTextures; label: string }[] = [
  { key: "floorTile", label: "Floor" },
  { key: "wallTile", label: "Wall" },
  { key: "ceilTile", label: "Ceiling" },
  { key: "topTile", label: "Top" },
];

export function defaultNewLevelSettings(width = 64, height = 64): NewLevelSettings {
  return {
    width,
    height,
    palette: [...PALETTE],
    defaultTextures: {}
  };
}

/** A copy of a level's palette and default textures, at this size. */
export function levelSettingsFrom(level: Pick<Level, "palette" | "defaultTextures">, width: number, height: number): NewLevelSettings {
  return {
    width,
    height,
    palette: [...levelPalette(level)],
    defaultTextures: normaliseDefaultTextures(level.defaultTextures) ?? {}
  };
}

const paletteKey = (p: readonly string[]): string => p.join(",");

/** The palettes a new level can take: the two built-ins, then each level's own, identical ones listed once. */
export function paletteChoices(levels: readonly Pick<Level, "name" | "palette">[]): PaletteChoice[] {
  const builtIn: PaletteChoice[] = [
    { label: "VGA 16", colours: [...PALETTE] },
    { label: "Roguelike 32", colours: [...ROGUELIKE_32] },
  ];
  const known = new Set(builtIn.map((c) => paletteKey(c.colours)));
  const groups = new Map<string, { names: string[]; colours: readonly string[] }>();
  for (const level of levels) {
    const p = levelPalette(level);
    const key = paletteKey(p);
    if (known.has(key)) continue;
    const group = groups.get(key);
    if (group) group.names.push(level.name);
    else groups.set(key, { names: [level.name], colours: [...p] });
  }
  return [...builtIn, ...[...groups.values()].map(({ names, colours }) => ({
    label: `Palette of ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` +${names.length - 3} more` : ""}`,
    colours,
  }))];
}

/** The choice with exactly these colours in this order, or -1. */
export function paletteChoiceIndex(choices: readonly PaletteChoice[], palette: readonly string[]): number {
  const key = paletteKey(palette);
  return choices.findIndex((c) => paletteKey(c.colours) === key);
}

/** The textures with one surface set (`null` = None, top only) or cleared (`undefined`). A new object. */
export function withDefaultTexture(textures: LevelDefaultTextures, surface: keyof LevelDefaultTextures, name: string | null | undefined): LevelDefaultTextures {
  const newTextures = { ...textures };
  if (name === undefined) {
    delete newTextures[surface];
  } else if (name === null) {
    if (surface === "topTile") {
      newTextures.topTile = null;
    }
  } else {
    newTextures[surface] = name;
  }
  return newTextures;
}

