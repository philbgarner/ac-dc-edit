/**
 * The user's texture packs: sets of editable pixel-art tiles (same draft
 * model as ac-dc-edit's atlas editor), persisted in IndexedDB. One is active:
 * it is composited into an atomic-core atlas source on top of the placeholder sprites.
 */
import type { AtlasSource, TextureAtlasJson } from "atomic-core";
import { compositeAtlasDraft } from "./compositeAtlas";
import { clampTileBump } from "./normalMap";
import { attributesFromRecord, type AtlasDraft, type TileAttribute, type TileDraft } from "./types";
import { decodeRawImage } from "../engine/rawImage";
import { changeRecords, loadRecord, loadRecords, saveRecord, downloadBlob } from "../model/persistence";
import { createAtlasBundle, type AtlasBundle, type RotationNeed } from "../engine/placeholderAtlas";
import type { HeightSource } from "../engine/normalAtlas";
import type { PackFiles } from "../export/gameZip";
import { PALETTE } from "../palette";
import { buildPackZip, readPackZip, type NamedPack } from "../export/packZip";
import { packInfo, sortPacks, uniquePackName, type PackInfo, samePackContent, type PackContent } from "./packLibrary";

/** Each pack is a record of its own, so two tabs editing different packs don't overwrite each other. */
const PACK_PREFIX = "texturePack:";
/** The id of the pack the editor uses. */
const ACTIVE_KEY = "activeTexturePack";
/** The only pack, from before there could be several. Copied into the list once, by loadActivePack. */
const LEGACY_KEY = "texturePack";
export const MAX_TILE = 512;

interface StoredTile {
  id: string;
  name: string;
  width: number;
  height: number;
  pngBlob: Blob;
  attributes: TileAttribute[];
  /** The tile's height layer (absent = flat). */
  heightMapBlob?: Blob;
  /** Bump strength (absent = 1). */
  bump?: number;
}

interface StoredPack {
  id: string;
  name: string;
  palette: string[];
  roles: AtlasDraft["roles"];
  tiles: StoredTile[];
}

export function newId(): string {
  return crypto.randomUUID();
}

/** A new, empty pack whose swatches are `palette` (the caller passes the active level's palette). */
export function emptyPack(palette: readonly string[] = PALETTE): AtlasDraft {
  return { id: newId(), name: "Roguelike-tiles", tiles: [], palette: [...palette], roles: { wallTile: "", floorTile: "", ceilTile: "", topTile: "" } };
}

export function createBlankCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png");
  });
}

/** A blank (all transparent = flat) height canvas of the tile's size. */
export function newHeightCanvas(t: TileDraft): HTMLCanvasElement {
  return createBlankCanvas(t.width, t.height);
}

/**
 * A height canvas for `t` from an image: drawn at 0,0 clipped to the tile size, every pixel turned
 * grey (v = round(0.299r + 0.587g + 0.114b)), alpha 255 where the source alpha is ≥ 128, else 0.
 */
export function heightFromImage(t: TileDraft, img: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement {
  const canvas = newHeightCanvas(t);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, t.width, t.height);
  greyHeights(data.data);
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/** In place: RGBA → grey heights with binary alpha (see `heightFromImage`). */
export function greyHeights(d: Uint8ClampedArray): void {
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = d[i + 3] >= 128 ? 255 : 0;
  }
}

/** A frame's `bump` (our export's non-standard field), clamped; undefined when it isn't a number. */
export function frameBump(f: unknown): number | undefined {
  const b = (f as { bump?: unknown } | null)?.bump;
  return typeof b === "number" ? clampTileBump(b) : undefined;
}

/** True when every pixel's alpha is 0. */
export function allTransparent(d: ArrayLike<number>): boolean {
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return false;
  return true;
}

/** New tile whose pixels come from an image (clipped to MAX_TILE). */
export function tileFromImage(name: string, img: CanvasImageSource & { width: number; height: number }): TileDraft {
  const width = Math.max(1, Math.min(MAX_TILE, img.width));
  const height = Math.max(1, Math.min(MAX_TILE, img.height));
  const canvas = createBlankCanvas(width, height);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  return { id: newId(), name, width, height, canvas, attributes: [] };
}

/** A copy of a tile under a new id, sharing no canvas with it. */
function copyTile(t: TileDraft): TileDraft {
  return {
    ...t,
    id: newId(),
    canvas: tileFromImage(t.name, t.canvas).canvas,
    attributes: structuredClone(t.attributes),
    ...(t.heightMap ? { heightMap: tileFromImage(t.name, t.heightMap).canvas } : {}),
  };
}

/** `draft` with copies of `tiles` added. A name it already has is numbered; its roles don't change. */
export function addTileCopies(draft: AtlasDraft, tiles: readonly TileDraft[], copy = copyTile): { pack: AtlasDraft; renamed: number } {
  let pack = draft;
  let renamed = 0;
  for (const t of tiles) {
    const name = untakenName(pack, t.name);
    if (name !== t.name) renamed++;
    pack = { ...pack, tiles: [...pack.tiles, { ...copy(t), name }] };
  }
  return { pack, renamed };
}

/** A copy of `draft` under a new id and `name`, sharing no canvases with it. */
export function copyPack(draft: AtlasDraft, name: string): AtlasDraft {
  return {
    id: newId(),
    name,
    palette: [...draft.palette],
    roles: { ...draft.roles },
    tiles: draft.tiles.map(copyTile),
  };
}

/** Save the pack and, unless `activate` is false, make it the active one. */
export async function savePack(draft: AtlasDraft, activate = true): Promise<void> {
  const tiles: StoredTile[] = await Promise.all(
    draft.tiles.map(async (t) => ({
      id: t.id,
      name: t.name,
      width: t.width,
      height: t.height,
      pngBlob: await canvasToBlob(t.canvas),
      attributes: t.attributes,
      ...(t.heightMap ? { heightMapBlob: await canvasToBlob(t.heightMap) } : {}),
      ...(t.bump !== undefined ? { bump: t.bump } : {}),
    })),
  );
  const stored: StoredPack = { id: draft.id, name: draft.name, palette: draft.palette, roles: draft.roles, tiles };
  await changeRecords({ [PACK_PREFIX + draft.id]: stored, ...(activate ? { [ACTIVE_KEY]: draft.id } : {}) });
}

/** The saved packs, sorted by name. */
export async function listPacks(): Promise<PackInfo[]> {
  return sortPacks((await loadRecords<StoredPack>(PACK_PREFIX)).map(packInfo));
}

export function setActivePack(id: string): Promise<void> {
  return saveRecord(ACTIVE_KEY, id);
}

/** Delete a saved pack for good. */
export async function deletePack(id: string): Promise<void> {
  const legacy = await loadRecord<StoredPack>(LEGACY_KEY);
  await changeRecords({}, [PACK_PREFIX + id, ...(legacy?.id === id ? [LEGACY_KEY] : [])]);
}

/**
 * The active pack (see loadPack), or null when none is saved. The first call copies the single pack of
 * older versions into the list; that record stays as it was, so an older version still finds its pack.
 */
export async function loadActivePack(palette: readonly string[] = PALETTE): Promise<AtlasDraft | null> {
  let id = await loadRecord<string>(ACTIVE_KEY);
  if (id === undefined) {
    const legacy = await loadRecord<StoredPack>(LEGACY_KEY);
    if (legacy) {
      id = legacy.id;
      await changeRecords({ [PACK_PREFIX + id]: legacy, [ACTIVE_KEY]: id });
    }
  }
  const active = id === undefined ? null : await loadPack(id, palette);
  if (active) return active;
  // Deleted in another tab: use any other pack.
  const [first] = await listPacks();
  return first ? loadPack(first.id, palette) : null;
}

/** A saved pack, or null. Its swatches are `palette` (the active level's); the stored palette is ignored. */
export async function loadPack(id: string, palette: readonly string[] = PALETTE): Promise<AtlasDraft | null> {
  const s = await loadRecord<StoredPack>(PACK_PREFIX + id);
  if (!s) return null;
  const tiles = await Promise.all(
    s.tiles.map(async (t) => {
      const bitmap = await decodeRawImage(t.pngBlob);
      const tile = tileFromImage(t.name, bitmap);
      const out: TileDraft = { ...tile, id: t.id, width: t.width, height: t.height, attributes: t.attributes };
      // A height that won't decode costs only that tile its height: a rejection here would fail the
      // whole pack.
      const hb = t.heightMapBlob
        ? await decodeRawImage(t.heightMapBlob).catch((err: unknown) => {
            console.warn(`Texture pack: tile "${t.name}" has a height image that can't be read; loading it without one`, err);
            return null;
          })
        : null;
      if (hb) {
        try {
          const hc = createBlankCanvas(t.width, t.height);
          const hctx = hc.getContext("2d")!;
          hctx.imageSmoothingEnabled = false;
          hctx.drawImage(hb, 0, 0);
          out.heightMap = hc;
        } finally {
          hb.close();
        }
      }
      if (t.bump !== undefined) out.bump = clampTileBump(t.bump);
      return out;
    }),
  );
  return { id: s.id, name: s.name, palette: [...palette], roles: s.roles ?? emptyPack().roles, tiles };
}

export type { HeightSource };

/**
 * Composite the pack into an atlas source atomic-core can load (null if empty), plus its heights
 * in the same frame layout (null when no tile has a height).
 */
export function packToSource(draft: AtlasDraft): { source: AtlasSource; heights: HeightSource | null } | null {
  if (!draft.tiles.length) return null;
  const { canvas, json, heightMap } = compositeAtlasDraft(draft);
  return {
    source: { imageUrl: canvas.toDataURL("image/png"), atlasJson: json },
    heights: heightMap ? { imageUrl: heightMap.toDataURL("image/png"), frames: json.frames } : null,
  };
}

export function bundleForPack(draft: AtlasDraft | null, needs: readonly RotationNeed[] = []): Promise<AtlasBundle> {
  const src = draft ? packToSource(draft) : null;
  return createAtlasBundle(src ? [src.source] : [], draft?.roles, needs, src?.heights ?? null);
}

/**
 * The pack as files called `<name>.png`, `<name>.json` and, when any tile has a height, `<name>.height.png`:
 * a TexturePacker-style PNG + JSON pair (tile attributes ride along in each frame) and the heights in the
 * same layout. Null when the pack has no tiles.
 */
export async function packFiles(draft: AtlasDraft, name: string): Promise<PackFiles | null> {
  if (!draft.tiles.length) return null;
  const { canvas, json, heightMap } = compositeAtlasDraft(draft);
  const png = async (c: HTMLCanvasElement) => new Uint8Array(await (await canvasToBlob(c)).arrayBuffer());
  return {
    image: await png(canvas),
    json: {
      ...json,
      meta: { ...json.meta, image: `${name}.png`, RoguelikeRoles: draft.roles, ...(heightMap ? { RoguelikeHeight: `${name}.height.png` } : {}) },
    },
    height: heightMap ? await png(heightMap) : null,
  };
}

/**
 * Download packs in one zip called `filename` (see packZip.ts). Packs without tiles are left out, and two with the
 * same name get a number. Returns how many packs are in it; with none, nothing is downloaded.
 */
export async function exportPacks(drafts: readonly AtlasDraft[], filename: string): Promise<number> {
  const packs: NamedPack[] = [];
  const names: PackInfo[] = [];
  for (const d of drafts) {
    const name = uniquePackName(names, d.name);
    const files = await packFiles(d, name);
    if (!files) continue;
    names.push({ ...packInfo(d), name });
    packs.push({ name, files });
  }
  if (packs.length) downloadBlob(filename, new Blob([buildPackZip(packs) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
  return packs.length;
}

const pngBlob = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" });

export interface ImportedPack {
  name: string;
  tiles: TileDraft[];
  roles?: Partial<AtlasDraft["roles"]>;
}

/** A pack in a zip, as tiles. */
export const readPackFiles = (files: PackFiles) => tilesFromAtlas(pngBlob(files.image), JSON.stringify(files.json), files.height ? pngBlob(files.height) : undefined);

const contentOf = ({ tiles, roles }: { tiles: readonly TileDraft[]; roles?: Partial<AtlasDraft["roles"]> }): PackContent => {
  const pixels = (c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  return {
    roles,
    tiles: tiles.map((t) => ({ name: t.name, width: t.width, height: t.height, attributes: t.attributes, bump: t.bump, pixels: pixels(t.canvas), heights: t.heightMap ? pixels(t.heightMap) : null })),
  };
};

/** Is `draft` what `files` holds? Both are compared as they come out of a file, since writing one can round a see-through colour. */
export async function isSamePack(draft: AtlasDraft, files: PackFiles): Promise<boolean> {
  const mine = await packFiles(draft, "pack");
  return !!mine && samePackContent(contentOf(await readPackFiles(mine)), contentOf(await readPackFiles(files)));
}

/** The packs in a zip from exportPacks (or a game's zip). One that can't be read fails them all, by name. */
export async function packsFromZip(zip: Blob): Promise<ImportedPack[]> {
  const out: ImportedPack[] = [];
  for (const { name, files } of readPackZip(new Uint8Array(await zip.arrayBuffer()))) {
    try {
      out.push({ name, ...(await readPackFiles(files)) });
    } catch (e) {
      throw new Error(`"${name}" in the zip can't be read (${(e as Error).message})`);
    }
  }
  return out;
}

/**
 * Split an atlas PNG + JSON (TexturePacker / our own export) into editable tiles. With `heightPng`
 * (our `<name>.height.png`), each frame's rect is cut from it into the tile's height layer; a tile
 * whose height rect is entirely transparent gets none. A frame's numeric `bump` is read too.
 */
export async function tilesFromAtlas(png: Blob, jsonText: string, heightPng?: Blob): Promise<{ tiles: TileDraft[]; roles?: AtlasDraft["roles"] }> {
  const json = JSON.parse(jsonText) as TextureAtlasJson & { meta?: { RoguelikeRoles?: AtlasDraft["roles"] } };
  if (!json.frames || typeof json.frames !== "object") throw new Error("JSON has no 'frames' object");
  const img = await decodeRawImage(png);
  const himg = heightPng ? await decodeRawImage(heightPng).catch((e: unknown) => { img.close(); throw e; }) : null;
  try {
    const tiles: TileDraft[] = [];
    for (const [name, f] of Object.entries(json.frames)) {
      const { x, y, w, h } = f.frame;
      const canvas = createBlankCanvas(Math.min(MAX_TILE, w), Math.min(MAX_TILE, h));
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
      const attrs = (f as unknown as { attributes?: Record<string, unknown> }).attributes;
      const tile: TileDraft = { id: newId(), name, width: canvas.width, height: canvas.height, canvas, attributes: attributesFromRecord(attrs) };
      const bump = frameBump(f);
      if (bump !== undefined) tile.bump = bump;
      if (himg) {
        const hc = createBlankCanvas(canvas.width, canvas.height);
        const hctx = hc.getContext("2d")!;
        hctx.imageSmoothingEnabled = false;
        hctx.drawImage(himg, x, y, w, h, 0, 0, w, h);
        if (!allTransparent(hctx.getImageData(0, 0, hc.width, hc.height).data)) tile.heightMap = hc;
      }
      tiles.push(tile);
    }
    return { tiles, roles: json.meta?.RoguelikeRoles };
  } finally {
    img.close();
    himg?.close();
  }
}

/** Find an unused tile name like "pasted-3". */
export function uniqueName(draft: AtlasDraft, base: string): string {
  const clean = base.replace(/\.[a-z0-9]+$/i, "").replace(/[^\w-]+/g, "_") || "tile";
  const taken = new Set(draft.tiles.map((t) => t.name));
  if (!taken.has(clean)) return clean;
  for (let i = 2; ; i++) if (!taken.has(`${clean}-${i}`)) return `${clean}-${i}`;
}

/** `name` as it is, or numbered ("a/brick-2") when a tile already has it. */
export function untakenName(draft: AtlasDraft, name: string): string {
  const taken = new Set(draft.tiles.map((t) => t.name));
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) if (!taken.has(`${name}-${i}`)) return `${name}-${i}`;
}

/**
 * `draft` with an atlas's tiles added. Names are kept, slashes and all, so a tile named after a built-in
 * one ("tiles/light0/brick_wall_stone") replaces it; only an image extension goes, and a taken name is
 * numbered. An empty pack also takes the atlas's roles, which follow their tiles' new names.
 */
export function addAtlasTiles(draft: AtlasDraft, tiles: readonly TileDraft[], roles?: Partial<AtlasDraft["roles"]>): AtlasDraft {
  let next = draft;
  const renamed = new Map<string, string>();
  for (const t of tiles) {
    const name = untakenName(next, t.name.replace(/\.(png|jpe?g|gif|webp|bmp)$/i, "") || "tile");
    renamed.set(t.name, name);
    next = { ...next, tiles: [...next.tiles, { ...t, name }] };
  }
  if (!roles || draft.tiles.length) return next;
  const out = { ...draft.roles };
  for (const k of Object.keys(out) as (keyof typeof out)[]) out[k] = renamed.get(roles[k] ?? "") ?? "";
  return { ...next, roles: out };
}

/** A deleted tile, with what it takes to put it back. */
export interface DeletedTile {
  tile: TileDraft;
  index: number;
  /** The roles it had. */
  roles: (keyof AtlasDraft["roles"])[];
}

/** Take a tile out of the pack, and out of the roles it had. Null when it isn't there. */
export function removeTile(draft: AtlasDraft, id: string): { pack: AtlasDraft; deleted: DeletedTile } | null {
  const index = draft.tiles.findIndex((t) => t.id === id);
  if (index < 0) return null;
  const tile = draft.tiles[index];
  const had = (Object.keys(draft.roles) as (keyof AtlasDraft["roles"])[]).filter((k) => draft.roles[k] === tile.name);
  const roles = { ...draft.roles };
  for (const k of had) roles[k] = "";
  return { pack: { ...draft, tiles: draft.tiles.filter((t) => t.id !== id), roles }, deleted: { tile, index, roles: had } };
}

/** Undo removeTile: numbered if its name was taken meanwhile, and without a role another tile has now. */
export function restoreTile(draft: AtlasDraft, { tile, index, roles: had }: DeletedTile): AtlasDraft {
  const name = untakenName(draft, tile.name);
  const roles = { ...draft.roles };
  for (const k of had) if (!roles[k]) roles[k] = name;
  return { ...draft, roles, tiles: [...draft.tiles.slice(0, index), { ...tile, name }, ...draft.tiles.slice(index)] };
}

/** removeTile for several tiles; ids that aren't there are skipped. */
export function removeTiles(draft: AtlasDraft, ids: readonly string[]): { pack: AtlasDraft; deleted: DeletedTile[] } {
  let pack = draft;
  const deleted: DeletedTile[] = [];
  for (const id of ids) {
    const r = removeTile(pack, id);
    if (!r) continue;
    pack = r.pack;
    deleted.push(r.deleted);
  }
  return { pack, deleted };
}

/** Undo removeTiles: last one first, so each index fits again. */
export function restoreTiles(draft: AtlasDraft, deleted: readonly DeletedTile[]): AtlasDraft {
  return deleted.reduceRight(restoreTile, draft);
}

// ── System clipboard ───────────────────────────────────────────────────────────

/** Image from a paste event (Ctrl+V), if it carries one. */
export async function imageFromPasteEvent(e: ClipboardEvent): Promise<ImageBitmap | null> {
  for (const item of Array.from(e.clipboardData?.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) return decodeRawImage(file);
    }
  }
  return null;
}

/** Image via the async Clipboard API (button-triggered paste). Throws with a readable message on failure. */
export async function imageFromClipboard(): Promise<ImageBitmap> {
  if (!navigator.clipboard?.read) throw new Error("This browser can't read images from the clipboard here — use Ctrl+V instead");
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (type) return decodeRawImage(await item.getType(type));
  }
  throw new Error("No image on the clipboard");
}

export async function copyCanvasToClipboard(canvas: HTMLCanvasElement): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Clipboard image writing isn't supported in this browser");
  const blob = await canvasToBlob(canvas);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

/** Load an image file into a bitmap (for "Import image as tile"). */
export async function imageFromFile(file: File): Promise<ImageBitmap> {
  return decodeRawImage(file);
}
