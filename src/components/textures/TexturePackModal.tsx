/**
 * Texture pack editor — ported from ac-dc-edit's AtlasEditorModal (tile list,
 * pixel canvas, palette, attributes, role assignment) with Roguelike extras:
 * system-clipboard paste/copy, per-tile undo, image/atlas import, flip,
 * snap-to-palette and PNG+JSON export, and the list of saved packs (open,
 * new, duplicate, import, rename, delete).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Modal from "../controls/Modal";
import PixelCanvas from "./PixelCanvas";
import { Checkbox } from "../controls/Checkbox";
import { IntInput } from "../controls/Inputs";
import { Select } from "../controls/Select";
import type { AtlasDraft, AttributeType, PixelTool, TileAttribute, TileDraft, TileRoles } from "../../pixelEditor/types";
import { flipCanvas, quantizeToPalette } from "../../pixelEditor/pixelOps";
import {
  addAtlasTiles, copyCanvasToClipboard, createBlankCanvas, emptyPack, exportPacks, heightFromImage, imageFromClipboard, imageFromFile, imageFromPasteEvent,
  MAX_TILE, newHeightCanvas, newId, packsFromZip, removeTiles, restoreTiles, tileFromImage, tilesFromAtlas, uniqueName, type DeletedTile, type ImportedPack,
} from "../../pixelEditor/texturePack";
import type { PackInfo } from "../../pixelEditor/packLibrary";
import { clickTile, selectedIds, selectOne } from "../../pixelEditor/tileSelection";
import { clampTileBump, heightsFromRgba, shadeTileRgba, sobelNormals, TILE_BUMP_MAX, TILE_BUMP_MIN, TILE_BUMP_STEP } from "../../pixelEditor/normalMap";
import { pickFiles } from "../../model/persistence";
import { isTyping } from "../../runtime/isTyping";
import base from "../../styles/base.module.css";
import styles from "../../styles/textures.module.css";

interface Props {
  pack: AtlasDraft;
  /** Every pack, the open one included, in list order. */
  packs: readonly PackInfo[];
  /** The active level's colour palette (the "Level palette" button and the default colours). */
  palette: readonly string[];
  onChange: (pack: AtlasDraft) => void;
  /** Rebuild the live atlas from the pack. */
  onApply: (pack: AtlasDraft) => Promise<void>;
  onClose: () => void;
  /** These save the open pack's edits first, and apply the pack they open. */
  onOpenPack: (id: string) => Promise<void>;
  /** Add a pack to the list (renamed if its name is taken) and open it. */
  onAddPack: (pack: AtlasDraft) => Promise<void>;
  /** Add several packs; the open one usually stays open. */
  onAddPacks: (packs: AtlasDraft[]) => Promise<void>;
  /** Download every pack in one zip; resolves with a message. */
  onExportAll: () => Promise<string>;
  onCopyPack: () => Promise<void>;
  /** Copy tiles into another pack (null = a new one); resolves with a message. */
  onCopyTiles: (tiles: readonly TileDraft[], packId: string | null) => Promise<string>;
  /** Delete the open pack and open another. */
  onDeletePack: () => Promise<void>;
}

const TOOLS: { id: PixelTool; label: string; title: string; key: string }[] = [
  { id: "brush", label: "✏", title: "Pencil (B) — left: primary, right: secondary", key: "KeyB" },
  { id: "eraser", label: "▱", title: "Eraser (E)", key: "KeyE" },
  { id: "marquee", label: "▭", title: "Rectangle fill (R)", key: "KeyR" },
  { id: "floodFill", label: "◍", title: "Flood fill (F)", key: "KeyF" },
];

const ROLE_SLOTS: { key: keyof TileRoles; label: string; title?: string }[] = [
  { key: "wallTile", label: "Wall" },
  { key: "floorTile", label: "Floor" },
  { key: "ceilTile", label: "Ceiling" },
  { key: "topTile", label: "Top", title: "The default top texture (the cap seen from above). With no tile used as Top, tops default to None." },
];

/** The "Copy to" list's entries that aren't packs (whose ids are UUIDs). */
const COPY_LABEL = "";
const COPY_NEW = "new";

const ATTRIBUTE_TYPES: AttributeType[] = ["string", "number", "boolean"];
const MAX_UNDO = 50;

/** Grey swatches shown instead of the palette in the Height view (black = low, white = high). */
const HEIGHT_SWATCHES = ["#000000", "#242424", "#494949", "#6d6d6d", "#929292", "#b6b6b6", "#dbdbdb", "#ffffff"];

type View = "colour" | "height" | "lit";
const VIEWS: { id: View; label: string; title: string }[] = [
  { id: "colour", label: "Colour", title: "Paint the tile's colours (H toggles Colour / Height)" },
  { id: "height", label: "Height", title: "Paint the tile's height map: white = high, black or transparent = low (H toggles Colour / Height)" },
  { id: "lit", label: "Lit", title: "Preview the bumps: a head-on wall lit from above (read only)" },
];

interface Snapshot {
  /** When it was taken, on the clock tile deletions use too: Ctrl+Z undoes the later of the two. */
  at: number;
  width: number;
  height: number;
  data: ImageData;
  /** The height layer at the time, or null when the tile had none. */
  heightData: ImageData | null;
}

/** The Lit view's canvas: the colour tile shaded by its height's normals, or null without a height. */
function litCanvas(t: TileDraft): HTMLCanvasElement | null {
  if (!t.heightMap) return null;
  const w = t.width, h = t.height;
  const hd = t.heightMap.getContext("2d")!.getImageData(0, 0, w, h).data;
  const cd = t.canvas.getContext("2d")!.getImageData(0, 0, w, h).data;
  const shaded = shadeTileRgba(cd, sobelNormals(heightsFromRgba(hd, w, h), w, h, t.bump ?? 1), w, h);
  const out = createBlankCanvas(w, h);
  out.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(shaded), w, h), 0, 0);
  return out;
}

function TileThumbnail({ tile }: { tile: TileDraft }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    const s = Math.min(c.width / tile.width, c.height / tile.height);
    const w = tile.width * s, h = tile.height * s;
    ctx.drawImage(tile.canvas, 0, 0, tile.width, tile.height, (c.width - w) / 2, (c.height - h) / 2, w, h);
  }, [tile]);
  return <canvas ref={ref} width={32} height={32} className={styles.thumb} />;
}

export default function TexturePackModal({
  pack, packs, palette, onChange, onApply, onClose, onOpenPack, onAddPack, onAddPacks, onExportAll, onCopyPack, onCopyTiles, onDeletePack,
}: Props) {
  const [selection, setSelection] = useState(() => selectOne(pack.tiles[0]?.id ?? null));
  /** The tile being edited. */
  const selectedId = selection.main;
  const setSelectedId = useCallback((id: string | null) => setSelection(selectOne(id)), []);
  const [tool, setTool] = useState<PixelTool>("brush");
  const [color, setColor] = useState<string>(() => palette[palette.length - 1] ?? "#ffffff");
  const [secondary, setSecondary] = useState<string>(() => palette[0] ?? "#000000");
  const [view, setView] = useState<View>("colour");
  const [heightColor, setHeightColor] = useState("#ffffff");
  const [heightSecondary, setHeightSecondary] = useState("#000000");
  const viewRef = useRef(view);
  viewRef.current = view;
  /** Blank height canvases for tiles without one, keyed by tile id and size; the first stroke adopts one. */
  const blankHeights = useRef(new Map<string, HTMLCanvasElement>());
  const [newName, setNewName] = useState("");
  const [newW, setNewW] = useState(16);
  const [newH, setNewH] = useState(16);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [applying, setApplying] = useState(false);
  const [dirty, setDirty] = useState(false);
  /** A pack is being opened, added or deleted: no edits until it is done. The ref is for the window listeners. */
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [, setHistoryTick] = useState(0);

  const packRef = useRef(pack);
  packRef.current = pack;
  const history = useRef(new Map<string, { undo: Snapshot[]; redo: Snapshot[] }>());

  /** Tile deletions, the last one at the end. The tiles' undo steps stay in `history`. */
  const [deleted, setDeleted] = useState<{ at: number; tiles: DeletedTile[] }[]>([]);
  const deletedRef = useRef(deleted);
  deletedRef.current = deleted;
  const clock = useRef(0);

  const selected = pack.tiles.find((t) => t.id === selectedId) ?? null;
  const tileIds = pack.tiles.map((t) => t.id);
  const pickedIds = new Set(selectedIds(tileIds, selection));
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const blankKey = (t: TileDraft) => `${t.id}:${t.width}x${t.height}`;
  const blankFor = (t: TileDraft) => {
    let c = blankHeights.current.get(blankKey(t));
    if (!c) { c = newHeightCanvas(t); blankHeights.current.set(blankKey(t), c); }
    return c;
  };
  // Recomputed whenever the tile changes (touchTile gives it a new identity).
  const lit = useMemo(() => (selected && view === "lit" ? litCanvas(selected) : null), [selected, view]);

  const say = (text: string, error = false) => setMessage({ text, error });

  const update = useCallback((next: AtlasDraft) => {
    onChange(next);
    setDirty(true);
  }, [onChange]);

  /** Replace a tile (new object identity so canvases/thumbnails redraw). */
  const touchTile = useCallback((id: string, patch: Partial<TileDraft> = {}) => {
    const p = packRef.current;
    const next = { ...p, tiles: p.tiles.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
    // Kept current at once, so two touches in one event (adopt a height, then a fill) both land.
    packRef.current = next;
    update(next);
  }, [update]);

  // ── Undo ─────────────────────────────────────────────────────────────────────

  const stackFor = (id: string) => {
    let s = history.current.get(id);
    if (!s) { s = { undo: [], redo: [] }; history.current.set(id, s); }
    return s;
  };
  const snap = (t: TileDraft): Snapshot => ({
    at: ++clock.current,
    width: t.width,
    height: t.height,
    data: t.canvas.getContext("2d")!.getImageData(0, 0, t.width, t.height),
    heightData: t.heightMap ? t.heightMap.getContext("2d")!.getImageData(0, 0, t.width, t.height) : null,
  });

  const pushUndo = useCallback(() => {
    const t = selectedRef.current;
    if (!t) return;
    const s = stackFor(t.id);
    s.undo.push(snap(t));
    if (s.undo.length > MAX_UNDO) s.undo.shift();
    s.redo = [];
    setHistoryTick((n) => n + 1);
  }, []);

  function restore(t: TileDraft, sn: Snapshot) {
    let canvas = t.canvas;
    if (sn.width !== t.width || sn.height !== t.height) canvas = createBlankCanvas(sn.width, sn.height);
    canvas.getContext("2d")!.putImageData(sn.data, 0, 0);
    let heightMap: HTMLCanvasElement | undefined;
    if (sn.heightData) {
      heightMap = createBlankCanvas(sn.width, sn.height);
      heightMap.getContext("2d")!.putImageData(sn.heightData, 0, 0);
    }
    touchTile(t.id, { canvas, width: sn.width, height: sn.height, heightMap });
  }

  /** Put back what the last delete took, and select it. */
  const undoDelete = useCallback(() => {
    const d = deletedRef.current[deletedRef.current.length - 1];
    if (!d) return;
    // Kept current at once, so holding Ctrl+Z never puts a tile back twice.
    deletedRef.current = deletedRef.current.slice(0, -1);
    setDeleted(deletedRef.current);
    packRef.current = restoreTiles(packRef.current, d.tiles);
    update(packRef.current);
    const [first, ...rest] = d.tiles.map((x) => x.tile.id);
    setSelection({ main: first, others: new Set(rest) });
  }, [update]);

  const undo = useCallback(() => {
    const t = selectedRef.current;
    const s = t && history.current.get(t.id);
    const lastDelete = deletedRef.current[deletedRef.current.length - 1];
    if (lastDelete && lastDelete.at > (s?.undo[s.undo.length - 1]?.at ?? 0)) return undoDelete();
    const sn = s?.undo.pop();
    if (!t || !s || !sn) return;
    s.redo.push(snap(t));
    restore(t, sn);
    setHistoryTick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const redo = useCallback(() => {
    const t = selectedRef.current;
    const s = t && history.current.get(t.id);
    const sn = s?.redo.pop();
    if (!t || !s || !sn) return;
    s.undo.push(snap(t));
    restore(t, sn);
    setHistoryTick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Tiles ────────────────────────────────────────────────────────────────────

  function addTile(tile: TileDraft) {
    const p = packRef.current;
    update({ ...p, tiles: [...p.tiles, tile] });
    setSelectedId(tile.id);
  }

  function handleNewTile() {
    const name = newName.trim();
    if (!name) return say("Tile name is required", true);
    if (pack.tiles.some((t) => t.name === name)) return say("A tile with this name already exists", true);
    const w = Math.max(1, Math.min(MAX_TILE, newW));
    const h = Math.max(1, Math.min(MAX_TILE, newH));
    addTile({ id: newId(), name, width: w, height: h, canvas: createBlankCanvas(w, h), attributes: [] });
    setNewName("");
    setMessage(null);
  }

  /** Delete tiles, in one undo step. */
  function deleteTiles(ids: readonly string[]) {
    const { pack: next, deleted: tiles } = removeTiles(pack, ids);
    if (!tiles.length) return;
    update(next);
    setDeleted([...deleted, { at: ++clock.current, tiles }].slice(-MAX_UNDO));
    if (selectedId === null || !ids.includes(selectedId)) return;
    const { index } = tiles[0];
    setSelectedId((next.tiles[index] ?? next.tiles[next.tiles.length - 1])?.id ?? null);
  }

  function copyTilesTo(packId: string | null) {
    const tiles = pack.tiles.filter((t) => pickedIds.has(t.id));
    void changePacks("Copy", async () => say(await onCopyTiles(tiles, packId)));
  }

  function duplicateTile(t: TileDraft) {
    const copy = tileFromImage(uniqueName(pack, `${t.name}-copy`), t.canvas);
    copy.attributes = structuredClone(t.attributes);
    if (t.heightMap) copy.heightMap = tileFromImage(copy.name, t.heightMap).canvas;
    if (t.bump !== undefined) copy.bump = t.bump;
    addTile(copy);
  }

  function renameTile(t: TileDraft, name: string) {
    if (!name || pack.tiles.some((x) => x.id !== t.id && x.name === name)) return;
    const roles = { ...pack.roles };
    for (const k of Object.keys(roles) as (keyof TileRoles)[]) if (roles[k] === t.name) roles[k] = name;
    update({ ...pack, roles, tiles: pack.tiles.map((x) => (x.id === t.id ? { ...x, name } : x)) });
  }

  function resizeTile(t: TileDraft, width: number, height: number) {
    const w = Math.max(1, Math.min(MAX_TILE, width)), h = Math.max(1, Math.min(MAX_TILE, height));
    if (w === t.width && h === t.height) return;
    pushUndo();
    const canvas = createBlankCanvas(w, h);
    canvas.getContext("2d")!.drawImage(t.canvas, 0, 0);
    let heightMap: HTMLCanvasElement | undefined;
    if (t.heightMap) {
      heightMap = createBlankCanvas(w, h);
      heightMap.getContext("2d")!.drawImage(t.heightMap, 0, 0);
    }
    touchTile(t.id, { width: w, height: h, canvas, heightMap });
  }

  /** Run `fn` on the colour canvas (and, with `alsoHeight`, on the height layer too) in one undo step. */
  function editPixels(t: TileDraft, fn: (ctx: CanvasRenderingContext2D) => void, alsoHeight = false) {
    pushUndo();
    const ctx = t.canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    fn(ctx);
    if (alsoHeight && t.heightMap) {
      const hctx = t.heightMap.getContext("2d")!;
      hctx.imageSmoothingEnabled = false;
      fn(hctx);
    }
    touchTile(t.id);
  }

  /** Draw `img` (turned grey, binary alpha) over the tile's height layer, in one undo step. */
  function pasteHeight(t: TileDraft, img: CanvasImageSource & { width: number; height: number }) {
    pushUndo();
    const next = newHeightCanvas(t);
    const ctx = next.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    if (t.heightMap) ctx.drawImage(t.heightMap, 0, 0);
    ctx.drawImage(heightFromImage(t, img), 0, 0);
    touchTile(t.id, { heightMap: next });
  }

  async function importHeight(t: TileDraft) {
    const [file] = await pickFiles("image/*", false);
    if (!file) return;
    try {
      const img = await imageFromFile(file);
      try {
        pushUndo();
        touchTile(t.id, { heightMap: heightFromImage(t, img) });
      } finally {
        img.close();
      }
      say(`Imported ${file.name} as the height of "${t.name}"`);
    } catch {
      say(`Couldn't read ${file.name}`, true);
    }
  }

  function clearHeight(t: TileDraft) {
    if (!t.heightMap) return;
    pushUndo();
    touchTile(t.id, { heightMap: undefined });
  }

  /** Height view: snapshot for undo, then adopt the blank height canvas on the first stroke. */
  function beforeHeightChange() {
    pushUndo();
    const t = selectedRef.current;
    if (t && !t.heightMap) {
      const c = blankFor(t);
      blankHeights.current.delete(blankKey(t));
      touchTile(t.id, { heightMap: c });
    }
  }

  // ── Clipboard ────────────────────────────────────────────────────────────────

  /** Paste into the selected tile (top-left, clipped) or as a new tile sized to the image. */
  const pasteImage = useCallback((img: ImageBitmap, asNew: boolean) => {
    const t = selectedRef.current;
    if (asNew || !t) {
      const tile = tileFromImage(uniqueName(packRef.current, "pasted"), img);
      addTile(tile);
      say(`Pasted ${img.width}×${img.height} as new tile "${tile.name}"${img.width > MAX_TILE || img.height > MAX_TILE ? ` (clipped to ${MAX_TILE})` : ""}`);
    } else if (viewRef.current === "height") {
      pasteHeight(t, img);
      say(`Pasted ${img.width}×${img.height} into the height of "${t.name}"${img.width > t.width || img.height > t.height ? " (clipped to tile size)" : ""}`);
    } else {
      editPixels(t, (ctx) => ctx.drawImage(img, 0, 0));
      say(`Pasted ${img.width}×${img.height} into "${t.name}"${img.width > t.width || img.height > t.height ? " (clipped to tile size)" : ""}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function pasteFromButton(asNew: boolean) {
    try {
      pasteImage(await imageFromClipboard(), asNew);
    } catch (e) {
      say((e as Error).message, true);
    }
  }

  async function copyTile(t: TileDraft) {
    try {
      await copyCanvasToClipboard(t.canvas);
      say(`Copied "${t.name}" to the clipboard`);
    } catch (e) {
      say((e as Error).message, true);
    }
  }

  // Ctrl+V anywhere in the modal (Shift = as new tile), plus editor shortcuts.
  useEffect(() => {
    let shiftHeld = false;
    const onPaste = async (e: ClipboardEvent) => {
      if (busyRef.current) return;
      if (isTyping(e.target) && !Array.from(e.clipboardData?.items ?? []).some((i) => i.type.startsWith("image/"))) return;
      const img = await imageFromPasteEvent(e);
      if (!img) {
        if (!isTyping(e.target)) say("Clipboard has no image data", true);
        return;
      }
      e.preventDefault();
      pasteImage(img, shiftHeld);
    };
    const onKey = (e: KeyboardEvent) => {
      shiftHeld = e.shiftKey;
      if (busyRef.current || isTyping(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === "KeyZ") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.code === "KeyY") { e.preventDefault(); redo(); return; }
      if (mod && e.code === "KeyC" && selectedRef.current) { e.preventDefault(); void copyTile(selectedRef.current); return; }
      if (mod) return;
      const t = TOOLS.find((x) => x.key === e.code);
      if (t) setTool(t.id);
      if (e.code === "KeyX") {
        if (view === "height") { setHeightColor(heightSecondary); setHeightSecondary(heightColor); }
        else { setColor(secondary); setSecondary(color); }
      }
      if (e.code === "KeyH") setView(view === "height" ? "colour" : "height");
    };
    const onKeyUp = (e: KeyboardEvent) => { shiftHeld = e.shiftKey; };
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color, secondary, heightColor, heightSecondary, view]);

  // ── Imports / exports ────────────────────────────────────────────────────────

  async function importImages() {
    const files = await pickFiles("image/*");
    let p = packRef.current;
    for (const f of files) {
      try {
        const tile = tileFromImage(uniqueName(p, f.name), await imageFromFile(f));
        p = { ...p, tiles: [...p.tiles, tile] };
        setSelectedId(tile.id);
      } catch {
        say(`Couldn't read ${f.name}`, true);
      }
    }
    if (files.length) { update(p); say(`Imported ${files.length} image(s)`); }
  }

  /** Ask for an atlas's files, or a zip of packs, and split them into tiles; null (with a message) when that fails. */
  async function pickPacks(): Promise<ImportedPack[] | null> {
    const files = await pickFiles(".zip,.png,.json,application/zip,image/png,application/json");
    if (!files.length) return null;
    const ends = (f: File, ext: string) => f.name.toLowerCase().endsWith(ext);
    const zip = files.find((f) => ends(f, ".zip"));
    const heightPng = files.find((f) => ends(f, ".height.png"));
    const png = files.find((f) => f !== heightPng && !ends(f, ".height.png") && (f.type === "image/png" || ends(f, ".png")));
    const json = files.find((f) => ends(f, ".json"));
    try {
      if (zip) {
        if (files.length > 1) throw new Error("pick one zip on its own");
        return await packsFromZip(zip);
      }
      if (!png || !json) throw new Error("pick a pack's zip, or an atlas PNG and its JSON together (plus its .height.png if it has one)");
      return [{ name: png.name.replace(/\.png$/i, ""), ...(await tilesFromAtlas(png, await json.text(), heightPng)) }];
    } catch (e) {
      say(`Import failed: ${(e as Error).message}`, true);
      return null;
    }
  }

  async function importAtlas() {
    const packs = await pickPacks();
    if (!packs) return;
    if (packs.length > 1) return say(`That zip has ${packs.length} packs in it; use Import pack…`, true);
    const [{ name, tiles, roles }] = packs;
    update(addAtlasTiles(packRef.current, tiles, roles));
    setSelectedId(tiles[0]?.id ?? selectedId);
    say(`Imported ${tiles.length} tiles from ${name}${tiles.some((t) => t.heightMap) ? " with heights" : ""}`);
  }

  // ── Packs ────────────────────────────────────────────────────────────────────

  /** Run a pack list action. On success the dialog starts afresh with the pack it opened. */
  async function changePacks(what: string, action: () => Promise<void>) {
    if (busyRef.current || applying) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      say(`${what} failed: ${(e as Error).message}`, true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** An exported pack comes back as it was: tile names and roles unchanged. */
  async function importPacks() {
    const imported = await pickPacks();
    if (!imported) return;
    const drafts = imported.map(({ name, tiles, roles }): AtlasDraft => {
      const fresh = emptyPack(palette);
      return { ...fresh, name, tiles, roles: { ...fresh.roles, ...roles } };
    });
    await changePacks("Import", async () => {
      if (drafts.length === 1) return onAddPack(drafts[0]);
      await onAddPacks(drafts);
      say(`Imported ${drafts.length} packs`);
    });
  }

  const exportAll = () => changePacks("Export", async () => say(await onExportAll()));

  async function exportOpenPack() {
    try {
      await exportPacks([pack], `${pack.name || "pack"}.pack.zip`);
    } catch (e) {
      say(`Export failed: ${(e as Error).message}`, true);
    }
  }

  function deleteOpenPack() {
    const n = pack.tiles.length;
    const what = `Delete the texture pack "${pack.name}"${n ? ` and its ${n} tile${n === 1 ? "" : "s"}` : ""}?`;
    const uses = n ? " Levels that use its tiles lose those textures." : "";
    if (!window.confirm(`${what}${uses} This can't be undone.`)) return;
    void changePacks("Delete", onDeletePack);
  }

  async function apply() {
    setApplying(true);
    try {
      await onApply(packRef.current);
      setDirty(false);
      say("Applied — the map and preview now use these textures");
    } catch (e) {
      say(`Apply failed: ${(e as Error).message}`, true);
    } finally {
      setApplying(false);
    }
  }

  async function close() {
    if (busyRef.current) return;
    if (dirty) await apply();
    onClose();
  }

  // ── Attributes ───────────────────────────────────────────────────────────────

  const setAttrs = (t: TileDraft, attributes: TileAttribute[]) => touchTile(t.id, { attributes });

  const lastDeleted = deleted[deleted.length - 1]?.tiles ?? [];
  const hist = selected ? history.current.get(selected.id) : undefined;

  return (
    <Modal
      title="Texture pack"
      onClose={close}
      footer={
        <>
          {message && <span className={`${base.grow} ${message.error ? styles.error : base.muted}`}>{message.text}</span>}
          {!message && <span className={`${base.grow} ${base.help}`}>Ctrl+V pastes an image into the tile (Shift+Ctrl+V: as a new tile) · Ctrl+C copies the tile · Ctrl+Z/Y undo/redo · X swaps colours</span>}
          <button onClick={() => void exportOpenPack()} disabled={busy || !pack.tiles.length} title="Download this pack as one zip (PNG + JSON, + .height.png when a tile has a height)">Export pack</button>
          <button onClick={() => void exportAll()} disabled={busy || packs.every((p) => !p.tileCount)} title="Download every pack in one zip, as a backup. Import pack… reads it">Export all packs</button>
          <button onClick={() => void apply()} disabled={applying || busy} className={dirty ? base.active : ""}>{applying ? "Applying…" : "Apply"}</button>
          <button onClick={() => void close()} disabled={busy}>Close</button>
        </>
      }
    >
      <div className={styles.modalBody} inert={busy}>
        {/* Left: pack + tiles */}
        <div className={styles.modalCol}>
          <div className={base.row}>
            <label className={base.label} style={{ width: 40 }}>Pack</label>
            <Select className={base.grow} title="The pack the editor and Export for game use" value={pack.id}
              options={packs.map((p) => ({ value: p.id, label: `${p.name || "(no name)"} (${p.tileCount})` }))}
              onChange={(id) => void changePacks("Open", () => onOpenPack(id))} />
          </div>
          <div className={base.grid2}>
            <button onClick={() => void changePacks("New pack", () => onAddPack({ ...emptyPack(palette), name: "new-pack" }))} title="Start an empty pack">New pack</button>
            <button onClick={() => void changePacks("Duplicate", onCopyPack)} title="Copy this pack and open the copy">Duplicate pack</button>
            <button onClick={() => void importPacks()} title="Select a zip from Export pack or Export all packs, or an atlas PNG and its JSON together (and its .height.png, if any); each pack is added as a new one">Import pack…</button>
            <button onClick={deleteOpenPack} title="Delete this pack and all its tiles">Delete pack</button>
          </div>
          <div className={base.row}>
            <label className={base.label} style={{ width: 40 }}>Name</label>
            <input className={base.grow} aria-label="Pack name" value={pack.name} onChange={(e) => update({ ...pack, name: e.target.value.replace(/[^\w-]+/g, "_") })} />
          </div>
          <div className={base.grid2}>
            <button onClick={() => void importImages()} title="Each image becomes a tile">Import images…</button>
            <button onClick={() => void importAtlas()} title="Select an atlas PNG and its JSON together (and its .height.png, if any), or a pack's zip; frames become tiles of this pack">Import atlas…</button>
          </div>
          <div className={base.list}>
            {pack.tiles.map((t) => {
              const roles = ROLE_SLOTS.filter((r) => pack.roles[r.key] === t.name).map((r) => r.label);
              return (
                <div key={t.id} className={`${base.listItem} ${t.id === selectedId ? base.listItemActive : pickedIds.has(t.id) ? styles.tilePicked : ""} ${styles.tileRow}`}
                  title="Ctrl+click selects more tiles, Shift+click a range"
                  onClick={(e) => setSelection(clickTile(tileIds, selection, t.id, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey }))}>
                  <TileThumbnail tile={t} />
                  <span className={base.grow} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                    {t.name}
                    {roles.length > 0 && <span className={base.muted}> ({roles.join(", ")})</span>}
                  </span>
                  <span className={base.muted}>{t.width}×{t.height}</span>
                  <button title="Delete tile" onClick={(e) => { e.stopPropagation(); deleteTiles([t.id]); }}>✕</button>
                </div>
              );
            })}
            {!pack.tiles.length && <span className={base.muted}>No tiles yet. Create one, import images, or paste with Ctrl+V.</span>}
          </div>
          {pickedIds.size > 0 && (
            <Select title="Copy the selected tiles, with their heights and attributes, into another pack. This pack stays open" value={COPY_LABEL}
              options={[
                { value: COPY_LABEL, label: `Copy ${pickedIds.size === 1 ? "tile" : `${pickedIds.size} tiles`} to…` },
                ...packs.filter((p) => p.id !== pack.id).map((p) => ({ value: p.id, label: `${p.name || "(no name)"} (${p.tileCount})` })),
                { value: COPY_NEW, label: "+ New pack" },
              ]}
              onChange={(v) => { if (v !== COPY_LABEL) copyTilesTo(v === COPY_NEW ? null : v); }} />
          )}
          {pickedIds.size > 1 && <button onClick={() => deleteTiles([...pickedIds])}>Delete {pickedIds.size} tiles</button>}
          {deleted.length > 0 && (
            <button onClick={undoDelete} title="Put back what the last delete took, until this window closes or another pack opens">
              Undo delete {lastDeleted.length === 1 ? `"${lastDeleted[0].tile.name}"` : `(${lastDeleted.length} tiles)`}
            </button>
          )}
          <div className={base.palGroup}>New tile</div>
          <input placeholder="name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleNewTile()} />
          <div className={base.row}>
            <IntInput value={newW} min={1} max={MAX_TILE} onChange={setNewW} />×
            <IntInput value={newH} min={1} max={MAX_TILE} onChange={setNewH} />
            <button onClick={handleNewTile}>+ Tile</button>
          </div>
          <div className={base.help}>
            Name a tile after a placeholder (e.g. SB_MONSTER, SB_STAIRS_DOWN, SB_TRAP_darts) to replace it everywhere.
          </div>
        </div>

        {/* Centre: canvas + tools */}
        <div className={`${styles.modalCol} ${styles.modalCenter}`}>
          {selected ? (
            <>
              <div className={base.row} style={{ alignSelf: "stretch" }}>
                <input key={selected.id} className={base.grow} defaultValue={selected.name} onBlur={(e) => renameTile(selected, e.target.value.trim())} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
                <IntInput value={selected.width} min={1} max={MAX_TILE} onChange={(w) => resizeTile(selected, w, selected.height)} />×
                <IntInput value={selected.height} min={1} max={MAX_TILE} onChange={(h) => resizeTile(selected, selected.width, h)} />
              </div>
              <div className={base.row} style={{ alignSelf: "stretch", flexWrap: "wrap" }}>
                <span className={base.muted}>Use as</span>
                {ROLE_SLOTS.map((r) => (
                  <button key={r.key} title={r.title} className={pack.roles[r.key] === selected.name ? base.active : ""}
                    onClick={() => update({ ...pack, roles: { ...pack.roles, [r.key]: pack.roles[r.key] === selected.name ? "" : selected.name } })}>
                    {r.label}
                  </button>
                ))}
              </div>
              <div className={base.row} style={{ alignSelf: "stretch", flexWrap: "wrap" }}>
                {TOOLS.map((t) => (
                  <button key={t.id} title={t.title} className={tool === t.id ? base.active : ""} style={{ fontSize: "var(--ui-text)" }} onClick={() => setTool(t.id)}>{t.label}</button>
                ))}
                {view === "height" ? (
                  <>
                    <input type="color" value={heightColor} onChange={(e) => setHeightColor(e.target.value)} title="Primary height (left click)" />
                    <input type="color" value={heightSecondary} onChange={(e) => setHeightSecondary(e.target.value)} title="Secondary height (right click)" />
                  </>
                ) : (
                  <>
                    <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title="Primary (left click)" />
                    <input type="color" value={secondary} onChange={(e) => setSecondary(e.target.value)} title="Secondary (right click)" />
                  </>
                )}
                <button disabled={!hist?.undo.length && !deleted.length} onClick={undo} title="Ctrl+Z">Undo</button>
                <button disabled={!hist?.redo.length} onClick={redo} title="Ctrl+Y">Redo</button>
              </div>
              <div className={base.row} style={{ alignSelf: "stretch", flexWrap: "wrap" }}>
                <button onClick={() => void pasteFromButton(false)} title="Paste clipboard image into this tile (Ctrl+V)">Paste</button>
                <button onClick={() => void pasteFromButton(true)} title="Paste clipboard image as a new tile (Shift+Ctrl+V)">Paste as new</button>
                <button onClick={() => void copyTile(selected)} title="Copy tile image to the clipboard (Ctrl+C)">Copy</button>
                <button onClick={() => duplicateTile(selected)}>Duplicate</button>
                <button onClick={() => editPixels(selected, (ctx) => flipCanvas(ctx, "h"), true)}>Flip H</button>
                <button onClick={() => editPixels(selected, (ctx) => flipCanvas(ctx, "v"), true)}>Flip V</button>
                <button onClick={() => editPixels(selected, (ctx) => quantizeToPalette(ctx, pack.palette))} title="Snap every pixel to the nearest palette colour">Snap to palette</button>
                <button onClick={() => editPixels(selected, (ctx) => ctx.clearRect(0, 0, selected.width, selected.height))}>Clear</button>
              </div>
              <div className={base.row} style={{ alignSelf: "stretch", flexWrap: "wrap" }}>
                {VIEWS.map((v) => (
                  <button key={v.id} title={v.title} className={view === v.id ? base.active : ""} onClick={() => setView(v.id)}>{v.label}</button>
                ))}
                {view === "height" && (
                  <>
                    <button onClick={() => void importHeight(selected)} title="A greyscale image becomes this tile's height (white = high)">Import height…</button>
                    <button onClick={() => clearHeight(selected)} disabled={!selected.heightMap} title="Remove the height: the tile is flat again">Clear height</button>
                  </>
                )}
              </div>
              {view === "height" && (
                <div className={base.help} style={{ alignSelf: "stretch" }}>
                  White = high, black or transparent = low. Bumps light every surface of this tile in the 3D view (Graphics: Bump amount).
                </div>
              )}
              {view === "lit" && !selected.heightMap && <div className={base.help} style={{ alignSelf: "stretch" }}>No height: flat</div>}
              <div className={styles.pixelFrame}>
                {view === "colour" && (
                  <PixelCanvas tile={selected} tool={tool} color={color} secondaryColor={secondary} onBeforeChange={pushUndo} onChange={() => touchTile(selected.id)} />
                )}
                {view === "height" && (
                  <PixelCanvas tile={selected} target={selected.heightMap ?? blankFor(selected)} tool={tool} color={heightColor} secondaryColor={heightSecondary}
                    onBeforeChange={beforeHeightChange} onChange={() => touchTile(selected.id)} />
                )}
                {view === "lit" && (
                  <PixelCanvas tile={selected} target={lit ?? selected.canvas} readOnly tool={tool} color={color} secondaryColor={secondary} onChange={() => {}} />
                )}
              </div>
            </>
          ) : (
            <span className={base.muted}>Select or create a tile to start painting.</span>
          )}
        </div>

        {/* Right: palette + attributes */}
        <div className={styles.modalCol}>
          <div className={base.row}>
            <span className={`${base.grow} ${base.palGroup}`}>Palette ({pack.palette.length})</span>
            <button onClick={() => update({ ...pack, palette: [...palette] })} title="Reset the swatches to the active level's colour palette">Level palette</button>
          </div>
          {view === "height" ? (
            <div className={base.paletteGrid}>
              {HEIGHT_SWATCHES.map((hex) => (
                <div key={hex} title={`${hex} — left: primary, right: secondary (white = high)`}
                  className={`${base.paletteSwatch} ${hex === heightColor ? base.swatchPrimary : hex === heightSecondary ? styles.swatchSecondary : ""}`}
                  style={{ background: hex }}
                  onClick={() => setHeightColor(hex)}
                  onContextMenu={(e) => { e.preventDefault(); setHeightSecondary(hex); }} />
              ))}
            </div>
          ) : (
            <div className={base.paletteGrid}>
              {pack.palette.map((hex) => (
                <div key={hex} title={`${hex} — left: primary, right: secondary`}
                  className={`${base.paletteSwatch} ${hex === color ? base.swatchPrimary : hex === secondary ? styles.swatchSecondary : ""}`}
                  style={{ background: hex }}
                  onClick={() => setColor(hex)}
                  onContextMenu={(e) => { e.preventDefault(); setSecondary(hex); }} />
              ))}
            </div>
          )}

          {selected && (
            <div className={base.row}>
              <label className={base.label} htmlFor="tile-bump">Bump</label>
              <input id="tile-bump" type="number" style={{ width: 64 }} min={TILE_BUMP_MIN} max={TILE_BUMP_MAX} step={TILE_BUMP_STEP}
                value={selected.bump ?? 1} disabled={!selected.heightMap}
                title={selected.heightMap ? "How strongly this tile's height bumps (0–4; 1 = as painted)" : "Paint or import a height first"}
                onChange={(e) => touchTile(selected.id, { bump: clampTileBump(e.target.value === "" ? undefined : Number(e.target.value)) })} />
            </div>
          )}

          <div className={base.palGroup}>Attributes</div>
          {selected ? (
            <div className={base.list}>
              {selected.attributes.map((a, i) => (
                <div key={i} className={base.row}>
                  <input className={base.grow} placeholder="key" value={a.key} onChange={(e) => setAttrs(selected, selected.attributes.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
                  <select value={a.type} onChange={(e) => {
                    const type = e.target.value as AttributeType;
                    setAttrs(selected, selected.attributes.map((x, j) => (j === i ? { ...x, type, value: type === "boolean" ? false : type === "number" ? 0 : "" } : x)));
                  }}>
                    {ATTRIBUTE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  {a.type === "boolean" ? (
                    <Checkbox checked={Boolean(a.value)} onChange={(on) => setAttrs(selected, selected.attributes.map((x, j) => (j === i ? { ...x, value: on } : x)))} />
                  ) : (
                    <input style={{ width: 64 }} type={a.type === "number" ? "number" : "text"} value={String(a.value)}
                      onChange={(e) => setAttrs(selected, selected.attributes.map((x, j) => (j === i ? { ...x, value: a.type === "number" ? Number(e.target.value) : e.target.value } : x)))} />
                  )}
                  <button onClick={() => setAttrs(selected, selected.attributes.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
              <button style={{ alignSelf: "flex-start" }} onClick={() => setAttrs(selected, [...selected.attributes, { key: "", type: "string", value: "" }])}>+ Attribute</button>
              <div className={base.help}>Attributes are exported on each frame of the atlas JSON.</div>
            </div>
          ) : (
            <span className={base.muted}>Select a tile to edit its attributes.</span>
          )}
        </div>
      </div>
    </Modal>
  );
}
