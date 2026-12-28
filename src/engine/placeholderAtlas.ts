/**
 * Runtime-generated placeholder atlas in the fixed PAL colours, used until real art exists.
 * Draws wall/floor/ceiling tiles plus one billboard sprite per object kind
 * and trap type, packs them into a canvas and hands it to atomic-core's
 * loadMultiAtlas as a data URL.
 */
import { isPlacedLight, startsLit } from "../model/lights";
import { loadMultiAtlas, packedAtlasResolver } from "atomic-core";
import type { AtlasSource, PackedAtlas, TextureAtlasJson } from "atomic-core";
import type { TileRoles } from "../pixelEditor/types";
import { PAL } from "../palette";
import { AXE_EXTENDED_SPRITE, AXE_MID_SPRITE, BLADE_TYPES, TRAP_TYPES, displayOf, getTrapType, isBladeTrap, isShrine, spriteRotationOf } from "../traps/registry";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { coinSprite, type CoinLook } from "../model/coins";
import { placedItemGold } from "../model/items";
import { slidesOut } from "../traps/bladeAnim";
import { sealPieceOf } from "../traps/sealPiece";
import { isGate } from "../traps/gates";
import { tripwireDrawMode } from "./tripwire";
import { rawImageUrl } from "./rawImage";
import { buildNormalAtlas, type HeightSource } from "./normalAtlas";
import blankAtlasUrl from "../assets/blankAtlas.png";
import tileAtlasJson from "../assets/tileAtlas.json";
// The built-in ASCII glyph sprites (ascii/NNN), baked by scripts/bake-ascii-atlas.mjs.
import asciiAtlasUrl from "../assets/asciiAtlas.png";
import asciiAtlasJson from "../assets/asciiAtlas.json";
// The item sheet and its three distance-banded copies (same frame positions, darker by band).
import itemsJson from "../assets/items.json";

// The tile art isn't in the repository (its license doesn't allow it): a local src/assets/tileAtlas.png is used when
// there is one, else a blank sheet.
const localTileAtlas = import.meta.glob<string>("../assets/tileAtlas.png", { eager: true, import: "default", query: "?url" });
const tileAtlasUrl = Object.values(localTileAtlas)[0] ?? blankAtlasUrl;

export const TILE = 16;
export const WALL_TILE = "SB_WALL";
export const FLOOR_TILE = "SB_FLOOR";
export const CEIL_TILE = "SB_CEIL";
/** A fully transparent sprite: what a blade with no at-rest art draws in the preview/runtime. */
export const BLANK_SPRITE = "SB_BLANK";

/**
 * Atlas-mirror fallback (idle sway's engine fallback — see liveLevel.ts's `setFlip`): suffix on a
 * baked, horizontally-mirrored copy of a sprite, used to flip billboards until atomic-core ships
 * a real render-time `flipX` flag this repo depends on.
 */
export const FLIP_SUFFIX = "~flipX";

/** Sprite rotations (degrees clockwise) baked into the atlas, for every object's Rotate setting. */
export const SPRITE_ROTATIONS = [90, 180, 270] as const;
export type SpriteRotation = 0 | (typeof SPRITE_ROTATIONS)[number];

/** Name of the baked copy of `name` turned `deg` clockwise (atomic-core billboards can't rotate). */
export const rotatedName = (name: string, deg: Exclude<SpriteRotation, 0>) => `${name}~rot${deg}`;

/** `tile` turned `deg` clockwise if the atlas has that baked copy, else `tile` unrotated. */
export function rotatedSprite(tile: string, deg: SpriteRotation, has: (name: string) => boolean): string {
  if (!deg || tile === BLANK_SPRITE) return tile;
  const r = rotatedName(tile, deg);
  return has(r) ? r : tile;
}

/** Roguelike-sheet frames that are always baked rotated: the spike and sawblade art, every light level. */
export const isRoguelikeRotated = (name: string): boolean => /^tiles\/light\d\/(spikes?|sawblade)$/.test(name);

/** Placeholder and texture-pack frames are always baked rotated, except the transparent blank frame. */
export const isRotationBaked = (name: string): boolean => name !== BLANK_SPRITE;

/** A sprite and the clockwise turn an object draws it with. */
export interface RotationNeed { name: string; deg: Exclude<SpriteRotation, 0> }

/**
 * The family of a sheet frame that shares its art across light levels: `tiles/light2/x` and
 * `tiles/light0/x` are both "tiles/x", `items/light1/x` and `items/x` both "items/x". Other names
 * are their own family. Rotated copies are baked per family so distance shading still finds them.
 */
export function bakeFamily(name: string): string {
  const m = /^(tiles|items)\/light\d+\/(.*)$/.exec(name);
  return m ? `${m[1]}/${m[2]}` : name;
}

/**
 * Pure: the (sprite, degree) pairs the objects draw as billboards with a non-zero Rotate,
 * including every alternate look (opened loot, a lever on, a pressed button, blade frames, the
 * broken sprite), in the editor and in play. Skips blank and no-sprite looks, objects that aren't
 * billboards, and duplicates; sorted by name then degree.
 */
export function rotatedNamesNeeded(objects: readonly PlacedObject[]): RotationNeed[] {
  const seen = new Map<string, RotationNeed>();
  // A falling block's dropped furniture is drawn as a decoration of its own (never in level.objects).
  const all = objects.flatMap((o) => { const piece = sealPieceOf(o); return piece ? [o, piece] : [o]; });
  for (const o of all) {
    const deg = spriteRotationOf(o);
    // A wall checkpoint falls back to a billboard when its mount edge is open, which can change with edits.
    if (!deg || (displayOf(o) !== "billboard" && !(isShrine(o) && displayOf(o) === "wall"))) continue;
    for (const editor of [false, true])
      for (const active of [undefined, true, false])
        for (const frame of [undefined, 1, 2] as const)
          for (const broken of [false, true]) {
            const name = spriteForObject(o, active, frame, { editor, broken });
            if (name && name !== BLANK_SPRITE) seen.set(`${name}\0${deg}`, { name, deg });
          }
    // The damage looks of destructible furniture (asLeft / showFurniture swap to them by name).
    if (o.kind === "decoration" && o.props.destructible === true)
      for (const key of ["damagedSprite", "destroyedSprite", "lowHpSprite"]) {
        const name = o.props[key];
        if (typeof name === "string" && name !== "" && name !== BLANK_SPRITE) seen.set(`${name}\0${deg}`, { name, deg });
      }
  }
  return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.deg - b.deg));
}

/**
 * The tile art has one sprite per light level ("tiles/light0/…" is the
 * brightest); atomic-core's paletteBands lighting groups them into brushes by
 * this name pattern.
 */
export const TILE_VARIANT_PATTERN = "tiles/light{n}/{name}";
export const DEFAULT_WALL = "tiles/light0/brick_wall_stone";
export const DEFAULT_FLOOR = "tiles/light0/flagstones";
export const DEFAULT_CEIL = "tiles/light0/plaster_ceiling";

/** A sprite's freeform tile attributes (pixel editor `TileDraft.attributes`, carried in the atlas JSON). */
export type SpriteAttributes = Record<string, string | number | boolean>;

export interface AtlasBundle {
  packed: PackedAtlas;
  resolver: (name: string) => number;
  /** Every sprite name (placeholders + texture pack). */
  spriteNames: string[];
  /** Only the names that come from the user's texture pack. */
  packSpriteNames: string[];
  /** Textures a brush can paint: the brightest Roguelike variants plus texture-pack tiles. */
  tileNames: string[];
  wallTile: string;
  floorTile: string;
  ceilTile: string;
  /** The pack's Top role (the default top texture), or undefined for None (no placeholder default). */
  topTile?: string;
  /** Native pixel size of a sprite (falls back to 16x16). */
  spriteSize(name: string): { w: number; h: number };
  /** A sprite's tile attributes (e.g. `facing`), or `{}` if it has none. */
  spriteAttributes(name: string): SpriteAttributes;
  /** Normal atlas in `packed`'s layout from the texture pack's heights, or null when no tile has a non-flat height. */
  normals: HTMLCanvasElement | null;
}

/**
 * Pure: collect every source's frame `attributes` into one name → attributes map. `attributes`
 * is a non-standard extra field the pixel editor writes (see `compositeAtlas.ts`); not every
 * `AtlasFrame` has one. Later sources win on a name collision, same rule as `loadMultiAtlas`
 * packing the frames themselves — including replacing an earlier source's attributes with "none"
 * when the later source's frame doesn't carry any.
 *
 * Split out from `createAtlasBundle` because that needs a canvas (`loadMultiAtlas`) and can't run
 * in Node; this half of the work is plain data and is tested directly.
 */
export function collectAttributes(sources: AtlasSource[]): Record<string, SpriteAttributes> {
  const out: Record<string, SpriteAttributes> = {};
  for (const s of sources) {
    for (const [name, frame] of Object.entries(s.atlasJson.frames)) {
      const attrs = (frame as unknown as { attributes?: SpriteAttributes }).attributes;
      out[name] = attrs ?? {};
    }
  }
  return out;
}

type Draw = (ctx: CanvasRenderingContext2D) => void;

/** Deterministic per-pixel noise so tiles look the same every load. */
function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function speckle(ctx: CanvasRenderingContext2D, base: string, dark: string, light: string, seed: number) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, TILE, TILE);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const n = hash(x, y, seed);
      if (n < 0.12) { ctx.fillStyle = dark; ctx.fillRect(x, y, 1, 1); }
      else if (n > 0.93) { ctx.fillStyle = light; ctx.fillRect(x, y, 1, 1); }
    }
}

const drawWall: Draw = (ctx) => {
  speckle(ctx, PAL.wall, PAL.wallDark, PAL.floor, 1);
  ctx.fillStyle = PAL.floorDark;
  for (let row = 0; row < 4; row++) {
    ctx.fillRect(0, row * 4 + 3, TILE, 1);
    const off = row % 2 ? 4 : 0;
    for (let x = off; x < TILE; x += 8) ctx.fillRect(x, row * 4, 1, 3);
  }
};

const drawFloor: Draw = (ctx) => {
  speckle(ctx, PAL.floor, PAL.wall, PAL.uiTextDim, 2);
  ctx.fillStyle = PAL.wallDark;
  ctx.fillRect(0, 7, TILE, 1);
  ctx.fillRect(7, 0, 1, 7);
  ctx.fillRect(12, 8, 1, 8);
  ctx.fillRect(3, 8, 1, 8);
};

const drawCeil: Draw = (ctx) => speckle(ctx, PAL.ceiling, PAL.ceiling, PAL.ceilingFleck, 3);

/** A round "token" sprite with a glyph, readable from any angle. */
function token(fill: string, glyph: string, fg: string = PAL.black): Draw {
  return (ctx) => {
    ctx.clearRect(0, 0, TILE, TILE);
    ctx.fillStyle = PAL.black;
    ctx.beginPath();
    ctx.arc(8, 8, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(8, 8, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = "bold 10px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(glyph, 8, 8.5);
  };
}

/** A blocky furniture-ish sprite with a letter (stand-in for missing art). */
function crate(fill: string, glyph: string): Draw {
  return (ctx) => {
    ctx.clearRect(0, 0, TILE, TILE);
    ctx.fillStyle = PAL.black;
    ctx.fillRect(1, 4, 14, 12);
    ctx.fillStyle = fill;
    ctx.fillRect(2, 5, 12, 10);
    ctx.fillStyle = PAL.black;
    ctx.font = "bold 9px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(glyph, 8, 10.5);
  };
}

/** A small item lying on the floor: a disc at the bottom of the frame (a quarter cell wide in play). */
function item(fill: string, glyph: string, fg: string = PAL.black): Draw {
  return (ctx) => {
    ctx.clearRect(0, 0, TILE, TILE);
    ctx.fillStyle = PAL.black;
    ctx.beginPath();
    ctx.ellipse(8, 11, 6.5, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(8, 11, 5.5, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = "bold 7px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(glyph, 8, 11.5);
  };
}

export const spriteForTrap = (trapType: string) => `SB_TRAP_${trapType}`;

/** Placeholder for a blade's 1/3-extended (1) or fully extended (2) frame. */
export const bladeFrameSprite = (trapType: string, frame: 1 | 2) => `SB_TRAP_${trapType}_${frame === 1 ? "mid" : "full"}`;

/** Placeholder floor-item sprites, by ItemFound.kind ("coins" or an ItemDef kind). */
export const ITEM_PLACEHOLDERS: Record<string, string> = {
  coins: "SB_ITEM_coins",
  treasure: "SB_ITEM_treasure",
  consumable: "SB_ITEM_consumable",
  key: "SB_ITEM_key",
  junk: "SB_ITEM_junk",
};

/** The atlas sprite for an item on the floor: its own sprite if the atlas has it, else the placeholder for its kind. */
export function spriteForItem(it: { sprite: string; kind: string }, has: (name: string) => boolean): string {
  if (it.sprite && has(it.sprite)) return it.sprite;
  return ITEM_PLACEHOLDERS[it.kind] ?? ITEM_PLACEHOLDERS.treasure;
}

/**
 * The sprite a placed Item object (kind "item") draws: its own `sprite` prop, else its catalogue
 * item's sprite, else (no `itemId`: a pile of coins) the coin sprite for its gold (`coins`: the project's bands, default the item sheet's); then, if the atlas
 * lacks that, the `SB_ITEM_<kind>` placeholder (spriteForItem). A deleted catalogue item draws the
 * treasure placeholder.
 */
export function spriteForPlacedItem(o: Pick<PlacedObject, "props">, itemById: (id: string) => ItemDef | undefined, has: (name: string) => boolean, coins?: CoinLook): string | null {
  if (o.props.sprite === null) return null;
  const own = typeof o.props.sprite === "string" ? o.props.sprite : "";
  const id = typeof o.props.itemId === "string" ? o.props.itemId : "";
  const def = id ? itemById(id) : undefined;
  const sprite = own || (id ? (def?.sprite ?? "") : coinSprite(placedItemGold(o.props), coins));
  return spriteForItem({ sprite, kind: id ? (def?.kind ?? "treasure") : "coins" }, has);
}

/**
 * The level with every placed Item's `sprite` prop filled in from the catalogue (spriteForPlacedItem),
 * so views that only know `spriteForObject` (the editor's markers and billboards) draw the item's
 * own art. Returns the same level when it has no Item objects.
 */
export function withPlacedItemSprites(level: Level, itemById: (id: string) => ItemDef | undefined, has: (name: string) => boolean, coins?: CoinLook): Level {
  if (!level.objects.some((o) => o.kind === "item")) return level;
  return {
    ...level,
    objects: level.objects.map((o) => (o.kind === "item" ? { ...o, props: { ...o.props, sprite: spriteForPlacedItem(o, itemById, has, coins) } } : o)), // null (no sprite) stays null
  };
}

/** Every prop key that names a sprite and so can be set to none (`null`). */
const SPRITE_KEYS = ["sprite", "midSprite", "extendedSprite", "brokenSprite", "onSprite", "pressedSprite", "openedSprite"];

/** True when the object's sprite prop `key` is set to "none" (`null`), as opposed to blank (`""`, placeholder or default art). */
export function isNoSprite(o: Pick<PlacedObject, "props">, key = "sprite"): boolean {
  return Object.prototype.hasOwnProperty.call(o.props, key) && o.props[key] === null;
}

/** The object with its none (`null`) sprite props turned into blank, so the editor falls back to placeholders. */
function withoutNoSprites(o: PlacedObject): PlacedObject {
  if (!SPRITE_KEYS.some((k) => isNoSprite(o, k))) return o;
  const props = { ...o.props };
  for (const k of SPRITE_KEYS) if (props[k] === null) props[k] = "";
  return { ...o, props };
}

/** Objects with a second look: the prop naming its sprite, and the placeholder used when that's blank (none = the first look). */
const ALT_LOOKS: Record<string, { key: string; placeholder?: string }> = {
  loot: { key: "openedSprite", placeholder: "SB_LOOT_OPEN" },
  lever: { key: "onSprite", placeholder: "SB_TRAP_lever_on" },
  wallButton: { key: "pressedSprite", placeholder: "SB_TRAP_wallButton_pressed" },
  // Blank: a light looks the same lit and out.
  light: { key: "onSprite" },
};

/** The ALT_LOOKS entry for an object, if it has a second look. */
export function altLook(o: PlacedObject): { key: string; placeholder?: string } | undefined {
  return ALT_LOOKS[o.kind === "trap" ? (o.trapType ?? "") : o.kind];
}

/**
 * The atlas sprite to draw for an object. Blades with no at-rest sprite draw `SB_BLANK` unless
 * `opts.editor` (editor views keep the placeholder marker). `active` picks the second look of
 * objects that have one: opened loot, a lever that's on (default: its
 * "Starts on"), a light that's lit (default: its "Starts lit"), a pressed wall button.
 *
 * Returns `null` ("nothing to draw") in play when the look being asked for is set to none (`null`),
 * and, for a tripwire, when its sprite is blank or none (the line is drawn instead). Never `""`.
 * With `opts.editor` the result is never `null`: a none look gets its placeholder as a marker.
 * An illusory wall is always its placeholder icon (its Sprite is a wall texture, not an object sprite).
 */
export function spriteForObject(o: PlacedObject, active?: boolean, frame?: 0 | 1 | 2, opts?: { editor?: boolean; broken?: boolean }): string | null {
  // An illusory wall's Sprite is the texture on its faces (surface paint): its marker is always the placeholder icon.
  if (o.kind === "trap" && o.trapType === "illusoryWall") return spriteForTrap("illusoryWall");
  if (opts?.editor) o = withoutNoSprites(o);
  else if (o.trapType === "tripwire" && o.kind === "trap" && tripwireDrawMode(o) === "line") return null;
  if (opts?.broken && !opts.editor && isBladeTrap(o)) {
    const b = o.props.brokenSprite;
    if (b === null) return null;
    if (typeof b === "string" && b) return b;
  }
  if (isBladeTrap(o) && !frame && !opts?.editor && !(typeof o.props.sprite === "string" && o.props.sprite)) return o.props.sprite === null ? null : BLANK_SPRITE;
  if (frame && isBladeTrap(o)) {
    // The disc has only an extended sprite: it shows it on the 1/3 frames too (it slides rather than swings).
    const key = frame === 1 && !slidesOut(o.trapType) ? "midSprite" : "extendedSprite";
    const named = o.props[key];
    if (named === null) return null;
    if (typeof named === "string" && named) return named;
    // The axe has its own art for these frames (also covers saved axes whose fields are blank).
    if (o.trapType === "axeBlade") return frame === 1 ? AXE_MID_SPRITE : AXE_EXTENDED_SPRITE;
    // Only the recessed sprite is set: keep showing it rather than a mismatched placeholder.
    if (typeof o.props.sprite === "string" && o.props.sprite) return o.props.sprite;
    return bladeFrameSprite(o.trapType!, slidesOut(o.trapType) ? 2 : frame);
  }
  const alt = altLook(o);
  const on = active ?? ((o.trapType === "lever" && o.props.startsOn === true) || (isPlacedLight(o) && startsLit(o)));
  if (alt && on && o.props[alt.key] === null) return null;
  if (alt && on) {
    const named = o.props[alt.key];
    const look = typeof named === "string" && named ? named : alt.placeholder;
    if (look) return look;
  }
  if (o.props.sprite === null) return null;
  // Any object can name an atlas sprite explicitly (texture-pack art).
  const custom = typeof o.props.sprite === "string" ? o.props.sprite : "";
  if (custom) return custom;
  switch (o.kind) {
    case "playerStart": return "SB_PLAYER_START";
    case "stairs": return o.props.direction === "up" ? "SB_STAIRS_UP" : "SB_STAIRS_DOWN";
    case "monster": return "SB_MONSTER";
    case "npc": return "SB_NPC";
    case "decoration": return "SB_DECOR";
    case "loot": return "SB_LOOT";
    // Without the catalogue (see spriteForPlacedItem), by what it is: coins, or some item.
    case "item": return typeof o.props.itemId === "string" && o.props.itemId ? ITEM_PLACEHOLDERS.treasure : ITEM_PLACEHOLDERS.coins;
    case "trap": return getTrapType(o.trapType) ? spriteForTrap(o.trapType!) : "SB_TRAP_unknown";
  }
}

function buildSprites(): [string, Draw][] {
  const list: [string, Draw][] = [
    [WALL_TILE, drawWall],
    [FLOOR_TILE, drawFloor],
    [CEIL_TILE, drawCeil],
    ["SB_PLAYER_START", token(PAL.playerStart, "@")],
    ["SB_STAIRS_DOWN", token(PAL.stairs, "▼")],
    ["SB_STAIRS_UP", token(PAL.stairs, "▲")],
    ["SB_MONSTER", token(PAL.monster, "M", PAL.glyph)],
    ["SB_NPC", token(PAL.npc, "N", PAL.glyph)],
    ["SB_DECOR", crate(PAL.decoration, "◘")],
    ["SB_LOOT", crate(PAL.loot, "$")],
    ["SB_LOOT_OPEN", crate(PAL.lootOpen, "·")],
    ["SB_ITEM_coins", item(PAL.loot, "$")],
    ["SB_ITEM_treasure", item(PAL.loot, "*")],
    ["SB_ITEM_consumable", item(PAL.consumable, "!", PAL.glyph)],
    ["SB_ITEM_key", item(PAL.decoration, "k")],
    ["SB_ITEM_junk", item(PAL.junk, "x")],
    ["SB_TRAP_unknown", token(PAL.decoration, "?")],
    [BLANK_SPRITE, () => {}],
  ];
  for (const t of TRAP_TYPES)
    list.push([spriteForTrap(t.id), token(isGate({ kind: "trap", trapType: t.id }) ? PAL.gate : t.category === "effect" ? PAL.trap : PAL.trigger, t.icon)]);
  for (const id of BLADE_TYPES) {
    const icon = getTrapType(id)!.icon;
    if (!slidesOut(id)) list.push([bladeFrameSprite(id, 1), token(PAL.bladeMid, icon)]);
    list.push([bladeFrameSprite(id, 2), token(PAL.bladeFull, icon)]);
  }
  list.push(["SB_TRAP_lever_on", token(PAL.trigger, "⊤")]);
  list.push(["SB_TRAP_wallButton_pressed", token(PAL.trigger, "◦")]);
  return list;
}

/** Every placeholder sprite name (SB_*). */
export const placeholderSpriteNames = (): string[] => buildSprites().map(([n]) => n);

/** Draw the placeholder sprites into a canvas + atlas JSON (an atomic-core AtlasSource). */
export function placeholderSource(): AtlasSource {
  const sprites = buildSprites();
  const cols = 8;
  const rows = Math.ceil(sprites.length / cols);
  const canvas = document.createElement("canvas");
  canvas.width = cols * TILE;
  canvas.height = rows * TILE;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  const frames: TextureAtlasJson["frames"] = {};
  sprites.forEach(([name, draw], i) => {
    const x = (i % cols) * TILE;
    const y = Math.floor(i / cols) * TILE;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, TILE, TILE);
    ctx.clip();
    draw(ctx);
    ctx.restore();
    frames[name] = {
      frame: { x, y, w: TILE, h: TILE },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: TILE, h: TILE },
      sourceSize: { w: TILE, h: TILE },
      pivot: { x: 0.5, y: 0.5 },
    };
  });
  const atlasJson: TextureAtlasJson = {
    frames,
    meta: { image: "placeholder.png", size: { w: canvas.width, h: canvas.height }, scale: 1 },
  };
  return { imageUrl: canvas.toDataURL("image/png"), atlasJson };
}

/** The Roguelike tile atlas (all light-level variants). */
export function RoguelikeSource(): AtlasSource {
  return { imageUrl: tileAtlasUrl, atlasJson: tileAtlasJson as TextureAtlasJson };
}

/** The 253 code page 437 glyph sprites (`ascii/064` is "@"), white on transparent, 64x64 each. */
export function asciiSource(): AtlasSource {
  return { imageUrl: asciiAtlasUrl, atlasJson: asciiAtlasJson as TextureAtlasJson };
}

/** The item sheet's light-band copies: `items l<n>.png`, packed as `items/light<n>/<name>`. */
const ITEM_BAND_URLS: readonly [number, string][] = [];//[[1, itemsLight1Url], [2, itemsLight2Url], [3, itemsLight3Url]];
const ITEM_PREFIX = "items/";

/** `items/<name>` → `items/light<n>/<name>` (the band copy's frame name). */
export const itemBandName = (name: string, n: number) => `${ITEM_PREFIX}light${n}/${name.slice(ITEM_PREFIX.length)}`;

/** A band copy's frame name (hidden from sprite pickers: the base frame stands for the brush). */
export const isItemBandName = (name: string) => /^items\/light\d+\//.test(name);

/**
 * Pure: atomic-core paletteBands brushes for the item sheet. Each base frame `items/<name>` maps to
 * itself (level 0, the brightest) then its three band copies, so floor items darken with distance
 * like tiles do. Names outside `items/` (and band copies themselves) are ignored.
 */
export function itemBrushes(frameNames: Iterable<string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of frameNames) {
    if (!name.startsWith(ITEM_PREFIX) || isItemBandName(name)) continue;
    out[name] = [name, ...ITEM_BAND_URLS.map(([n]) => itemBandName(name, n))];
  }
  return out;
}

/**
 * Pure: the brushes of each item frame's baked rotated copies (`items/<name>~rot<deg>` maps to
 * itself and its rotated band copies), so a turned item darkens with distance like the upright one.
 * Only items whose rotated copies are all in the atlas (`has`) are listed.
 */
export function rotatedItemBrushes(frameNames: Iterable<string>, has: (name: string) => boolean = () => true): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [name, bands] of Object.entries(itemBrushes(frameNames)))
    for (const deg of SPRITE_ROTATIONS) {
      const turned = bands.map((b) => rotatedName(b, deg));
      if (turned.every(has)) out[rotatedName(name, deg)] = turned;
    }
  return out;
}

/** Brushes for every frame of the bundled item sheet (pass as `paletteBands.brushes`). */
const ITEM_FRAME_NAMES = Object.keys((itemsJson as TextureAtlasJson).frames);
export const ITEM_BRUSHES: Readonly<Record<string, string[]>> = itemBrushes(ITEM_FRAME_NAMES);

/** `ITEM_BRUSHES` plus the brushes of the rotated item copies this atlas has baked. */
export function itemBrushesFor(atlas: Pick<AtlasBundle, "packed">): Record<string, string[]> {
  return { ...ITEM_BRUSHES, ...rotatedItemBrushes(ITEM_FRAME_NAMES, (n) => !!atlas.packed.getByName(n)) };
}

/** The item sheet (`items/<name>`) plus its three band copies, as atlas sources. */
export function itemSources(): AtlasSource[] {
  const json = itemsJson as TextureAtlasJson;
  const bands = ITEM_BAND_URLS.map(([n, url]): AtlasSource => ({
    imageUrl: url,
    atlasJson: {
      frames: Object.fromEntries(Object.entries(json.frames).filter(([k]) => k.startsWith(ITEM_PREFIX)).map(([k, f]) => [itemBandName(k, n), f])),
      meta: { ...json.meta, image: `items l${n}.png` },
    },
  }));
  return [...bands];//[{ imageUrl: itemsUrl, atlasJson: json }, ...bands];
}

/** `src` with its image re-encoded from its exact stored pixel values (no colour profile). */
async function withRawImage(src: AtlasSource): Promise<AtlasSource> {
  return { ...src, imageUrl: await rawImageUrl(src.imageUrl) };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  return (img.decode ? img.decode() : new Promise((res, rej) => { img.onload = () => res(undefined); img.onerror = rej; })).then(() => img);
}

/**
 * The atlas-mirror fallback for idle sway's sprite flip (see liveLevel.ts's `setFlip`, and the
 * plan's "Engine fallback" edge case): a horizontally-mirrored copy of every frame in `src`,
 * renamed "`<name>${FLIP_SUFFIX}`". Flips the whole source image once (cheaper than per-frame,
 * and it keeps every frame's own pixels untouched) and remaps each frame's `x`/pivot inside it.
 *
 * Known limitation: trimmed, rotated source frames (possible via "Import atlas…" on a hand-built
 * TexturePacker JSON) aren't mirrored precisely — their `frame.x` moves but `rotation` doesn't
 * un-rotate first. None of this app's own atlas generation (placeholder sprites, the texture pack
 * composite) produces trimmed or rotated frames, so this only matters for unusual imports, and
 * only until the real engine flag ships.
 */
/** Roguelike-sheet frames that get a baked `~flipX` mirror: the axe blade frames, every light level. */
/**
 * Idle sway's mirror name for a billboard tile, or the unmirrored one back. A rotated tile
 * "`<name>~rot<d>`" has no mirror of its own; its mirror is the mirrored sprite turned the other
 * way ("`<name>~flipX~rot<360-d>`"), since mirroring a turned image equals turning the mirror back.
 */
export function swayTile(tile: string, flipped: boolean): string {
  const flippedRot = /^(.*)~flipX~rot(90|180|270)$/.exec(tile);
  const base = flippedRot
    ? `${flippedRot[1]}~rot${(360 - Number(flippedRot[2])) % 360}`
    : tile.endsWith(FLIP_SUFFIX) ? tile.slice(0, -FLIP_SUFFIX.length) : tile;
  if (!flipped) return base;
  const rot = /^(.*)~rot(90|180|270)$/.exec(base);
  return rot ? `${rot[1]}${FLIP_SUFFIX}~rot${(360 - Number(rot[2])) % 360}` : base + FLIP_SUFFIX;
}

export const isRoguelikeMirrored = (name: string): boolean => /^tiles\/light\d\/axe_/.test(name);

async function mirroredSource(src: AtlasSource, keep: (name: string) => boolean = () => true): Promise<AtlasSource> {
  const img = await loadImage(src.imageUrl);
  const w = src.atlasJson.meta.size.w, h = src.atlasJson.meta.size.h;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, w);
  canvas.height = Math.max(1, h);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(img, 0, 0, w, h);
  const frames: TextureAtlasJson["frames"] = {};
  for (const [name, f] of Object.entries(src.atlasJson.frames)) {
    if (!keep(name)) continue;
    frames[name + FLIP_SUFFIX] = {
      ...f,
      frame: { ...f.frame, x: w - f.frame.x - f.frame.w },
      spriteSourceSize: { ...f.spriteSourceSize, x: f.sourceSize.w - f.spriteSourceSize.x - f.spriteSourceSize.w },
      pivot: { x: 1 - (f.pivot?.x ?? 0.5), y: f.pivot?.y ?? 0.5 },
    };
  }
  return {
    imageUrl: canvas.toDataURL("image/png"),
    atlasJson: { frames, meta: { ...src.atlasJson.meta, image: `${src.atlasJson.meta.image}${FLIP_SUFFIX}` } },
  };
}

/**
 * Pure layout for rotatedSource: each kept frame's rotated copy in a square grid of cells sized to
 * the largest frame, with its atlas entry ("<name>~rot<deg>"). A pivot turns with the frame.
 */
export function rotatedLayout(frames: TextureAtlasJson["frames"], deg: Exclude<SpriteRotation, 0>, keep: (name: string) => boolean) {
  const kept = Object.entries(frames).filter(([n]) => keep(n));
  const cell = Math.max(1, ...kept.map(([, f]) => Math.max(f.frame.w, f.frame.h)));
  const cols = Math.max(1, Math.ceil(Math.sqrt(kept.length)));
  const quarter = deg !== 180;
  const out: TextureAtlasJson["frames"] = {};
  const draws: { src: { x: number; y: number; w: number; h: number }; x: number; y: number; w: number; h: number }[] = [];
  kept.forEach(([name, f], i) => {
    const w = quarter ? f.frame.h : f.frame.w;
    const h = quarter ? f.frame.w : f.frame.h;
    const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
    const px = f.pivot?.x ?? 0.5, py = f.pivot?.y ?? 0.5;
    const pivot = deg === 90 ? { x: 1 - py, y: px } : deg === 180 ? { x: 1 - px, y: 1 - py } : { x: py, y: 1 - px };
    out[rotatedName(name, deg)] = { ...f, frame: { x, y, w, h }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w, h }, sourceSize: { w, h }, pivot };
    draws.push({ src: f.frame, x, y, w, h });
  });
  return { frames: out, draws, size: { w: cols * cell, h: Math.max(1, Math.ceil(kept.length / cols)) * cell } };
}

/** Copies of the kept frames of `src` turned `deg` clockwise, as their own atlas source. */
async function rotatedSource(src: AtlasSource, deg: Exclude<SpriteRotation, 0>, keep: (name: string) => boolean = () => true): Promise<AtlasSource> {
  const img = await loadImage(src.imageUrl);
  const { frames, draws, size } = rotatedLayout(src.atlasJson.frames, deg, keep);
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  for (const d of draws) {
    ctx.save();
    ctx.translate(d.x + d.w / 2, d.y + d.h / 2);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.drawImage(img, d.src.x, d.src.y, d.src.w, d.src.h, -d.src.w / 2, -d.src.h / 2, d.src.w, d.src.h);
    ctx.restore();
  }
  return {
    imageUrl: canvas.toDataURL("image/png"),
    atlasJson: { frames, meta: { ...src.atlasJson.meta, image: `${src.atlasJson.meta.image}~rot${deg}`, size } },
  };
}

/**
 * Pack the placeholder sprites, the Roguelike tiles, the item sheet (with its light-band copies),
 * plus any user texture-pack sources into one atlas. Later sources win on duplicate names, so a pack tile named e.g.
 * SB_MONSTER replaces that placeholder everywhere.
 */
export async function createAtlasBundle(
  extraIn: AtlasSource[] = [],
  roles?: Partial<TileRoles>,
  needs: readonly RotationNeed[] = [],
  heights: HeightSource | null = null,
): Promise<AtlasBundle> {
  const placeholder = placeholderSource();
  // Every image source is re-decoded with exact pixel values first, so a colour profile embedded
  // in an art PNG (or a texture pack) can't shift its colours off the palette (see rawImage.ts).
  const itemSrcs = itemSources();
  const [Roguelike, ascii, ...rest] = await Promise.all([RoguelikeSource(), asciiSource(), ...itemSrcs, ...extraIn].map(withRawImage));
  const items = rest.slice(0, itemSrcs.length);
  const extra = rest.slice(itemSrcs.length);
  const baseSources = [placeholder, Roguelike, ...items, ascii, ...extra];
  // Idle sway's atlas-mirror fallback (see FLIP_SUFFIX / liveLevel.ts's setFlip): bake a flipped
  // copy of every placeholder and texture-pack sprite now, so flipping one later is just a tile
  // swap. From the (large) Roguelike sheet only the axe blade frames are mirrored (the blade's
  // retracting 1/3 frame is drawn flipped); mirroring all of it would bloat the packed texture.
  const mirrorSources = await Promise.all([
    ...[placeholder, ascii, ...extra].map((s) => mirroredSource(s)),
    mirroredSource(Roguelike, isRoguelikeMirrored),
  ]);
  // Rotated copies for Rotate (atomic-core billboards can't spin a sprite). Always baked: every
  // placeholder and texture-pack sprite, and the Roguelike spike/sawblade art. The rest of the
  // Roguelike tiles, the ASCII glyphs and the item sheet (with their light levels, so distance shading still
  // finds them) are baked only for the sprites `needs` lists, so a project with no Rotate set
  // keeps the small atlas. Until a rebuild with a new need lands, `rotatedSprite` falls back.
  const needFamilies = (deg: number) => new Set(needs.filter((n) => n.deg === deg).map((n) => bakeFamily(n.name)));
  const rotateSources = await Promise.all(SPRITE_ROTATIONS.flatMap((deg) => {
    const fam = needFamilies(deg);
    const wanted = (n: string) => isRoguelikeRotated(n) || fam.has(bakeFamily(n));
    return [
      ...[placeholder, ...extra].map((s) => rotatedSource(s, deg, isRotationBaked)),
      rotatedSource(Roguelike, deg, wanted),
      ...(fam.size ? [ascii, ...items].map((s) => rotatedSource(s, deg, wanted)) : []),
    ];
  }));
  // A swaying billboard with Rotate mirrors to its mirrored sprite turned the other way (see
  // swayTile); bake those only for the placeholder and texture-pack sprites objects need.
  const flipRotSources = needs.length ? await Promise.all(SPRITE_ROTATIONS.map((deg) => {
    const wanted = new Set(needs.filter((n) => n.deg === (360 - deg) % 360).map((n) => n.name + FLIP_SUFFIX));
    return wanted.size ? mirrorSources.slice(0, 2 + extra.length).map((s) => rotatedSource(s, deg, (n) => wanted.has(n))) : [];
  })).then((groups) => Promise.all(groups.flat())) : [];
  const sources = [...baseSources, ...mirrorSources, ...rotateSources, ...flipRotSources];
  const packed = await loadMultiAtlas(sources, { showLoadingScreen: false });
  // Pack frames win name collisions, so their normals land on the rects their colours use. The
  // rotated and mirrored copies have other names and get none (billboards don't bump).
  const normals = heights ? await buildNormalAtlas(packed, heights) : null;
  // `~flipX` mirrors (and `~rot<deg>` copies) are baked into `packed` (so setFlip can resolve them) but left out of every
  // name list below — they're an implementation detail, not something to offer in sprite pickers.
  const names = new Set(baseSources.flatMap((s) => Object.keys(s.atlasJson.frames)));
  const pick = (name: string | undefined, fallback: string) => (name && names.has(name) ? name : fallback);
  const tex = packed.texture;
  const packSpriteNames = [...new Set(extra.flatMap((s) => Object.keys(s.atlasJson.frames)))].sort();
  const attributes = collectAttributes(baseSources);
  return {
    packed,
    resolver: packedAtlasResolver(packed),
    // Item band copies (items/light<n>/…) are only reached through ITEM_BRUSHES.
    spriteNames: [...names].filter((n) => !isItemBandName(n)).sort(),
    packSpriteNames,
    tileNames: [...names].filter((n) => n.startsWith("tiles/light0/")).sort().concat(packSpriteNames),
    wallTile: pick(roles?.wallTile, DEFAULT_WALL),
    floorTile: pick(roles?.floorTile, DEFAULT_FLOOR),
    ceilTile: pick(roles?.ceilTile, DEFAULT_CEIL),
    // No placeholder default: absent, "" or an unknown name is None.
    ...(roles?.topTile && names.has(roles.topTile) ? { topTile: roles.topTile } : {}),
    spriteSize(name: string) {
      const sp = packed.getByName(name);
      if (!sp) return { w: TILE, h: TILE };
      return { w: Math.max(1, Math.round(sp.uvW * tex.width)), h: Math.max(1, Math.round(sp.uvH * tex.height)) };
    },
    spriteAttributes(name: string) {
      return attributes[name] ?? {};
    },
    normals,
  };
}

export const createPlaceholderAtlas = () => createAtlasBundle();
