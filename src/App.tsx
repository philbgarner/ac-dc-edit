import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EditorStore, useEditor } from "./model/store";
import { loadAutosave, saveAutosave, downloadBlob, pickFiles, safeFilename } from "./model/persistence";
import { deserializeProject, projectFromJson, serializeProject } from "./model/serialize";
import { rotatedNamesNeeded, type AtlasBundle, type RotationNeed } from "./engine/placeholderAtlas";
import {
  addTileCopies, bundleForPack, copyPack, deletePack, emptyPack, exportPacks, isSamePack, listPacks, loadActivePack, loadPack, newId, packFiles, readPackFiles, savePack, setActivePack,
} from "./pixelEditor/texturePack";
import { findProjectPack, packAfterDelete, packInfo, packsLike, uniquePackName, withOpenPack, type PackInfo } from "./pixelEditor/packLibrary";
import type { AtlasDraft, TileDraft } from "./pixelEditor/types";
import type { TexturePackRef } from "./model/types";
import { exportGame, skyFilesFor, soundFilesFor } from "./export/exportGame";
import { buildGameZip, isZip, ZIP_PACK_NAME } from "./export/gameZip";
import type { NamedPack } from "./export/packZip";
import { buildProjectZip, PROJECT_ZIP_EXT, readProjectZip } from "./export/projectZip";
import EditorViewport from "./components/viewport/EditorViewport";
import TopBar from "./components/shell/TopBar";
import Workspaces from "./components/shell/Workspaces";
import ViewStrip from "./components/viewport/ViewStrip";
import ToolBar, { TOOLS } from "./components/shell/ToolBar";
import Inspector from "./components/objects/Inspector";
import LevelTabs from "./components/level/LevelTabs";
import PreviewMode from "./components/preview/PreviewMode";
import TexturePackModal from "./components/textures/TexturePackModal";
import DungeonModal from "./components/project/DungeonModal";
import NewGameModal from "./components/project/NewGameModal";
import { isTyping } from "./runtime/isTyping";
import base from "./styles/base.module.css";
import styles from "./styles/shell.module.css";
import { rotationStatus } from "./model/cellRotation";
import { topStatus } from "./model/cellTops";
import { SKY_CEIL } from "./model/sky";
import { useSkyImages } from "./components/preview/useSkyImages";
import { readUiFont, uiFontAttribute, writeUiFont, type UiFont } from "./ui/uiFontPreference";

const AUTOSAVE_MS = 800;
/** How long object edits settle before the atlas is rebuilt for newly rotated sprites. */
const ROTATION_BAKE_MS = 400;

const needKey = (n: RotationNeed) => `${n.name}\0${n.deg}`;
const projectNeeds = (store: EditorStore) => rotatedNamesNeeded(store.project.levels.flatMap((l) => l.objects));
/** Every rotated sprite the project needs plus those already baked; remembered as baked. */
function wantedNeeds(store: EditorStore, baked: Map<string, RotationNeed>): RotationNeed[] {
  for (const n of projectNeeds(store)) baked.set(needKey(n), n);
  return [...baked.values()];
}

export default function App() {
  // useState, not useMemo: Fast Refresh discards memoized values on hot reload,
  // which would leave long-lived effects (e.g. the viewport overlay) on a stale store.
  const [store] = useState(() => new EditorStore());
  useEditor(store);
  const [uiFont, setUiFont] = useState<UiFont>(() => readUiFont());
  // Layout effect so the first paint already has the right font.
  useLayoutEffect(() => { document.documentElement.dataset.uiFont = uiFontAttribute(uiFont); }, [uiFont]);
  const changeUiFont = useCallback((v: UiFont) => { writeUiFont(v); setUiFont(v); }, []);
  const [atlas, setAtlas] = useState<AtlasBundle | null>(null);
  const [loaded, setLoaded] = useState(false);
  const skyImages = useSkyImages(store.project.skies);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pack, setPack] = useState<AtlasDraft | null>(null);
  /** The open pack, for handlers made in an earlier render (Ctrl+S). */
  const packRef = useRef(pack);
  packRef.current = pack;
  const [savedPacks, setSavedPacks] = useState<PackInfo[]>([]);
  const [showTextures, setShowTextures] = useState(false);
  const [showNewGame, setShowNewGame] = useState(false);
  const [showDungeon, setShowDungeon] = useState(false);
  const packSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The pack as last edited, until it is saved. */
  const unsavedPack = useRef<AtlasDraft | null>(null);
  /** The newest pack save. Each waits for the one before, so an older one can't land last. */
  const packSave = useRef<Promise<void>>(Promise.resolve());
  // Rotated billboard copies the current atlas has (grows as objects get a Rotate; see rotatedNamesNeeded).
  const bakedNeeds = useRef(new Map<string, RotationNeed>());
  const bakeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const buildGen = useRef(0);

  /**
   * Build the atlas for a pack plus every rotated copy wanted. Only the newest build is applied (an
   * older one finishing late would bring back a previous pack), and a failed build forgets the needs
   * it added, so the next edit retries them.
   */
  const buildAtlas = useCallback(async (p: AtlasDraft | null) => {
    const gen = ++buildGen.current;
    const before = new Map(bakedNeeds.current);
    try {
      const bundle = await bundleForPack(p, wantedNeeds(store, bakedNeeds.current));
      if (gen === buildGen.current) setAtlas(bundle);
    } catch (e) {
      bakedNeeds.current = before;
      throw e;
    }
  }, [store]);

  // Autosave restore, then the project's texture pack → atlas.
  useEffect(() => {
    const restorePack = async () => {
      const ref = store.project.texturePack;
      const own = ref && findProjectPack(await listPacks(), ref);
      const p = own ? await loadPack(own.id, store.activePalette).catch(() => null) : null;
      if (!p) return loadActivePack(store.activePalette);
      await setActivePack(p.id);
      return p;
    };
    loadAutosave()
      .then((p) => {
        if (p) {
          store.replaceProject(p);
          store.setStatus("Restored autosave");
        }
      })
      .catch((e) => {
        console.warn("Autosave restore failed:", e);
        store.setStatus("Couldn't restore autosave — starting fresh");
      })
      .finally(() => setLoaded(true))
      .then(restorePack)
      .catch((e) => {
        console.warn("Texture pack restore failed:", e);
        return null;
      })
      .then(async (p) => {
        setPack(p ?? emptyPack(store.activePalette));
        await buildAtlas(p);
      });
  }, [store, buildAtlas]);

  // Debounced autosave on any change (after the initial restore, so we never clobber it).
  useEffect(() => {
    if (!loaded) return;
    return store.subscribe(() => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveAutosave(store.project).catch((e) => console.warn("Autosave failed:", e));
      }, AUTOSAVE_MS);
    });
  }, [loaded, store]);

  // On-demand rotated sprite copies: when an edit makes an object draw a sprite at a new Rotate,
  // rebuild the atlas (debounced) with the copy baked. Until it lands the sprite shows unrotated.
  useEffect(() => {
    if (!loaded || !atlas || !pack) return;
    const check = () => {
      const fresh = projectNeeds(store).some((n) => !bakedNeeds.current.has(needKey(n)));
      if (!fresh) return;
      buildAtlas(pack).catch((e) => console.warn("Atlas rebuild failed:", e));
    };
    check();
    const unsub = store.subscribe(() => {
      if (bakeTimer.current) clearTimeout(bakeTimer.current);
      bakeTimer.current = setTimeout(check, ROTATION_BAKE_MS);
    });
    return () => { unsub(); if (bakeTimer.current) clearTimeout(bakeTimer.current); };
  }, [loaded, atlas, pack, store, buildAtlas]);

  // Global shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (store.preview || store.modalOpen || isTyping(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod) {
        switch (e.code) {
          case "KeyZ": e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); return;
          case "KeyY": e.preventDefault(); store.redo(); return;
          case "KeyC": e.preventDefault(); store.copy(); return;
          case "KeyX": e.preventDefault(); store.cut(); return;
          case "KeyV": e.preventDefault(); store.startPaste(); return;
          case "KeyS": e.preventDefault(); void saveFile(); return;
          case "KeyA": e.preventDefault(); selectAll(); return;
        }
        return;
      }
      if (e.code === "Escape") {
        if (store.pickTarget) store.cancelPick();
        else if (store.pasting) { store.pasting = false; store.changed(); }
        else if (store.selection.length) store.setSelection([]);
        else store.selectObject(null);
        return;
      }
      if (e.code === "Delete" || e.code === "Backspace") {
        e.preventDefault();
        if (store.selection.length) store.deleteSelection();
        else if (store.selectedObjectIds.length) store.deleteObjects(store.selectedObjectIds);
        return;
      }
      if (e.code === "KeyP") { store.startPreview(e.shiftKey && store.hover ? store.hover : undefined); return; }
      if (e.code === "KeyT") { store.tilt = !store.tilt; store.changed(); return; }
      if (e.code === "KeyU") { store.showTops = !store.showTops; store.changed(); return; }
      if (e.code === "KeyG") { store.showRooms = !store.showRooms; store.changed(); return; }
      if (e.code === "KeyN") { store.showTargets = !store.showTargets; store.changed(); return; }
      if (e.code === "BracketLeft") { store.updateBrush({ size: Math.max(1, store.brush.size - 1) }); return; }
      if (e.code === "BracketRight") { store.updateBrush({ size: Math.min(9, store.brush.size + 1) }); return; }
      if (e.code === "Digit1") { store.updateBrush({ mode: "dig" }); return; }
      if (e.code === "Digit2") { store.updateBrush({ mode: "wall" }); return; }
      if (e.code === "Digit3") { store.updateBrush({ mode: "floor" }); return; }
      if (e.code === "KeyR" && e.shiftKey && store.selectedObjectIds.length) { store.rotateObjects(store.selectedObjectIds); return; }
      const tool = TOOLS.find((t) => t.key === e.code);
      if (tool) store.setTool(tool.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  /**
   * Note in the project that it is made with pack `p`. After a wait, pass the project it was for: another
   * one may have been opened meanwhile, and keeps its own pack.
   */
  function setProjectPack(p: AtlasDraft, project = store.project) {
    if (project !== store.project) return;
    const ref = store.project.texturePack;
    if (ref?.id === p.id && ref.name === p.name) return;
    store.project.texturePack = { id: p.id, name: p.name };
    store.changed();
  }

  /** A project that names no pack is made with the open one, once that has tiles. */
  function setUnknownProjectPack() {
    const p = packRef.current;
    if (p?.tiles.length && !store.project.texturePack) setProjectPack(p);
  }

  function changePack(p: AtlasDraft) {
    setPack(p);
    // Keeps the name up to date. A project made with another pack (one that isn't saved here) keeps that.
    if (!store.project.texturePack || store.project.texturePack.id === p.id) setProjectPack(p);
    unsavedPack.current = p;
    if (packSaveTimer.current) clearTimeout(packSaveTimer.current);
    packSaveTimer.current = setTimeout(() => {
      flushPack().catch((e) => console.warn("Texture pack save failed:", e));
    }, 400);
  }

  /** Save any unsaved pack edits now. After a failure they are still unsaved, so the next call retries. */
  function flushPack(): Promise<void> {
    if (packSaveTimer.current) clearTimeout(packSaveTimer.current);
    const p = unsavedPack.current;
    if (!p) return packSave.current;
    unsavedPack.current = null;
    packSave.current = packSave.current.catch(() => {}).then(() => savePack(p)).catch((e: unknown) => {
      unsavedPack.current ??= p;
      throw e;
    });
    return packSave.current;
  }

  async function applyPack(p: AtlasDraft) {
    unsavedPack.current = p;
    await flushPack();
    await buildAtlas(p);
  }

  // ── The texture pack list. The dialog takes no input while one of these runs. ──

  const allPacks = pack ? withOpenPack(savedPacks, packInfo(pack)) : savedPacks;

  /** Save the open pack, then use `next` in its place; `isNew` = it isn't saved yet. */
  async function showPack(next: AtlasDraft, isNew: boolean) {
    await flushPack();
    await buildAtlas(next);
    await (isNew ? savePack(next) : setActivePack(next.id));
    setSavedPacks(await listPacks());
    setPack(next);
  }

  async function openPack(id: string) {
    const project = store.project;
    const next = await loadPack(id, store.activePalette);
    if (!next) {
      setSavedPacks(await listPacks());
      throw new Error("that pack is no longer saved (deleted in another tab?)");
    }
    await showPack(next, false);
    setProjectPack(next, project);
  }

  async function addPack(p: AtlasDraft) {
    const project = store.project;
    const next = { ...p, name: uniquePackName(allPacks, p.name) };
    await showPack(next, true);
    setProjectPack(next, project);
  }

  /**
   * Add several packs (a backup). The open pack stays open, unless it is empty or the project's own pack was
   * missing and is one of these.
   */
  async function addPacks(added: AtlasDraft[]) {
    const project = store.project;
    const ref = project.texturePack;
    const missing = ref && !findProjectPack(allPacks, ref) ? findProjectPack(added.map(packInfo), ref) : null;
    let infos = allPacks;
    const named = added.map((p) => {
      const next = { ...p, name: uniquePackName(infos, p.name) };
      infos = [...infos, packInfo(next)];
      return next;
    });
    for (const p of named) await savePack(p, false);
    const own = missing && named.find((p) => p.id === missing.id);
    const show = own ?? (pack?.tiles.length ? null : named[0]);
    if (show) await showPack(show, false);
    else setSavedPacks(await listPacks());
    if (own) setProjectPack(own, project);
  }

  /** Copy tiles of the open pack, which stays open, into another (null = a new one). Returns what to tell the user. */
  async function copyTilesToPack(tiles: readonly TileDraft[], id: string | null): Promise<string> {
    const target = id === null
      ? { ...emptyPack(store.activePalette), name: uniquePackName(allPacks, "new-pack") }
      : await loadPack(id, store.activePalette);
    if (!target) {
      setSavedPacks(await listPacks());
      throw new Error("that pack is no longer saved (deleted in another tab?)");
    }
    const { pack: next, renamed } = addTileCopies(target, tiles);
    await savePack(next, false);
    setSavedPacks(await listPacks());
    return `Copied ${tiles.length} tile(s) to "${next.name}"${renamed ? `; ${renamed} got a number, as the name was taken` : ""}`;
  }

  /** Download every pack in one zip. Returns what to tell the user; throws when no pack could be exported. */
  async function exportAllPacks(): Promise<string> {
    await flushPack();
    const drafts: AtlasDraft[] = [];
    const unread: string[] = [];
    for (const { id, name } of withOpenPack(await listPacks(), packInfo(pack!))) {
      const p = id === pack!.id ? pack : await loadPack(id, store.activePalette).catch(() => null);
      if (p) drafts.push(p);
      else unread.push(`"${name}"`);
    }
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    const n = await exportPacks(drafts, `texture-packs-${day}.zip`);
    if (unread.length) throw new Error(`${unread.join(", ")} can't be read and ${unread.length === 1 ? "isn't" : "aren't"} in the zip (${n} other pack(s) are)`);
    const empty = drafts.length - n;
    return `Exported ${n} pack(s)${empty ? `; left out ${empty} without tiles` : ""}`;
  }

  /** After a project is opened: offer its texture pack when another is open. Returns a note for the status line. */
  async function offerProjectPack(): Promise<string> {
    const project = store.project;
    const ref = project.texturePack;
    const open = packRef.current;
    if (!ref || !open) return "";
    const own = findProjectPack(withOpenPack(await listPacks(), packInfo(open)), ref);
    if (!own) return ` — its texture pack "${ref.name}" isn't saved in this browser`;
    if (own.id !== open.id && window.confirm(
      `This project was made with the texture pack "${own.name}", but "${open.name}" is open.\n\nOK: open "${own.name}".\nCancel: use "${open.name}" for this project from now on.`,
    )) {
      await openPack(own.id);
      return ` with texture pack "${own.name}"`;
    }
    setProjectPack(open, project);
    return "";
  }

  /**
   * After a project is opened with a pack in its zip: use the saved pack that is the same, else add this one. A saved
   * pack that was changed since stays as it is, and this one gets a number. Returns a note for the status line.
   */
  async function openZipPack({ name, files }: NamedPack): Promise<string> {
    const project = store.project;
    const ref = project.texturePack ?? { id: newId(), name };
    const { tiles, roles } = await readPackFiles(files);
    const open = packRef.current;
    const saved = await listPacks();
    const packs = open ? withOpenPack(saved, packInfo(open)) : saved;
    for (const { id } of packsLike(packs, ref)) {
      const p = id === open?.id ? open : await loadPack(id, store.activePalette).catch(() => null);
      if (!p || !(await isSamePack(p, files))) continue;
      if (project !== store.project) return "";
      if (id !== open?.id) await showPack(p, false);
      setProjectPack(p, project);
      return ` with texture pack "${p.name}"`;
    }
    if (project !== store.project) return "";
    const fresh = emptyPack(store.activePalette);
    const next: AtlasDraft = {
      ...fresh, tiles, roles: { ...fresh.roles, ...roles },
      id: packs.some((p) => p.id === ref.id) ? fresh.id : ref.id, name: uniquePackName(packs, ref.name),
    };
    await showPack(next, true);
    setProjectPack(next, project);
    return ` and added its texture pack "${next.name}"`;
  }

  async function deleteOpenPack() {
    if (!pack) return;
    const nextId = packAfterDelete(allPacks, pack.id);
    // A pack that can't be read mustn't block the delete.
    const saved = nextId === null ? null : await loadPack(nextId, store.activePalette).catch(() => null);
    const next = saved ?? emptyPack(store.activePalette);
    // Drop its unsaved edits, and let a running save finish, or it would bring the pack back.
    if (packSaveTimer.current) clearTimeout(packSaveTimer.current);
    unsavedPack.current = null;
    await packSave.current.catch(() => {});
    unsavedPack.current = null;
    await deletePack(pack.id);
    // The project still names the deleted pack, so Export for game asks before it uses this one.
    await showPack(next, !saved);
  }

  function openTextures() {
    store.modalOpen = true;
    // The swatches are the active level's palette (the pack's stored palette isn't used).
    setPack((p) => (p ? { ...p, palette: [...store.activePalette] } : p));
    setShowTextures(true);
    listPacks().then(setSavedPacks).catch((e) => console.warn("Couldn't list the texture packs:", e));
  }

  function closeTextures() {
    store.modalOpen = false;
    setShowTextures(false);
  }

  function openNewGame() {
    store.modalOpen = true;
    setShowNewGame(true);
  }

  function closeNewGame() {
    store.modalOpen = false;
    setShowNewGame(false);
  }

  function openDungeon() {
    store.modalOpen = true;
    setShowDungeon(true);
  }

  function closeDungeon() {
    store.modalOpen = false;
    setShowDungeon(false);
  }

  function selectAll() {
    const l = store.level;
    const cells = [];
    for (let z = 0; z < l.height; z++) for (let x = 0; x < l.width; x++) cells.push({ x, z });
    store.setSelection(cells);
  }

  /** The project's texture pack for its file, and what to say when it can't go along. */
  async function packToSave(ref: TexturePackRef | undefined): Promise<{ pack: NamedPack | null; note: string }> {
    const open = packRef.current; // null while the packs are still loading
    if (!ref) return { pack: null, note: "" };
    const without = (why: string) => ({ pack: null, note: `, without its texture pack "${ref.name}", which ${why}` });
    try {
      const saved = await listPacks();
      const own = findProjectPack(open ? withOpenPack(saved, packInfo(open)) : saved, ref);
      const p = !own ? null : own.id === open?.id ? open : await loadPack(own.id, store.activePalette);
      if (!p) return without("isn't saved in this browser");
      const name = uniquePackName([], p.name);
      const files = await packFiles(p, name);
      return { pack: files && { name, files }, note: "" };
    } catch (e) {
      console.warn("Couldn't read the project's texture pack:", e);
      return without("can't be read");
    }
  }

  async function saveFile() {
    setUnknownProjectPack();
    // Now, before any wait: this is the project that was asked for.
    const name = safeFilename(store.project.meta.title);
    const data = serializeProject(store.project);
    try {
      store.setStatus("Saving…");
      const { pack, note } = await packToSave(data.texturePack);
      const zip = buildProjectZip(name, data, pack) as Uint8Array<ArrayBuffer>;
      downloadBlob(name + PROJECT_ZIP_EXT, new Blob([zip], { type: "application/zip" }));
      store.setStatus(`Project saved${note}`);
    } catch (e) {
      console.error(e);
      alert(`Couldn't save the project: ${(e as Error).message}`);
      store.setStatus("The project was NOT saved");
    }
  }

  async function openFile() {
    const [file] = await pickFiles(".zip,.json,application/zip,application/json", false);
    if (!file) return;
    let zipPack: NamedPack | null = null;
    let missing = "";
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isZip(bytes)) {
        const zip = readProjectZip(bytes);
        store.replaceProject(deserializeProject(zip.data));
        zipPack = zip.pack;
        if (zip.missing.length) missing = ` — warning: missing from the zip: ${zip.missing.join(", ")}`;
      } else store.replaceProject(projectFromJson(new TextDecoder().decode(bytes)));
      store.setStatus(`Project opened${missing}`);
    } catch (e) {
      alert(`Couldn't open project: ${(e as Error).message}`);
      return;
    }
    try {
      store.setStatus(`Project opened${zipPack ? await openZipPack(zipPack) : await offerProjectPack()}${missing}`);
    } catch (e) {
      store.setStatus(`Project opened, but not its texture pack: ${(e as Error).message}`);
    }
  }

  async function exportForGame() {
    const ref = store.project.texturePack;
    if (pack && ref && ref.id !== pack.id) {
      const using = pack.tiles.length ? `with "${pack.name}"` : "without textures";
      if (!window.confirm(`This project was made with the texture pack "${ref.name}", which isn't open. Export ${using} instead?`)) return;
    }
    setUnknownProjectPack();
    try {
      store.setStatus("Exporting…");
      const bundle = await exportGame(store.project, atlas ?? undefined);
      const textures = pack ? await packFiles(pack, ZIP_PACK_NAME) : null;
      const name = safeFilename(store.project.meta.title);
      const sounds = soundFilesFor(store.project);
      const zip = buildGameZip(name, bundle, textures, skyFilesFor(store.project, bundle), sounds) as Uint8Array<ArrayBuffer>;
      downloadBlob(`${name}.game.zip`, new Blob([zip], { type: "application/zip" }));
      store.setStatus(`Exported ${bundle.levels.length} level(s) ${textures ? `and ${pack!.tiles.length} texture(s)` : "(no texture pack)"}${sounds.size ? ` and ${sounds.size} sound(s)` : ""}${bundle.playerStart ? "" : " — warning: no player start"}`);
    } catch (e) {
      console.error(e);
      store.setStatus(`Export failed: ${(e as Error).message}`);
    }
  }

  const h = store.hover;
  const lv = store.level;
  const hoverText = (() => {
    if (!h || h.x < 0 || h.z < 0 || h.x >= lv.width || h.z >= lv.height) return "";
    const i = h.z * lv.width + h.x;
    const solid = lv.cells.solid[i];
    const room = lv.cells.roomId[i];
    return `(${h.x}, ${h.z}) ${solid ? "rock" : "floor"}${room ? ` · room ${room} ${lv.rooms[room]?.name ?? ""}` : ""}${solid ? "" : ` · floor ${lv.cells.floorH[i]} ceil ${lv.cells.ceilH[i] === SKY_CEIL ? "sky" : lv.cells.ceilH[i]}${lv.cells.water[i] ? ` · water ${lv.cells.water[i]}` : ""}`}${topStatus(lv, store.project.tiles, i)}${rotationStatus(lv, i)}`;
  })();

  return (
    <div className={base.app} data-ui="editor">
      <TopBar
        store={store} uiFont={uiFont} onUiFont={changeUiFont} canOpenTextures={!!pack}
        onNew={openNewGame} onOpen={() => void openFile()} onSave={() => void saveFile()} onExport={() => void exportForGame()} onTextures={openTextures}
      />

      <ToolBar store={store} />

      <Workspaces store={store} atlas={atlas} />

      <div className={styles.view}>
        <ViewStrip store={store} />
        <div className={styles.viewMain}>{atlas && loaded && <EditorViewport store={store} atlas={atlas} uiFont={uiFont} />}</div>
      </div>

      <div className={styles.right}>
        <Inspector store={store} atlas={atlas} />
      </div>

      <div className={styles.bottom}>
        <LevelTabs store={store} atlas={atlas} onDungeon={openDungeon} />
        <span className={styles.status}>
          {hoverText}
          {hoverText && store.status ? " · " : ""}
          {store.status}
        </span>
      </div>

      {store.preview && atlas && <PreviewMode store={store} atlas={atlas} skies={skyImages} />}
      {showTextures && pack && (
        // Keyed by pack: the selected tile, undo steps and unapplied mark belong to one pack.
        <TexturePackModal
          key={pack.id} pack={pack} packs={allPacks} palette={store.activePalette} onChange={changePack} onApply={applyPack} onClose={closeTextures}
          onOpenPack={openPack} onAddPack={addPack} onAddPacks={addPacks} onExportAll={exportAllPacks} onCopyTiles={copyTilesToPack} onCopyPack={() => addPack(copyPack(pack, `${pack.name}-copy`))} onDeletePack={deleteOpenPack}
        />
      )}
      {showDungeon && <DungeonModal store={store} onClose={closeDungeon} />}
      {showNewGame && <NewGameModal store={store} atlas={atlas} onSave={() => void saveFile()} onClose={closeNewGame} />}
    </div>
  );
}
