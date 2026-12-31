/**
 * Editor state container. The project is mutated in place (typed arrays make
 * immutable updates wasteful); every change bumps `version` so React re-renders
 * through useSyncExternalStore, and per-level revision counters tell the
 * atomic-core view exactly what needs re-syncing.
 */
import { applyLevelImport, importStatusText, type LevelFile, type LevelImportPlan, type PlayerStartChoice } from "./levelFile";
import { useSyncExternalStore } from "react";
import type { Project as MusicFile } from "undersong";
import type { Brush, CellRef, Facing, ItemDef, Level, LevelDefaultTextures, Link, LinkAction, LinkEvent, PlacedObject, Project, Room } from "./types";
import {
  addRoom, applyBrush, ensureRoomId, cellIndex, createProject, defaultBrush, extractRegion, fillSolid, tileLayers, applySpan,
  inBounds, roomCells, writeCells, DEFAULT_BACKGROUND, isLevelDepth, MAX_TEXTURE_NAME, normaliseBackground, mergeCellPatches, newId, objectsMatching, objectsOutside, spriteTypeOf, pasteRegion, type CellPatch, type Clipboard, type SpriteMatch,
} from "./ops";
import { normaliseDialogue } from "./dialogue";
import { updateLine } from "./dialogueEdit";
import { mergeItems, normaliseItem, itemIdsOf } from "./items";
import { hasScale, scaleOf } from "../engine/liveLevel";
import { BUILTIN_FLUIDS, customFluidDefaults, effectiveFluids, isDefaultFluids, MAX_FLUID_TYPES, newCustomFluidId, normaliseFluidLook, normaliseFluidLooks, normaliseFluids, type FluidLook, type FluidTypeDef } from "./fluids";
import { atlasCatalogue, ITEM_FRAME_NAMES } from "./quality";
import { type LevelSkySettings, applyPatch, History, type Patch } from "./history";
import { levelPalette, MAX_PALETTE_COLORS, normaliseHex, normalisePalette, PALETTE } from "../palette";
import { recolourLevel } from "./paletteRemap";
import type { NewLevelSettings } from "./levelSettings";
import { appendLevel } from "./levelBuild";
import { defaultProps, dormantOf, getTrapType, isCheckpoint, isRestPoint, paramsFor, type TrapTypeDef } from "../traps/registry";
import { listCheckpoints, type CheckpointRow } from "./checkpointList";
import { readLayout, withRecent, workspaceForTool, writeLayout, type LayoutPrefs, type SectionId, type Workspace } from "./layoutPrefs";
import { chipOf, isShown, readHiddenChips, writeHiddenChips, CHIPS, type ChipId } from "./objectFilter";
import { sendToTopOrder, stackAt } from "./stack";
import { copyObjects, groupDelta, stampObjects, typeLabel, type ObjectClip } from "./multiSelect";
import { nextUnusedEvent, objectEvents, oppositeAction } from "../traps/linkEvents";
import { isGate } from "../traps/gates";
import type { QuarterTurns } from "./cellRotation";
import { TOP_NONE, topHeightAt } from "./cellTops";
import { isDefaultCoinLook, normaliseCoinLook, type CoinLook } from "./coins";
import { normaliseMaxStep } from "./maxStep";
import { levelPiece, MAX_CUES, normaliseConditions, normaliseLevelMusic, normaliseMusicPick, stemSounds, type MusicCondition, type MusicCue, type ProjectMusic } from "./music";
import { planMusicImport } from "./musicImport";
import { normaliseRain, type RainSettings } from "./rain";
import { normaliseObjectSounds, normaliseProjectSfx, type ObjectSounds, type SfxDef, type SfxEventId } from "./sfx";
import { isSoundFileName, MAX_SOUND_BYTES, MAX_SOUNDS, soundBytes, soundUses, withSound, type SoundDef } from "./sound";
import { MAX_SKIES, normaliseSkyWalls, SKY_CEIL, type SkyDef } from "./sky";
import { clampAmbient, isPlacedLight } from "./lights";
import { pruneRoomGraph, type GeneratedLevel } from "./roomGraph";
import { applyProposalToLevel, checkRows, type ApplyResult, type Proposal } from "../llm/proposal";
import type { VoiceSession } from "../llm/voiceSession";
import { keepPlaces, markApplied, newSession, sessionProposal, syncRooms, type FurnishSession } from "../llm/furnishSession";

export type Tool =
  | "paint" | "rectFill" | "flood" | "eyedropper"
  | "marquee" | "lasso"
  | "select" | "place" | "link";

export interface PlaceSpec {
  kind: PlacedObject["kind"];
  trapType?: string;
}

export interface PreviewRequest {
  levelId: string;
  x: number;
  z: number;
  facing: Facing;
}

export interface Revs {
  cells: number;
  objects: number;
}

export interface PendingFurnish { levelId: string; theme: string; avoid: string[]; density: FurnishSession["density"]; spriteNames: readonly string[] }

/** A random 32-bit seed for a brush stroke's "random" rotations (kept here so the ops stay deterministic). */
const randomSeed = (): number => (Math.random() * 0x100000000) >>> 0;

/** Set `props.sounds` of these objects; none takes it away. */
function giveSounds(level: Level, ids: ReadonlySet<string>, sounds: ObjectSounds | undefined): void {
  for (const o of level.objects) {
    if (!ids.has(o.id)) continue;
    const { sounds: _old, ...rest } = o.props;
    o.props = sounds ? { ...rest, sounds: structuredClone(sounds) } : rest;
  }
}

/** A level's sky settings as an undo step holds them: only the ones that are set. */
const skySettings = ({ skyId, skyWalls, hideOuterWalls, rain }: LevelSkySettings): LevelSkySettings =>
  ({ ...(skyId ? { skyId } : {}), ...(skyWalls ? { skyWalls } : {}), ...(hideOuterWalls ? { hideOuterWalls } : {}), ...(rain ? { rain: { ...rain } } : {}) });

export class EditorStore {
  project: Project;
  activeLevelId: string;
  tool: Tool = "paint";
  brush: Brush = defaultBrush();
  place: PlaceSpec = { kind: "decoration" };
  linkAction: LinkAction = "activate";
  /** The Link tool's event for new links (falls back to "any" on a source that doesn't offer it). */
  linkEvent: LinkEvent = "any";
  selection: CellRef[] = [];
  /** Bumped whenever `selection` is replaced. */
  selectionRev = 0;
  clipboard: Clipboard | null = null;
  /** Object-only clipboard (Ctrl+C with objects selected and no cell selection). */
  objectClipboard: ObjectClip | null = null;
  /** Which clipboard Ctrl+V pastes: whichever was filled last. */
  pasteKind: "cells" | "objects" = "cells";
  pasting = false;
  /** Selected objects on the active level, in selection order; the last is the primary one. */
  selectedObjectIds: string[] = [];
  /** Filter chips switched off: those kinds aren't drawn and can't be clicked, selected, linked or picked. Editor-only (localStorage). */
  hiddenChips: Set<ChipId> = readHiddenChips();
  /** Bumped whenever hiddenChips changes (the 3D view re-syncs its objects). */
  chipRev = 0;
  /** The left column's tab, open sections and Recent list. Editor-only (localStorage), kept when another project opens. */
  layout: LayoutPrefs = readLayout();
  /** Palette check in the edit view (off-palette pixels turn magenta). Never saved. */
  paletteCheck: { on: boolean; tolerance: number } = { on: false, tolerance: 0 };
  hover: CellRef | null = null;
  showRooms = true;
  /** Draw every trap's target area (N), not just the selected trap's. */
  showTargets = false;
  tilt = false;
  /** Draw the open cells' top caps in the edit view (U). Editor-only, kept across level switches, never saved. */
  showTops = false;
  preview: PreviewRequest | null = null;
  /** True while a modal (e.g. the texture pack editor) owns the keyboard. */
  modalOpen = false;
  /** Set while the user is choosing a level+cell on the map for a "levelCell" param. */
  pickTarget: { objectId: string; levelId: string; key: string; returnTool: Tool } | null = null;
  /** Editor-only (never saved): the LLM proposal shown in the Proposal panel and as ghosts. */
  llmProposal: Proposal | null = null;
  /** Editor-only (never saved): the open Furnish session; `llmProposal` is then built from it (setFurnish). */
  furnish: FurnishSession | null = null;
  /** Editor-only: the lines barrow is recording, or the outcome of the last time (src/llm/voiceSession.ts). A new object at each step. */
  voices: VoiceSession | null = null;
  /** Editor-only: a level made From prompt… whose Furnish session opens once its proposal is applied or discarded. */
  pendingFurnish: PendingFurnish | null = null;
  status = "";
  /** The cell the map view centres on next (showObject). A new object each time. */
  focus: { levelId: string; x: number; z: number } | null = null;
  readonly history = new History();

  private version = 0;
  private listeners = new Set<() => void>();
  private revs = new Map<string, Revs>();
  /** `seed` picks the brush's "random" rotations: one seed per stroke, so repainting a cell in the same drag keeps its turn. */
  private stroke: { levelId: string; label: string; patch: CellPatch | null; seed: number } | null = null;

  constructor(project: Project = createProject()) {
    this.project = project;
    this.activeLevelId = project.levels[0].id;
  }

  // ── Subscription ─────────────────────────────────────────────────────────────

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getVersion = () => this.version;

  changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  revsOf(levelId: string): Revs {
    let r = this.revs.get(levelId);
    if (!r) { r = { cells: 0, objects: 0 }; this.revs.set(levelId, r); }
    return r;
  }

  private bump(levelId: string, what: { cells?: boolean; objects?: boolean }) {
    const r = this.revsOf(levelId);
    if (what.cells) r.cells++;
    if (what.objects) r.objects++;
  }

  setStatus(text: string) {
    this.status = text;
    this.changed();
  }

  // ── Accessors ────────────────────────────────────────────────────────────────

  get level(): Level {
    return this.levelById(this.activeLevelId) ?? this.project.levels[0];
  }

  levelById(id: string): Level | undefined {
    return this.project.levels.find((l) => l.id === id);
  }

  /** The selected object's id when exactly one object is selected, else null. */
  get selectedObjectId(): string | null {
    return this.selectedObjectIds.length === 1 ? this.selectedObjectIds[0] : null;
  }

  /** Only for a single selection (place-copy, the Link tool, nodeAt and levelCell picking turn off for more). */
  get selectedObject(): PlacedObject | undefined {
    const id = this.selectedObjectId;
    return id ? this.level.objects.find((o) => o.id === id) : undefined;
  }

  /** Every selected object on the active level, in selection order (missing ids skipped). */
  get selectedObjects(): PlacedObject[] {
    const byId = new Map(this.level.objects.map((o) => [o.id, o]));
    return this.selectedObjectIds.map((id) => byId.get(id)).filter((o): o is PlacedObject => !!o);
  }

  /** The primary (last selected) object. */
  get primaryObject(): PlacedObject | undefined {
    const id = this.selectedObjectIds[this.selectedObjectIds.length - 1];
    return id ? this.level.objects.find((o) => o.id === id) : undefined;
  }

  isSelected(id: string): boolean {
    return this.selectedObjectIds.includes(id);
  }

  /** Whether the filter chips let this object through (drawn, clickable, selectable). */
  isObjectShown = (o: Pick<PlacedObject, "kind" | "trapType">): boolean => isShown(o, this.hiddenChips);

  /** Shown objects on a cell, bottom to top. */
  objectsAt(x: number, z: number): PlacedObject[] {
    return this.level.objects.filter((o) => o.x === x && o.z === z && this.isObjectShown(o));
  }

  /** The top shown object on a cell (the last of objectsAt). */
  objectAt(x: number, z: number): PlacedObject | undefined {
    const objs = this.objectsAt(x, z);
    return objs[objs.length - 1];
  }

  /** The stack on a cell for the picker: shown objects, top first (the reverse of objectsAt). */
  stackTopFirst(x: number, z: number): PlacedObject[] {
    return stackAt(this.level.objects, x, z, this.isObjectShown);
  }

  /** Move an object to the top of its cell's stack (the end of level.objects). One undo step; a no-op with a status message when already on top. */
  sendToTop(id: string) {
    const o = this.level.objects.find((k) => k.id === id);
    if (!o) return;
    // The game clicks against every object, so "top" ignores the filter chips here.
    const alreadyTop = stackAt(this.level.objects, o.x, o.z)[0]?.id === id;
    if (alreadyTop) {
      this.status = "Already on top of the stack";
      this.changed();
      return;
    }
    this.editObjects("send to top", (l) => {
      l.objects = sendToTopOrder(l.objects, id);
    });
  }

  // ── Generic commits ──────────────────────────────────────────────────────────

  commit(patch: Patch) {
    this.history.push(patch);
    this.bumpFor(patch);
    if (patch.group || patch.levelId === this.furnish?.levelId) this.refreshFurnish();
    this.changed();
  }

  /** Bump the revisions a patch touches (every member's level for a group). */
  private bumpFor(p: Patch) {
    if (p.group) {
      for (const m of p.group) this.bumpFor(m);
      return;
    }
    this.bump(p.levelId, {
      cells: !!p.cells || !!p.rooms || !!p.defaultTextures || !!p.background || !!p.ambientLight || !!p.maxStep || !!p.palette || !!p.sky,
      objects: !!(p.objects || p.links),
    });
  }

  /** Snapshot objects + links around a mutation so it undoes as one step. */
  editObjects(label: string, mutate: (level: Level) => void) {
    const level = this.level;
    const before = { objects: structuredClone(level.objects), links: structuredClone(level.links) };
    mutate(level);
    this.commit({
      label,
      levelId: level.id,
      objects: { before: before.objects, after: structuredClone(level.objects) },
      links: { before: before.links, after: structuredClone(level.links) },
    });
  }

  /** Change the loot of any level (the Dungeon window's tools, src/model/levelLoot.ts) as one undo step. `change` returns how many objects it changed; with none, nothing is stored. */
  editLoot(label: string, levelId: string, change: (level: Level) => number): number {
    const level = this.levelById(levelId);
    if (!level) return 0;
    const before = structuredClone(level.objects);
    const linksBefore = structuredClone(level.links);
    const n = change(level);
    if (!n) return 0;
    const links = level.links.length === linksBefore.length ? {} : { links: { before: linksBefore, after: structuredClone(level.links) } };
    const left = new Set(level.objects.map((o) => o.id));
    this.selectedObjectIds = this.selectedObjectIds.filter((id) => levelId !== this.activeLevelId || left.has(id));
    this.commit({ label, levelId, objects: { before, after: structuredClone(level.objects) }, ...links });
    return n;
  }

  editRooms(label: string, mutate: (rooms: Record<number, Room>, level: Level) => void) {
    const level = this.level;
    const before = structuredClone(level.rooms);
    mutate(level.rooms, level);
    this.commit({ label, levelId: level.id, rooms: { before, after: structuredClone(level.rooms) } });
  }

  undo() {
    const p = this.history.undo();
    if (!p) return;
    this.applyHistory(p, "undo");
  }

  redo() {
    const p = this.history.redo();
    if (!p) return;
    this.applyHistory(p, "redo");
  }

  private applyHistory(p: Patch, dir: "undo" | "redo") {
    const level = this.levelById(p.levelId) ?? (p.group ? p.group.map((m) => this.levelById(m.levelId)).find((l) => l) : undefined);
    if (!level) return;
    for (const m of p.group ?? [p]) {
      const l = this.levelById(m.levelId);
      if (l) applyPatch(l, m, dir);
    }
    this.activeLevelId = level.id;
    this.bumpFor(p);
    if (this.selectedObjectIds.length) {
      const ids = new Set(level.objects.map((o) => o.id));
      this.selectedObjectIds = this.selectedObjectIds.filter((id) => ids.has(id));
    }
    this.status = `${dir === "undo" ? "Undid" : "Redid"} ${p.label}`;
    this.refreshFurnish();
    this.changed();
  }

  // ── Layout (this browser only) ───────────────────────────────────────────────

  /** Change and remember the layout. Doesn't notify: callers do. */
  private patchLayout(patch: Partial<LayoutPrefs>): void {
    this.layout = { ...this.layout, ...patch };
    writeLayout(this.layout);
  }

  setWorkspace(w: Workspace): void {
    this.patchLayout({ workspace: w });
    this.changed();
  }

  setSectionOpen(id: SectionId, open: boolean): void {
    this.patchLayout({ sections: { ...this.layout.sections, [id]: open } });
    this.changed();
  }

  /** Put a placed type (placeKey) first in the Recent list. */
  noteRecent(key: string): void {
    this.patchLayout({ recent: withRecent(this.layout.recent, key) });
    this.changed();
  }

  setPaletteCheck(on: boolean, tolerance: number): void {
    this.paletteCheck = { on, tolerance };
    this.changed();
  }

  // ── Tools & brushes ──────────────────────────────────────────────────────────

  /** The user picks a tool: the paint tools also show the Map tab and Place the Objects tab, even when already chosen. */
  setTool(tool: Tool) {
    this.tool = tool;
    this.pasting = false;
    const tab = workspaceForTool(tool);
    if (tab) this.patchLayout({ workspace: tab });
    this.changed();
  }

  updateBrush(patch: Partial<Brush>) {
    this.brush = { ...this.brush, ...patch };
    this.changed();
  }

  loadBrush(id: string) {
    const b = this.project.brushes.find((x) => x.id === id);
    if (!b) return;
    this.brush = structuredClone(b);
    if (!["paint", "rectFill", "flood"].includes(this.tool)) this.tool = "paint";
    this.changed();
  }

  saveBrush(name: string) {
    const existing = this.project.brushes.find((b) => b.id === this.brush.id);
    if (existing && existing.name === name) Object.assign(existing, structuredClone(this.brush));
    else {
      const b = { ...structuredClone(this.brush), id: newId("brush"), name };
      this.project.brushes.push(b);
      this.brush = structuredClone(b);
    }
    this.changed();
  }

  /** Copy a palette brush (inserted after it) and load the copy for editing. */
  cloneBrush(id: string) {
    const i = this.project.brushes.findIndex((b) => b.id === id);
    if (i < 0) return;
    const src = this.project.brushes[i];
    const copy = { ...structuredClone(src), id: newId("brush"), name: `${src.name} copy` };
    this.project.brushes.splice(i + 1, 0, copy);
    this.loadBrush(copy.id);
  }

  renameBrush(id: string, name: string) {
    const b = this.project.brushes.find((x) => x.id === id);
    if (!b || !name || b.name === name) return;
    b.name = name;
    if (this.brush.id === id) this.brush = { ...this.brush, name };
    this.changed();
  }

  deleteBrush(id: string) {
    this.project.brushes = this.project.brushes.filter((b) => b.id !== id);
    this.changed();
  }

  /** Load the clicked cell's attributes into the working brush. */
  eyedrop(x: number, z: number) {
    const l = this.level;
    if (!inBounds(l, x, z)) return;
    const i = cellIndex(l, x, z);
    const solid = !!l.cells.solid[i];
    const tile = (v: number, enabled: boolean) => ({ enabled, value: [...(tileLayers(this.project.tiles, v) ?? [])] });
    this.brush = {
      ...this.brush,
      id: newId("brush"),
      name: "Picked",
      mode: solid ? "wall" : "dig",
      room: { enabled: true, value: l.cells.roomId[i] },
      floorH: { enabled: !solid, value: l.cells.floorH[i] },
      ceilH: { enabled: !solid, value: l.cells.ceilH[i] },
      floorTile: tile(l.cells.floorTile[i], !solid),
      ceilTile: tile(l.cells.ceilTile[i], !solid),
      wallTile: tile(l.cells.wallTile[i], solid),
      floorRot: { enabled: !solid, value: (l.cells.floorRot[i] & 3) as QuarterTurns },
      ceilRot: { enabled: !solid, value: (l.cells.ceilRot[i] & 3) as QuarterTurns },
      wallRot: { enabled: solid, value: (l.cells.wallRot[i] & 3) as QuarterTurns },
      // The top goes on solid and open cells alike; 255 is None.
      topTile: l.cells.topTile[i] === TOP_NONE ? { enabled: true, value: null } : tile(l.cells.topTile[i], true),
      topRot: { enabled: true, value: (l.cells.topRot[i] & 3) as QuarterTurns },
      water: { enabled: !solid, value: l.cells.water[i] },
      topH: { enabled: solid, value: topHeightAt(l, i) },
    };
    this.tool = "paint";
    this.changed();
  }

  // ── Strokes ──────────────────────────────────────────────────────────────────

  get isStroking(): boolean {
    return this.stroke !== null;
  }

  beginStroke(label: string) {
    this.stroke = { levelId: this.level.id, label, patch: null, seed: randomSeed() };
  }

  private maskCache: { key: string; mask: Uint8Array | null } = { key: "", mask: null };

  /**
   * Per-cell mask of the current marquee/lasso selection on the active level,
   * or null when nothing is selected. Painting tools are confined to it.
   */
  get selectionMask(): Uint8Array | null {
    const level = this.level;
    const key = `${level.id}:${this.selectionRev}`;
    if (this.maskCache.key !== key) {
      let mask: Uint8Array | null = null;
      if (this.selection.length) {
        mask = new Uint8Array(level.width * level.height);
        for (const c of this.selection) if (inBounds(level, c.x, c.z)) mask[cellIndex(level, c.x, c.z)] = 1;
      }
      this.maskCache = { key, mask };
    }
    return this.maskCache.mask;
  }

  /** Drop cells outside the selection (no-op when nothing is selected). */
  clipToSelection(cells: CellRef[]): CellRef[] {
    const mask = this.selectionMask;
    if (!mask) return cells;
    const l = this.level;
    return cells.filter((c) => inBounds(l, c.x, c.z) && mask[cellIndex(l, c.x, c.z)]);
  }

  /**
   * Apply the working brush to cells (clipped to the selection, if any);
   * live-updates the view, undoes with the whole stroke.
   */
  paintCells(cells: CellRef[]) {
    const level = this.level;
    const p = applyBrush(level, this.clipToSelection(cells), this.brush, this.project.tiles, this.stroke?.seed ?? randomSeed());
    if (!p) return;
    if (this.stroke && this.stroke.levelId === level.id) this.stroke.patch = mergeCellPatches(this.stroke.patch, p);
    else this.history.push({ label: "paint", levelId: level.id, cells: p });
    this.ensureRoom(this.brush.room.enabled ? this.brush.room.value : 0);
    this.bump(level.id, { cells: true });
    if (!this.stroke) this.refreshFurnish(); // a stroke refreshes once, at its end
    this.changed();
  }

  endStroke() {
    const s = this.stroke;
    this.stroke = null;
    if (s?.patch) {
      this.history.push({ label: s.label, levelId: s.levelId, cells: s.patch });
      this.refreshFurnish();
    }
    this.changed();
  }

  /** Painting with an unknown room id creates the room so it shows in the rooms panel. */
  private ensureRoom(id: number) {
    const l = this.level;
    if (id > 0 && !l.rooms[id]) {
      const before = structuredClone(l.rooms);
      ensureRoomId(l, id);
      this.history.push({ label: "add room", levelId: l.id, rooms: { before, after: structuredClone(l.rooms) } });
    }
  }

  // ── Selection & clipboard ────────────────────────────────────────────────────

  setSelection(cells: CellRef[]) {
    const l = this.level;
    const seen = new Set<number>();
    this.selection = cells.filter((c) => {
      if (!inBounds(l, c.x, c.z)) return false;
      const i = cellIndex(l, c.x, c.z);
      if (seen.has(i)) return false;
      seen.add(i);
      return true;
    });
    this.selectionRev++;
    this.changed();
  }

  /** Ctrl+C: the cell selection when there is one (region clipboard), else the selected objects (object clipboard). */
  copy(): boolean {
    if (!this.selection.length && this.selectedObjectIds.length) return this.copySelectedObjects();
    const clip = extractRegion(this.level, this.selection);
    if (!clip) return false;
    this.clipboard = clip;
    this.pasteKind = "cells";
    this.status = `Copied ${this.selection.length} cells, ${clip.objects.length} objects`;
    this.changed();
    return true;
  }

  /** Ctrl+X: same routing as copy; objects are deleted after copying. */
  cut() {
    if (!this.selection.length && this.selectedObjectIds.length) {
      // The player start is never copied (one per project), so it isn't cut either.
      const ids = this.selectedObjects.filter((k) => k.kind !== "playerStart").map((k) => k.id);
      if (!this.copySelectedObjects()) return;
      const status = this.status;
      this.deleteObjects(ids, `cut ${ids.length} object${ids.length === 1 ? "" : "s"}`);
      this.status = status;
      this.changed();
      return;
    }
    if (!this.copy()) return;
    this.deleteSelection("cut");
  }

  /** Copy just the selected objects (and links between them) to the object clipboard. */
  copySelectedObjects(): boolean {
    const clip = copyObjects(this.level, this.selectedObjectIds);
    if (!clip) {
      this.setStatus("Nothing to copy: the player start isn't copied");
      return false;
    }
    this.objectClipboard = clip;
    this.pasteKind = "objects";
    const n = clip.objects.length;
    this.status = `Copied ${n} object${n === 1 ? "" : "s"}${clip.links.length ? `, ${clip.links.length} link${clip.links.length === 1 ? "" : "s"}` : ""}${clip.droppedStart ? " (player start not copied)" : ""}`;
    this.changed();
    return true;
  }

  /** Whether Ctrl+V has something to paste (the last-filled clipboard). */
  get canPaste(): boolean {
    return this.pasteKind === "objects" ? !!this.objectClipboard : !!this.clipboard;
  }

  /** Fill the selection with solid rock and remove objects in it. */
  deleteSelection(label = "delete") {
    if (!this.selection.length) return;
    const level = this.level;
    const before = { objects: structuredClone(level.objects), links: structuredClone(level.links) };
    const cells = fillSolid(level, this.selection);
    const kept = objectsOutside(level, this.selection);
    level.objects = kept.objects;
    level.links = kept.links;
    this.commit({
      label,
      levelId: level.id,
      cells,
      objects: { before: before.objects, after: structuredClone(level.objects) },
      links: { before: before.links, after: structuredClone(level.links) },
    });
  }

  startPaste() {
    if (!this.canPaste) return;
    this.pasting = true;
    this.status = "Click to place the paste (Esc to cancel)";
    this.changed();
  }

  /** Paste with the clip's top-left at (x, z): the object clipboard or the region one, whichever was filled last. */
  pasteAt(x: number, z: number) {
    if (this.pasteKind === "objects") {
      this.pasteObjectsAt(x, z);
      return;
    }
    const clip = this.clipboard;
    if (!clip) return;
    const level = this.level;
    const before = { objects: structuredClone(level.objects), links: structuredClone(level.links), rooms: structuredClone(level.rooms) };
    const res = pasteRegion(level, clip, x, z);
    level.objects.push(...res.objects);
    level.links.push(...res.links);
    // Rooms referenced by pasted cells must exist on this level (copying across levels).
    for (const id of new Set(clip.values.roomId)) ensureRoomId(level, id);
    this.pasting = false;
    this.commit({
      label: "paste",
      levelId: level.id,
      cells: res.cells,
      objects: { before: before.objects, after: structuredClone(level.objects) },
      links: { before: before.links, after: structuredClone(level.links) },
      rooms: { before: before.rooms, after: structuredClone(level.rooms) },
    });
  }

  /** Paste the object clipboard with its top-left at (x, z); the copies become the selection. One undo step. */
  pasteObjectsAt(x: number, z: number) {
    const clip = this.objectClipboard;
    if (!clip) return;
    this.pasting = false;
    const res = stampObjects(this.level, clip, x, z);
    if (!res.objects.length) {
      this.setStatus("Nothing pasted: every copy would land off the level");
      return;
    }
    this.addCopies(res, "paste");
  }

  /** Add stamped copies as one undo step, select them, and say so. */
  private addCopies(res: { objects: PlacedObject[]; links: Link[] }, verb: string) {
    const level = this.level;
    const n = res.objects.length;
    this.editObjects(`${verb} ${n} object${n === 1 ? "" : "s"}`, (l) => {
      l.objects.push(...res.objects);
      l.links.push(...res.links);
    });
    this.selectedObjectIds = res.objects.map((o) => o.id);
    const inRock = res.objects.some((o) => o.kind !== "trap" && level.cells.solid[cellIndex(level, o.x, o.z)]);
    this.status = `${verb === "paste" ? "Pasted" : "Copied"} ${n} object${n === 1 ? "" : "s"}${inRock ? " — some are inside solid rock" : ""}`;
    this.changed();
  }

  // ── Objects ──────────────────────────────────────────────────────────────────

  /** Replace the selection with one object, or clear it (null). */
  selectObject(id: string | null) {
    this.selectedObjectIds = id ? [id] : [];
    this.changed();
  }

  /**
   * Change the object selection. replace: exactly `ids`; add: append them; toggle: remove the
   * selected ones and append the rest. Order stays unique; a re-added id moves to the end (primary).
   */
  selectObjects(ids: readonly string[], mode: "replace" | "add" | "toggle" = "replace") {
    let next = mode === "replace" ? [] : [...this.selectedObjectIds];
    for (const id of ids) {
      const had = next.includes(id);
      next = next.filter((k) => k !== id);
      if (mode !== "toggle" || !had) next.push(id);
    }
    this.selectedObjectIds = next;
    this.changed();
  }

  // ── Filter chips ─────────────────────────────────────────────────────────────

  private chipsChanged(hid: boolean) {
    writeHiddenChips(this.hiddenChips);
    this.chipRev++;
    // Hidden objects leave the selection, and an armed pick can't reach through them.
    if (this.selectedObjectIds.length) {
      const shown = new Set(this.level.objects.filter(this.isObjectShown).map((o) => o.id));
      this.selectedObjectIds = this.selectedObjectIds.filter((id) => shown.has(id));
    }
    if (this.pickTarget && hid) this.cancelPick();
    this.changed();
  }

  setChipHidden(id: ChipId, hidden: boolean) {
    if (this.hiddenChips.has(id) === hidden) return;
    const next = new Set(this.hiddenChips);
    if (hidden) next.add(id);
    else next.delete(id);
    this.hiddenChips = next;
    this.chipsChanged(hidden);
  }

  showAllChips() {
    if (!this.hiddenChips.size) return;
    this.hiddenChips = new Set();
    this.chipsChanged(false);
  }

  hideAllChips() {
    this.hiddenChips = new Set(CHIPS.map((c) => c.id));
    this.chipsChanged(true);
  }

  /**
   * Place a copy of the selected object (same props, facing, offsets and shape; no links), or with
   * nothing selected the current palette type with its defaults; tripwires/areas take an end node
   * (default: same cell). Picking a type in the palette deselects, so it places that type again.
   * With 2+ objects selected it stamps a copy of the whole group (see stampSelection).
   */
  placeObject(x: number, z: number, end?: CellRef) {
    const level = this.level;
    if (!inBounds(level, x, z)) return;
    if (this.selectedObjectIds.length > 1) {
      this.stampSelection(x, z);
      return;
    }
    const src = this.selectedObject;
    const { kind, trapType } = src ?? this.place;
    const def = kind === "trap" ? getTrapType(trapType) : undefined;
    if (kind === "trap" && !def) return;
    let obj: PlacedObject;
    if (src) {
      const dx = x - src.x, dz = z - src.z;
      obj = { ...structuredClone(src), id: newId("obj"), x, z };
      if (obj.area) obj.area = obj.area.map((c) => ({ x: c.x + dx, z: c.z + dz }));
      if (obj.to) obj.to = { x: obj.to.x + dx, z: obj.to.z + dz };
    } else {
      obj = {
        id: newId("obj"),
        kind,
        x,
        z,
        facing: 0,
        trapType: def?.id,
        props: defaultProps(paramsFor(kind, trapType)),
      };
      if (isSpan(def)) applySpan(obj, def.footprint, { x, z }, end ?? { x, z });
    }
    if (kind === "playerStart") {
      // Exactly one player start per project.
      for (const l of this.project.levels) if (l !== level && l.objects.some((o) => o.kind === "playerStart")) {
        l.objects = l.objects.filter((o) => o.kind !== "playerStart");
        this.bump(l.id, { objects: true });
      }
      this.project.startLevelId = level.id;
    }
    this.editObjects(`${src ? "copy" : "place"} ${def?.label ?? kind}`, (l) => {
      if (kind === "playerStart") l.objects = l.objects.filter((o) => o.kind !== "playerStart");
      l.objects.push(obj);
    });
    this.selectedObjectIds = [obj.id];
    if (level.cells.solid[cellIndex(level, x, z)] && kind !== "trap") this.status = "Placed inside solid rock — dig the cell out";
    this.changed();
  }

  /**
   * Place tool with a multi-selection: copy the whole group so the primary object lands on (x, z)
   * and the others keep their offsets from it. Links inside the group come along, others don't;
   * the player start isn't copied. The copies become the selection; one undo step.
   */
  stampSelection(x: number, z: number) {
    const level = this.level;
    const primary = this.primaryObject;
    const clip = copyObjects(level, this.selectedObjectIds);
    if (!primary || !clip) {
      this.setStatus("Nothing to copy: the player start isn't copied");
      return;
    }
    const res = stampObjects(level, clip, x - (primary.x - clip.origin.x), z - (primary.z - clip.origin.z));
    if (!res.objects.length) {
      this.setStatus("Nothing placed: every copy would land off the level");
      return;
    }
    this.addCopies(res, "copy");
    if (clip.droppedStart) { this.status += " (player start not copied)"; this.changed(); }
  }

  moveObject(id: string, x: number, z: number) {
    const o = this.level.objects.find((k) => k.id === id);
    if (!o || !inBounds(this.level, x, z) || (o.x === x && o.z === z)) return;
    const dx = x - o.x, dz = z - o.z;
    this.editObjects("move object", (l) => {
      const t = l.objects.find((k) => k.id === id)!;
      t.x = x; t.z = z;
      t.area = t.area?.map((c) => ({ x: c.x + dx, z: c.z + dz }));
      if (t.to) t.to = { x: t.to.x + dx, z: t.to.z + dz };
    });
  }

  updateObject(id: string, patch: Partial<PlacedObject>, label = "edit object") {
    this.editObjects(label, (l) => {
      const o = l.objects.find((k) => k.id === id);
      if (o) Object.assign(o, structuredClone(patch));
    });
  }

  updateProps(id: string, props: Record<string, unknown>, label = "edit properties") {
    const o = this.level.objects.find((k) => k.id === id);
    if (!o) return;
    this.updateObject(id, { props: { ...o.props, ...props } }, label);
  }

  /**
   * Copy an object's sprite fields onto every other object of the same kind on this level whose
   * type (spriteTypeOf) or `name` matches, as one undoable step. Returns how many objects changed.
   */
  applySpriteToMatching(id: string, by: SpriteMatch): number {
    const src = this.level.objects.find((k) => k.id === id);
    if (!src) return 0;
    // Every sprite field the object has (sprite, a loot's opened sprite, a lever's on sprite, a door's frame/panes…).
    const sprites: Record<string, unknown> = {};
    for (const p of paramsFor(src.kind, src.trapType)) if (p.type === "sprite") sprites[p.key] = Object.prototype.hasOwnProperty.call(src.props, p.key) && src.props[p.key] !== undefined ? src.props[p.key] : p.default; // keeps null (no sprite)
    if (!Object.keys(sprites).length) return 0;
    const ids = new Set(objectsMatching(this.level, src, by).map((o) => o.id));
    if (!ids.size) return 0;
    const what = by === "type" ? spriteTypeOf(src) : String(src.props.name).trim();
    this.editObjects(`sprite to every ${what}`, (l) => {
      for (const o of l.objects) if (ids.has(o.id)) o.props = { ...o.props, ...structuredClone(sprites) };
    });
    this.status = `Sprite set on ${ids.size} other ${what} object${ids.size === 1 ? "" : "s"} on this level`;
    this.changed();
    return ids.size;
  }

  /** Give an object's scale to every other object that applySpriteToMatching would match and that has a scale, as one undoable step. Returns how many. */
  applyScaleToMatching(id: string, by: SpriteMatch): number {
    const src = this.level.objects.find((k) => k.id === id);
    if (!src || !hasScale(src)) return 0;
    const ids = new Set(objectsMatching(this.level, src, by).filter(hasScale).map((o) => o.id));
    if (!ids.size) return 0;
    const scale = scaleOf(src);
    const what = by === "type" ? spriteTypeOf(src) : String(src.props.name).trim();
    this.editObjects(`scale to every ${what}`, (l) => {
      for (const o of l.objects) if (ids.has(o.id)) o.scale = scale;
    });
    this.status = `Scale ${Math.round(scale * 100)}% set on ${ids.size} other ${what} object${ids.size === 1 ? "" : "s"} on this level`;
    this.changed();
    return ids.size;
  }

  /** Set or clear (undefined, or an empty one) an object's own sounds, as one undoable step. */
  setObjectSounds(id: string, sounds: ObjectSounds | undefined): void {
    if (!this.level.objects.some((k) => k.id === id)) return;
    this.editObjects("object sounds", (l) => giveSounds(l, new Set([id]), normaliseObjectSounds(sounds)));
    this.changed();
  }

  /** Give an object's own sounds (or its having none) to every other object that applySpriteToMatching would match, as one undoable step. Returns how many. */
  applySoundsToMatching(id: string, by: SpriteMatch): number {
    const src = this.level.objects.find((k) => k.id === id);
    if (!src) return 0;
    const ids = new Set(objectsMatching(this.level, src, by).map((o) => o.id));
    if (!ids.size) return 0;
    const what = by === "type" ? spriteTypeOf(src) : String(src.props.name).trim();
    this.editObjects(`sounds to every ${what}`, (l) => giveSounds(l, ids, src.props.sounds as ObjectSounds | undefined));
    this.status = `Sounds set on ${ids.size} other ${what} object${ids.size === 1 ? "" : "s"} on this level`;
    this.changed();
    return ids.size;
  }

  /** Set which sound each of an NPC's lines plays (by line id; `voiceFor` as in DialogueLine), on any level, as one undoable step. Returns how many lines changed. */
  setLineVoices(levelId: string, objectId: string, voices: ReadonlyMap<string, { voice: string; voiceFor?: string }>): number {
    const npc = this.levelById(levelId)?.objects.find((o) => o.id === objectId && o.kind === "npc");
    if (!npc) return 0;
    let flow = normaliseDialogue(npc.props.dialogue);
    const changed = flow.lines.filter((l) => voices.has(l.id) && (l.voice !== voices.get(l.id)!.voice || l.voiceFor !== voices.get(l.id)!.voiceFor));
    for (const l of changed) flow = updateLine(flow, l.id, voices.get(l.id)!);
    if (changed.length) this.updateObjectPropsOn(levelId, objectId, { dialogue: flow }, `voices for ${changed.length} line${changed.length === 1 ? "" : "s"}`);
    return changed.length;
  }

  /**
   * Merge props into an object on any level (not just the active one), as one undoable step.
   * The preview debugger's "Save to project" uses it. Returns false if there's no such object.
   */
  updateObjectPropsOn(levelId: string, id: string, props: Record<string, unknown>, label = "edit properties (preview)"): boolean {
    const level = this.levelById(levelId);
    const o = level?.objects.find((k) => k.id === id);
    if (!level || !o) return false;
    const before = structuredClone(level.objects);
    o.props = { ...o.props, ...structuredClone(props) };
    this.commit({ label, levelId, objects: { before, after: structuredClone(level.objects) } });
    return true;
  }

  deleteObject(id: string) {
    this.editObjects("delete object", (l) => {
      l.objects = l.objects.filter((o) => o.id !== id);
      l.links = l.links.filter((k) => k.from !== id && k.to !== id);
    });
    this.selectedObjectIds = this.selectedObjectIds.filter((k) => k !== id);
    this.changed();
  }

  // ── Group operations (each one undo step) ────────────────────────────────────

  /** Merge the same props into every listed object. */
  updatePropsMany(ids: readonly string[], props: Record<string, unknown>) {
    const want = new Set(ids);
    if (!this.level.objects.some((o) => want.has(o.id))) return;
    this.editObjects(`edit ${want.size} objects`, (l) => {
      for (const o of l.objects) if (want.has(o.id)) o.props = { ...o.props, ...structuredClone(props) };
    });
  }

  /** Assign the same fields (facing, scale, offsets) to every listed object. */
  updateObjectsMany(ids: readonly string[], patch: Partial<PlacedObject>, label = `edit ${ids.length} objects`) {
    const want = new Set(ids);
    if (!this.level.objects.some((o) => want.has(o.id))) return;
    this.editObjects(label, (l) => {
      for (const o of l.objects) if (want.has(o.id)) Object.assign(o, structuredClone(patch));
    });
  }

  /** Delete the listed objects and every link touching any of them. */
  deleteObjects(ids: readonly string[], label?: string) {
    const want = new Set(ids);
    const n = this.level.objects.filter((o) => want.has(o.id)).length;
    if (!n) return;
    this.editObjects(label ?? `delete ${n} object${n === 1 ? "" : "s"}`, (l) => {
      l.objects = l.objects.filter((o) => !want.has(o.id));
      l.links = l.links.filter((k) => !want.has(k.from) && !want.has(k.to));
    });
    this.selectedObjectIds = this.selectedObjectIds.filter((k) => !want.has(k));
    this.changed();
  }

  /** Shift the listed objects (areas and end nodes too) by (dx, dz), clamped so all stay on the level. */
  moveObjects(ids: readonly string[], dx: number, dz: number) {
    const want = new Set(ids);
    const level = this.level;
    const objs = level.objects.filter((o) => want.has(o.id));
    const d = groupDelta(level, objs, dx, dz);
    if (!d.dx && !d.dz) return;
    this.editObjects(`move ${objs.length} object${objs.length === 1 ? "" : "s"}`, (l) => {
      for (const t of l.objects) {
        if (!want.has(t.id)) continue;
        t.x += d.dx; t.z += d.dz;
        t.area = t.area?.map((c) => ({ x: c.x + d.dx, z: c.z + d.dz }));
        if (t.to) t.to = { x: t.to.x + d.dx, z: t.to.z + d.dz };
      }
    });
    if (objs.some((o) => o.kind !== "trap" && level.cells.solid[cellIndex(level, o.x, o.z)])) {
      this.status = "Moved — some objects are inside solid rock";
      this.changed();
    }
  }

  /** Turn every listed object a quarter clockwise; items have no facing and are skipped. */
  rotateObjects(ids: readonly string[]) {
    const want = new Set(ids);
    const n = this.level.objects.filter((o) => want.has(o.id) && o.kind !== "item").length;
    if (!n) return;
    this.editObjects(`rotate ${n} object${n === 1 ? "" : "s"}`, (l) => {
      for (const o of l.objects) if (want.has(o.id) && o.kind !== "item") o.facing = (((o.facing ?? 0) + 1) % 4) as Facing;
    });
  }

  rotateObject(id: string) {
    const o = this.level.objects.find((k) => k.id === id);
    if (!o) return;
    this.updateObject(id, { facing: (((o.facing ?? 0) + 1) % 4) as Facing }, "rotate object");
  }

  /** Area tool: toggle a cell in/out of the selected trap's area (or set a tripwire's far end). */
  /** Move a tripwire's / area's start and end nodes (one undo step). */
  setSpan(id: string, start: CellRef, end: CellRef) {
    const o = this.level.objects.find((k) => k.id === id);
    const def = getTrapType(o?.trapType);
    if (!o || !isSpan(def) || !inBounds(this.level, start.x, start.z) || !inBounds(this.level, end.x, end.z)) return;
    if (o.x === start.x && o.z === start.z && o.to?.x === end.x && o.to?.z === end.z) return;
    this.editObjects(def.footprint === "edge" ? "move tripwire" : "resize area", (l) => {
      applySpan(l.objects.find((k) => k.id === id)!, def.footprint, start, end);
    });
  }

  /** Span object whose start or end node is at (x, z), preferring the selected one. Chip-hidden objects are skipped. */
  nodeAt(x: number, z: number): { object: PlacedObject; node: "start" | "end" } | null {
    const objs = this.level.objects.filter(this.isObjectShown).reverse();
    const sel = this.selectedObject;
    if (sel && this.isObjectShown(sel)) objs.unshift(sel);
    for (const o of objs) {
      if (!o.to || !isSpan(getTrapType(o.trapType))) continue;
      if (o.to.x === x && o.to.z === z) return { object: o, node: "end" };
      // A start node shares its cell with anything stacked there; only grab it when it's on top or selected.
      if (o.x === x && o.z === z && (o === sel || this.objectAt(x, z) === o)) return { object: o, node: "start" };
    }
    return null;
  }

  /**
   * Link `from` to `to`. A trigger may hold several links to one target (different events or
   * actions); only an exact duplicate (same from, to, event and action) is refused. An event the
   * source doesn't offer becomes "any".
   */
  addLink(from: string, to: string, action: LinkAction = this.linkAction, event: LinkEvent = this.linkEvent) {
    if (from === to) return;
    const l = this.level;
    if ([from, to].some((id) => { const o = l.objects.find((k) => k.id === id); return !!o && isCheckpoint(o); })) {
      this.setStatus("Checkpoints can't be linked");
      return;
    }
    const src = l.objects.find((k) => k.id === from);
    const dst = l.objects.find((k) => k.id === to);
    // NPCs fire nothing and nothing acts on them.
    if (src?.kind === "npc" || dst?.kind === "npc") {
      this.setStatus("NPCs can't be linked");
      return;
    }
    // A light is only switched: it fires nothing.
    if (src && isPlacedLight(src)) {
      this.setStatus("A light fires nothing: link a trigger to it instead");
      return;
    }
    // A rest point's links name its ambush templates: dormant monsters it copies. Nothing links into one.
    if (dst && isRestPoint(dst)) {
      this.setStatus("Nothing links into a rest point");
      return;
    }
    if (src && isRestPoint(src)) {
      if (dst?.kind !== "monster") {
        this.setStatus("A rest point links only to monsters (its ambush templates)");
        return;
      }
      if (l.links.some((k) => k.from === from && k.to === to)) {
        this.setStatus("Already linked");
        return;
      }
      this.editObjects("link", (lv) => lv.links.push({ id: newId("link"), from, to, action: "activate", event: "any" }));
      this.status = dormantOf(dst) === "no" ? "Linked: set it Dormant so it can be copied" : "Linked as ambush monster";
      this.changed();
      return;
    }
    // A link into a logic gate is an input: one per source, saved as any/activate (both are ignored).
    if (isGate(l.objects.find((k) => k.id === to))) {
      if (l.links.some((k) => k.from === from && k.to === to)) {
        this.setStatus("Already an input");
        return;
      }
      this.editObjects("link", (lv) => lv.links.push({ id: newId("link"), from, to, action: "activate", event: "any" }));
      this.status = "Linked as input";
      this.changed();
      return;
    }
    const offered = event === "any" || (!!src && objectEvents(src, l.links).includes(event));
    const ev: LinkEvent = offered ? event : "any";
    if (l.links.some((k) => sameLink(k, { from, to, event: ev, action }))) {
      this.setStatus("Already linked");
      return;
    }
    this.editObjects("link", (lv) => lv.links.push({ id: newId("link"), from, to, action, event: ev }));
    this.status = offered ? "Linked" : `Linked (any: ${src ? typeLabel(src).toLowerCase() : "the source"} has no ${event})`;
    this.changed();
  }

  /** The Link tool's defaults for new links ("new links:" in the Inspector). */
  setLinkDefaults(patch: { action?: LinkAction; event?: LinkEvent }) {
    if (patch.action) this.linkAction = patch.action;
    if (patch.event) this.linkEvent = patch.event;
    this.changed();
  }

  /** Change a link; an edit that would make it an exact duplicate of another link is refused. */
  updateLink(id: string, patch: Partial<Link>) {
    const k = this.level.links.find((x) => x.id === id);
    if (!k) return;
    // A link into a gate is an input, and a rest point's link names an ambush template: their event and
    // action stay as they are (nothing reads them).
    const from = this.level.objects.find((o) => o.id === k.from);
    if (isGate(this.level.objects.find((o) => o.id === k.to)) || (!!from && isRestPoint(from))) {
      const { event: _event, action: _action, ...rest } = patch;
      patch = rest;
      if (!Object.keys(patch).length) return;
    }
    const next = { ...k, ...patch };
    if (this.level.links.some((x) => x.id !== id && sameLink(x, next))) {
      this.setStatus("Already linked");
      return;
    }
    this.editObjects("edit link", (l) => {
      const t = l.links.find((x) => x.id === id);
      if (t) Object.assign(t, patch);
    });
  }

  /**
   * The Inspector's "+" on a link group: another link from `from` to `to`, with the next event no
   * link of the pair uses and the opposite of the group's last action (enter: open → leave: close).
   * One undo step.
   */
  addLinkAfter(from: string, to: string) {
    const l = this.level;
    const src = l.objects.find((k) => k.id === from);
    if (!src) return;
    if (isGate(l.objects.find((k) => k.id === to))) {
      this.setStatus("A source is one input");
      return;
    }
    if (isRestPoint(src)) {
      this.setStatus("Already linked");
      return;
    }
    const group = l.links.filter((k) => k.from === from && k.to === to);
    const last = group[group.length - 1];
    const event = nextUnusedEvent(src, l.links, to);
    const action = last ? oppositeAction(last.action) : this.linkAction;
    if (l.links.some((k) => sameLink(k, { from, to, event, action }))) {
      this.setStatus("Already linked");
      return;
    }
    this.editObjects("link", (lv) => lv.links.push({ id: newId("link"), from, to, action, event }));
    this.status = "Linked";
    this.changed();
  }

  removeLink(id: string) {
    this.editObjects("unlink", (l) => {
      l.links = l.links.filter((k) => k.id !== id);
    });
  }

  /** Remove several links in one undo step (e.g. every link from one source into a gate). */
  removeLinks(ids: readonly string[]) {
    if (!ids.length) return;
    const drop = new Set(ids);
    this.editObjects("unlink", (l) => {
      l.links = l.links.filter((k) => !drop.has(k.id));
    });
  }

  /** Put matching stairs on the destination level, pointing back here. */
  createReturnStairs(id: string) {
    const src = this.level;
    const o = src.objects.find((k) => k.id === id);
    const dest = o?.props.destination as { levelId: string; x: number; z: number } | null | undefined;
    const target = dest ? this.levelById(dest.levelId) : undefined;
    if (!o || !dest || !target || !inBounds(target, dest.x, dest.z)) {
      this.setStatus("Set a destination on another level first");
      return;
    }
    const back: PlacedObject = {
      id: newId("obj"),
      kind: "stairs",
      x: dest.x,
      z: dest.z,
      facing: 0,
      props: { direction: o.props.direction === "up" ? "down" : "up", destination: { levelId: src.id, x: o.x, z: o.z } },
    };
    const prevActive = this.activeLevelId;
    this.activeLevelId = target.id;
    const i = cellIndex(target, dest.x, dest.z);
    const cells = target.cells.solid[i] ? fillOpen(target, dest.x, dest.z) : null;
    const before = { objects: structuredClone(target.objects), links: structuredClone(target.links) };
    target.objects.push(back);
    this.commit({
      label: "return stairs",
      levelId: target.id,
      cells,
      objects: { before: before.objects, after: structuredClone(target.objects) },
      links: { before: before.links, after: structuredClone(target.links) },
    });
    this.activeLevelId = prevActive;
    this.setStatus(`Return stairs created on ${target.name}`);
  }

  /** Start choosing a destination cell (any level) for an object's levelCell param. */
  beginPick(objectId: string, key: string) {
    this.pickTarget = { objectId, levelId: this.level.id, key, returnTool: this.tool };
    this.status = "Click a cell for the destination (switch level tabs if needed, Esc to cancel)";
    this.changed();
  }

  completePick(x: number, z: number) {
    const t = this.pickTarget;
    if (!t) return;
    const destLevel = this.level.id;
    this.pickTarget = null;
    this.activeLevelId = t.levelId;
    this.tool = t.returnTool;
    const o = this.level.objects.find((k) => k.id === t.objectId);
    if (o) this.updateProps(o.id, { [t.key]: { levelId: destLevel, x, z } });
    this.selectedObjectIds = [t.objectId];
    this.status = "Destination set";
    this.changed();
  }

  cancelPick() {
    const t = this.pickTarget;
    if (!t) return;
    this.pickTarget = null;
    this.activeLevelId = t.levelId;
    this.tool = t.returnTool;
    this.changed();
  }

  // ── Rooms ────────────────────────────────────────────────────────────────────

  newRoom(): Room {
    let room!: Room;
    this.editRooms("add room", (_r, l) => { room = addRoom(l); });
    return room;
  }

  /**
   * Give the selected open cells to a room of the active level (the Rooms panel's Set current selection to room), taking
   * them from the rooms they were in; the room keeps its other cells. Rock is left alone. One undo step.
   */
  setSelectionToRoom(id: number) {
    const level = this.level;
    if (!this.selection.length || !Object.prototype.hasOwnProperty.call(level.rooms, id)) return;
    const { solid } = level.cells;
    const open = this.selection.map((c) => cellIndex(level, c.x, c.z)).filter((i) => !solid[i]);
    const name = level.rooms[id].name || `room ${id}`;
    if (!open.length) return this.setStatus("The selection is all rock: dig it out before giving it to a room");
    const cells = writeCells(level, open.map((idx) => ({ idx, values: { roomId: id } })));
    if (cells) this.commit({ label: "set selection to room", levelId: level.id, cells });
    this.setStatus(cells ? `Set ${cells.idx.length} cell${cells.idx.length === 1 ? "" : "s"} to ${name}` : `The selection is already in ${name}`);
  }

  // ── Levels ───────────────────────────────────────────────────────────────────

  setActiveLevel(id: string) {
    if (!this.levelById(id)) return;
    this.activeLevelId = id;
    this.selection = [];
    this.selectionRev++;
    this.selectedObjectIds = [];
    this.pasting = false;
    this.openPendingFurnish();
    this.changed();
  }

  /** Go to an object on any level: open the level, select the object and centre the map on it. */
  showObject(levelId: string, objectId: string) {
    const o = this.levelById(levelId)?.objects.find((k) => k.id === objectId);
    if (!o) return;
    if (this.pickTarget) this.cancelPick();
    if (levelId !== this.activeLevelId) this.setActiveLevel(levelId);
    this.setSelection([]);
    if (!this.isObjectShown(o)) this.setChipHidden(chipOf(o), false);
    this.focus = { levelId, x: o.x, z: o.z };
    this.selectObject(objectId);
  }

  /** Open the level with the map centred on this cell. */
  showCell(levelId: string, cell: CellRef) {
    if (!this.levelById(levelId)) return;
    if (this.pickTarget) this.cancelPick();
    if (levelId !== this.activeLevelId) this.setActiveLevel(levelId);
    this.focus = { levelId, x: cell.x, z: cell.z };
    this.changed();
  }

  /**
   * Add a level (not undoable; it can be deleted). With `generated` (src/engine/generateLevel.ts, run by the
   * "+ Level" form) it takes the generated cells, rooms and graph, gets down-stairs, and gets the player start
   * only when no other level has one. `settings` sets the new level's palette and default textures.
   */
  addLevel(name: string, width: number, height: number, generated?: GeneratedLevel, settings?: Pick<NewLevelSettings, "palette" | "defaultTextures">): Level {
    const { level, status } = appendLevel(this.project, name, width, height, generated, settings);
    this.setActiveLevel(level.id);
    if (status !== null) this.setStatus(status);
    return level;
  }

  /**
   * Delete a room of the active level (the Rooms panel's Delete room): its cells become null room, and it is pruned
   * from the generated room graph too; one undo step.
   */
  removeRoom(id: number) {
    const level = this.level;
    if (!Object.prototype.hasOwnProperty.call(level.rooms, id)) return;
    const roomsBefore = structuredClone(level.rooms);
    const graphBefore = level.graph ? structuredClone(level.graph) : undefined;
    const cells = writeCells(level, roomCells(level, id).map((c) => ({ idx: cellIndex(level, c.x, c.z), values: { roomId: 0 } })));
    delete level.rooms[id];
    if (level.graph) {
      const g = pruneRoomGraph(level.graph, id);
      if (g) level.graph = g;
      else delete level.graph;
    }
    this.commit({
      label: "delete room",
      levelId: level.id,
      cells,
      rooms: { before: roomsBefore, after: structuredClone(level.rooms) },
      ...(graphBefore ? { graph: { before: graphBefore, after: level.graph ? structuredClone(level.graph) : undefined } } : {}),
    });
  }

  renameLevel(id: string, name: string) {
    const l = this.levelById(id);
    if (!l) return;
    l.name = name;
    this.changed();
  }

  /** Set (an integer 1..99) or clear (undefined) a level's depth override for item quality rolls. */
  setLevelDepth(id: string, depth: number | undefined) {
    const l = this.levelById(id);
    if (!l) return;
    if (depth === undefined) delete l.depth;
    else if (isLevelDepth(depth)) l.depth = depth;
    else return;
    this.changed();
  }

  /**
   * Set (a texture name) or clear (undefined) one of a level's default surface textures; `null`
   * (None) is only valid for `topTile`. Undoable; repaints the level.
   */
  setLevelDefaultTexture(id: string, surface: keyof LevelDefaultTextures, name: string | null | undefined) {
    const l = this.levelById(id);
    if (!l) return;
    if (name === null && surface !== "topTile") return;
    if (typeof name === "string" && (name.length === 0 || name.length > MAX_TEXTURE_NAME)) return;
    const before = l.defaultTextures ? { ...l.defaultTextures } : undefined;
    if ((before?.[surface]) === name) return;
    const next: LevelDefaultTextures = { ...before };
    if (name === undefined) delete next[surface];
    else if (surface === "topTile") next.topTile = name;
    else if (name !== null) next[surface] = name;
    const after = Object.keys(next).length ? next : undefined;
    if (after) l.defaultTextures = after;
    else delete l.defaultTextures;
    this.commit({ label: "level default texture", levelId: id, defaultTextures: { before, after: after ? { ...after } : undefined } });
  }

  /** Set (any hex, normally a palette colour) or clear (undefined) a level's first-person background colour. Undoable; rebuilds the preview. */
  setLevelBackground(id: string, colour: string | undefined) {
    const l = this.levelById(id);
    if (!l) return;
    const after = normaliseBackground(colour);
    if (colour !== undefined && after === undefined && colour.toLowerCase() !== DEFAULT_BACKGROUND.toLowerCase()) return;
    const before = l.background;
    if (before === after) return;
    if (after) l.background = after;
    else delete l.background;
    this.commit({ label: "level background", levelId: id, background: { before, after } });
  }

  /** Set a level's ambient light (0..1; 1 or undefined = fully lit, the default). Undoable; rebuilds the preview. */
  setLevelAmbient(id: string, value: number | undefined): void {
    const l = this.levelById(id);
    if (!l) return;
    const before = l.ambientLight, after = clampAmbient(value);
    if (before === after) return;
    if (after !== undefined) l.ambientLight = after;
    else delete l.ambientLight;
    this.commit({ label: "level ambient light", levelId: id, ambientLight: { before, after } });
  }

  /** Set the largest floor height difference the party can walk across on a level (undefined = no limit). Undoable; rebuilds the preview. */
  setLevelMaxStep(id: string, value: number | undefined): void {
    const l = this.levelById(id);
    if (!l) return;
    const before = l.maxStep, after = normaliseMaxStep(value);
    if (before === after) return;
    if (after !== undefined) l.maxStep = after;
    else delete l.maxStep;
    this.commit({ label: "level max step", levelId: id, maxStep: { before, after } });
  }

  /** Pick the piece of music a level plays (null = Silence, undefined = the project's default). Undoable. */
  setLevelMusic(id: string, value: string | null | undefined): void {
    const l = this.levelById(id);
    if (!l) return;
    const before = l.music, after = normaliseLevelMusic(value, this.project.music);
    if (before === after) return;
    if (after !== undefined) l.music = after;
    else delete l.music;
    this.commit({ label: "level music", levelId: id, music: { before, after } });
  }

  /** Pick what a level plays of its piece: ids of stems and arrangements. None = all of it, as it was made. Undoable. */
  setLevelStems(id: string, stems: readonly string[]): void {
    const l = this.levelById(id);
    const piece = l && levelPiece(this.project.music, l);
    if (!l || !piece) return;
    const before = l.musicPick, after = normaliseMusicPick({ cue: piece.cue.id, stems }, this.project.music);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    if (after) l.musicPick = after;
    else delete l.musicPick;
    this.commit({ label: "level music", levelId: id, musicPick: { before, after } });
  }

  // ── Sky ────────────────────────────────────────────────────────────────────────

  /**
   * Pick a level's sky (`null` = none), its extra sky wall rows (0 = none), whether its outer walls are hidden and/or
   * its rain (`null` = none). Undoable.
   */
  setLevelSky(id: string, patch: { skyId?: string | null; skyWalls?: number; hideOuterWalls?: boolean; rain?: RainSettings | null }): void {
    const l = this.levelById(id);
    if (!l) return;
    const before = skySettings(l);
    const after = skySettings({
      skyId: patch.skyId === undefined ? l.skyId : (patch.skyId ?? undefined),
      skyWalls: patch.skyWalls === undefined ? l.skyWalls : normaliseSkyWalls(patch.skyWalls),
      hideOuterWalls: (patch.hideOuterWalls ?? l.hideOuterWalls) ? true : undefined,
      rain: patch.rain === undefined ? l.rain : normaliseRain(patch.rain),
    });
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const label = patch.rain !== undefined ? "level rain" : patch.hideOuterWalls !== undefined ? "level outer walls" : "level sky";
    const change: Patch = { label, levelId: id, sky: { before, after } };
    applyPatch(l, change, "redo");
    this.commit(change);
  }

  /**
   * Every open cell to open sky (true), or every sky cell back to a normal ceiling (false; rock painted over a sky cell
   * too, or digging it out would bring the sky back). One undo step.
   */
  setCeilingEverywhere(sky: boolean): void {
    const l = this.level;
    const writes = [];
    for (let idx = 0; idx < l.cells.solid.length; idx++) {
      if (sky ? !l.cells.solid[idx] : l.cells.ceilH[idx] === SKY_CEIL) writes.push({ idx, values: { ceilH: sky ? SKY_CEIL : 0 } });
    }
    const cells = writeCells(l, writes);
    if (cells) this.commit({ label: sky ? "open sky everywhere" : "ceiling everywhere", levelId: l.id, cells });
  }

  /** Replace the project's skies (always a new array, see Project.skies) and redraw the levels. Not undoable, like the items. */
  private setSkies(skies: SkyDef[]): void {
    if (skies.length) this.project.skies = skies;
    else delete this.project.skies;
    for (const l of this.project.levels) this.bump(l.id, { cells: true, objects: false });
    this.changed();
  }

  /** Add an empty sky; returns its id, or "" when the project is full. */
  addSky(name: string): string {
    const skies = this.project.skies ?? [];
    if (skies.length >= MAX_SKIES) {
      this.setStatus(`A project holds at most ${MAX_SKIES} skies`);
      return "";
    }
    const id = newId("sky");
    this.setSkies([...skies, { id, name: name.trim() || "Sky", faces: {} }]);
    return id;
  }

  updateSky(id: string, patch: { name?: string; faces?: SkyDef["faces"] }): void {
    const skies = this.project.skies ?? [];
    if (!skies.some((s) => s.id === id)) return;
    this.setSkies(skies.map((s) => (s.id === id ? { ...s, name: patch.name === undefined ? s.name : patch.name.trim() || "Sky", faces: patch.faces ? { ...patch.faces } : s.faces } : s)));
  }

  /** Delete a sky. Levels that name it show none. */
  removeSky(id: string): void {
    const skies = this.project.skies ?? [];
    if (skies.some((s) => s.id === id)) this.setSkies(skies.filter((s) => s.id !== id));
  }

  // ── Sounds ─────────────────────────────────────────────────────────────────────

  /** Always a new array, see Project.sounds. Not undoable, like the skies. */
  private setSounds(sounds: SoundDef[]): void {
    if (sounds.length) this.project.sounds = sounds;
    else delete this.project.sounds;
    this.changed();
  }

  /** Add a sound file; returns its name in the project (see withSound), or "" with a status message when it can't be added. */
  addSound(file: SoundDef, replace: boolean): string {
    const refuse = (why: string) => { this.setStatus(why); return ""; };
    if (!isSoundFileName(file.name)) return refuse(`"${file.name}" isn't a sound file name the project can use`);
    const { length } = soundBytes(file.data);
    if (length === 0) return refuse(`${file.name} is empty`);
    if (length > MAX_SOUND_BYTES) return refuse(`${file.name} is too big: a sound can be ${MAX_SOUND_BYTES / 1024 / 1024} MB at most`);
    const { sounds, name } = withSound(this.project.sounds ?? [], file, replace);
    if (sounds.length > MAX_SOUNDS) return refuse(`A project holds at most ${MAX_SOUNDS} sounds`);
    this.setSounds(sounds);
    return name;
  }

  /** What an event of the game sounds like, on the whole project; null = nothing. Not undoable, like the sounds. */
  setSfx(id: SfxEventId, def: SfxDef | null): void {
    const { [id]: _old, ...rest } = this.project.sfx ?? {};
    const sfx = normaliseProjectSfx(def ? { ...rest, [id]: def } : rest);
    if (sfx) this.project.sfx = sfx;
    else delete this.project.sfx;
    this.changed();
  }

  /** Delete a sound file. What names it plays nothing. */
  removeSound(name: string): void {
    const sounds = this.project.sounds ?? [];
    if (sounds.some((s) => s.name === name)) this.setSounds(sounds.filter((s) => s.name !== name));
  }

  // ── Music ──────────────────────────────────────────────────────────────────────

  /** Always a new object. Not undoable, like the sounds. */
  private setMusic(cues: MusicCue[], defaultCue: string | undefined): void {
    if (cues.length) this.project.music = { cues, ...(defaultCue !== undefined ? { defaultCue } : {}) } satisfies ProjectMusic;
    else delete this.project.music;
    this.changed();
  }

  /**
   * Add the pieces of a file of undersong's studio, with their audio, or put its one piece in the place of `replaceId`.
   * Returns the ids; none, with a status message, when it can't be used (then nothing has changed).
   */
  importMusic(file: MusicFile, audio: ReadonlyMap<string, Uint8Array> | null, replaceId?: string): string[] {
    const refuse = (why: string) => { this.setStatus(why); return []; };
    const { cues: old = [], defaultCue } = this.project.music ?? {};
    const replace = old.find((m) => m.cue.id === replaceId);
    if (replaceId !== undefined && !replace) return refuse("That piece of music is gone");
    const plan = planMusicImport(file, audio, { sounds: this.project.sounds ?? [], uses: soundUses(this.project), newId: () => newId("cue"), ...(replace ? { replace } : {}) });
    if (!plan.ok) return refuse(plan.problems.join(". "));
    if (!replace && old.length + plan.cues.length > MAX_CUES) return refuse(`A project holds at most ${MAX_CUES} pieces of music`);
    if (plan.sounds.length) this.project.sounds = plan.sounds;
    // The first piece a project gets is its default.
    this.setMusic(replace ? old.map((m) => (m === replace ? plan.cues[0]! : m)) : [...old, ...plan.cues], old.length ? defaultCue : plan.cues[0]!.cue.id);
    const missing = plan.missing.length ? [`The project doesn't have ${plan.missing.join(", ")}: add ${plan.missing.length === 1 ? "it" : "them"} in the Audio tab`] : [];
    this.setStatus([`Imported ${plan.cues.map((m) => m.cue.name).join(", ")}`, ...plan.notes, ...missing].join(". "));
    return plan.cues.map((m) => m.cue.id);
  }

  /** Rename a piece, change its credits (blank = none), its battle music (null = no change in a fight) or when its areas are on by themselves (all of them). */
  updateMusicCue(id: string, patch: { name?: string; credits?: string; battle?: string | null; battleAlone?: boolean; when?: readonly MusicCondition[] }): void {
    const { cues = [], defaultCue } = this.project.music ?? {};
    if (!cues.some((m) => m.cue.id === id)) return;
    this.setMusic(cues.map((m) => {
      if (m.cue.id !== id) return m;
      const name = patch.name?.trim();
      const credits = patch.credits ?? m.credits;
      const battle = patch.battle === undefined ? m.battle : m.cue.states.find((s) => s.id === patch.battle)?.id;
      const when = normaliseConditions(patch.when ?? m.when, m.cue);
      return { cue: name ? { ...m.cue, name } : m.cue, ...(credits?.trim() ? { credits } : {}), ...(battle !== undefined ? { battle } : {}), ...(patch.battleAlone ?? m.battleAlone ? { battleAlone: true as const } : {}), ...(when ? { when } : {}) };
    }), defaultCue);
  }

  /** The piece of the levels that choose none; null = silence. */
  setDefaultMusic(id: string | null): void {
    const { cues = [] } = this.project.music ?? {};
    if (cues.length) this.setMusic(cues, cues.find((m) => m.cue.id === id)?.cue.id);
  }

  /** The sounds that go when this piece is deleted: those that nothing else uses. */
  soundsOnlyIn(id: string): string[] {
    const cues = this.project.music?.cues ?? [];
    const piece = cues.find((m) => m.cue.id === id);
    if (!piece) return [];
    const others = new Set(soundUses({ ...this.project, music: { cues: cues.filter((m) => m !== piece) } }));
    const held = new Set((this.project.sounds ?? []).map((s) => s.name));
    return stemSounds(piece).filter((name) => held.has(name) && !others.has(name));
  }

  /** Delete a piece, with the sounds that nothing else uses. The levels that chose it play the default. */
  removeMusicCue(id: string): void {
    const { cues = [], defaultCue } = this.project.music ?? {};
    if (!cues.some((m) => m.cue.id === id)) return;
    const gone = new Set(this.soundsOnlyIn(id));
    const sounds = (this.project.sounds ?? []).filter((s) => !gone.has(s.name));
    if (sounds.length) this.project.sounds = sounds;
    else delete this.project.sounds;
    for (const l of this.project.levels) {
      if (l.music === id) delete l.music;
      if (l.musicPick?.cue === id) delete l.musicPick;
    }
    this.setMusic(cues.filter((m) => m.cue.id !== id), defaultCue === id ? undefined : defaultCue);
  }

  // ── Level colour palette ───────────────────────────────────────────────────────

  /** The active level's colour palette (`levelPalette`: VGA 16 when the level has none). */
  get activePalette(): readonly string[] {
    return levelPalette(this.level);
  }

  /** One level's palette change plus its follow/snap recolour as a patch (applied to `l`); null when the palette is unchanged. */
  private paletteChange(l: Level, next: string[], edits?: ReadonlyMap<string, string>): Patch | null {
    const old = levelPalette(l);
    const beforePal = l.palette ? [...l.palette] : undefined;
    if (beforePal && beforePal.length === next.length && beforePal.every((c, i) => c === next[i])) return null;
    const r = recolourLevel(l, old, next, edits);
    const patch: Patch = { label: "level palette", levelId: l.id, palette: { before: beforePal, after: [...next] } };
    const bg = normaliseBackground(r.background);
    if (bg !== l.background) {
      patch.background = { before: l.background, after: bg };
      if (bg) l.background = bg;
      else delete l.background;
    }
    if (r.rain !== l.rain) {
      patch.sky = { before: skySettings(l), after: skySettings({ ...l, rain: r.rain }) };
      l.rain = r.rain;
    }
    if (r.rooms !== l.rooms) {
      patch.rooms = { before: structuredClone(l.rooms), after: structuredClone(r.rooms) };
      l.rooms = r.rooms;
    }
    if (r.objects !== l.objects) {
      patch.objects = { before: structuredClone(l.objects), after: structuredClone(r.objects) };
      l.objects = r.objects;
    }
    l.palette = [...next];
    return patch;
  }

  /**
   * Replace a level's palette (normalised; an empty or invalid list is ignored). Uses of colours
   * from the old palette follow `edits` (old → new) or snap to their nearest new colour; custom
   * off-palette colours stay. One undoable step.
   */
  setLevelPalette(id: string, colours: readonly string[], opts?: { edits?: ReadonlyMap<string, string> }) {
    const l = this.levelById(id);
    const next = normalisePalette(colours);
    if (!l || !next) return;
    const patch = this.paletteChange(l, next, opts?.edits);
    if (patch) this.commit(patch);
  }

  /**
   * Change one swatch: its exact uses on the level follow it. When `hex` is already another swatch,
   * the edited one is removed (merged) and its uses go to the existing colour.
   */
  editPaletteSwatch(id: string, index: number, hex: string) {
    const l = this.levelById(id);
    const c = normaliseHex(hex);
    if (!l || !c) return;
    const pal = [...levelPalette(l)];
    const old = pal[index];
    if (old === undefined || old === c) return;
    const next = pal.includes(c) ? pal.filter((_, i) => i !== index) : pal.map((p, i) => (i === index ? c : p));
    this.setLevelPalette(id, next, { edits: new Map([[old, c]]) });
  }

  /** Add a colour at the end; a no-op for a duplicate or a full (255) palette. Nothing is recoloured. */
  addPaletteColour(id: string, hex: string) {
    const l = this.levelById(id);
    const c = normaliseHex(hex);
    if (!l || !c) return;
    const pal = levelPalette(l);
    if (pal.includes(c) || pal.length >= MAX_PALETTE_COLORS) return;
    this.setLevelPalette(id, [...pal, c]);
  }

  /** Remove one colour (never the last); its uses snap to the nearest colour left. */
  removePaletteColour(id: string, index: number) {
    const l = this.levelById(id);
    if (!l) return;
    const pal = levelPalette(l);
    if (pal.length <= 1 || index < 0 || index >= pal.length) return;
    this.setLevelPalette(id, pal.filter((_, i) => i !== index));
  }

  /** Back to VGA 16; uses snap. */
  resetLevelPalette(id: string) {
    this.setLevelPalette(id, [...PALETTE]);
  }

  /**
   * Use one palette on every level, each recoloured from its own old palette, as one undoable step.
   * The confirmation is the UI's job.
   */
  applyPaletteToAllLevels(colours: readonly string[]) {
    const next = normalisePalette(colours);
    if (!next) return;
    const group: Patch[] = [];
    for (const l of this.project.levels) {
      const p = this.paletteChange(l, next);
      if (p) group.push(p);
    }
    if (group.length) this.commit({ label: "palette on every level", levelId: this.level.id, group });
  }

  deleteLevel(id: string) {
    if (this.project.levels.length <= 1) return;
    this.project.levels = this.project.levels.filter((l) => l.id !== id);
    this.history.forgetLevel(id);
    if (this.project.startLevelId === id) this.project.startLevelId = this.project.levels[0].id;
    if (this.activeLevelId === id) this.setActiveLevel(this.project.levels[0].id);
    if (this.llmProposal?.levelId === id) this.llmProposal = null;
    if (this.furnish?.levelId === id) this.furnish = null;
    if (this.pendingFurnish?.levelId === id) this.pendingFurnish = null;
    this.changed();
  }

  /**
   * Import a parsed level file (see levelFile.ts). Replaces the same-named level (keeping its id and
   * tab position; its undo history is dropped) or appends a new one, and makes it the active level.
   * `choice` is required when the plan has a player start conflict.
   */
  importLevel(file: LevelFile, plan: LevelImportPlan, choice?: PlayerStartChoice) {
    const out = applyLevelImport(this.project, file, plan, choice);
    this.project = out.project;
    if (plan.target) this.history.forgetLevel(plan.target.id);
    for (const id of out.touchedLevelIds) {
      this.history.forgetLevel(id);
      this.bump(id, { objects: true });
    }
    this.bump(out.level.id, { cells: true, objects: true });
    this.activeLevelId = out.level.id;
    this.selection = [];
    this.selectionRev++;
    this.selectedObjectIds = [];
    this.pasting = false;
    this.status = importStatusText(plan, out.level.name);
    // A replaced level has other rooms: its session is over.
    if (plan.target && this.furnish?.levelId === plan.target.id) { this.furnish = null; this.llmProposal = null; }
    if (plan.target && this.pendingFurnish?.levelId === plan.target.id) this.pendingFurnish = null;
    this.refreshFurnish();
    this.changed();
  }

  // ── Project ──────────────────────────────────────────────────────────────────

  replaceProject(p: Project) {
    this.project = p;
    this.activeLevelId = p.levels[0].id;
    this.history.clear();
    this.revs.clear();
    this.selection = [];
    this.selectionRev++;
    this.clipboard = null;
    this.objectClipboard = null;
    this.pasteKind = "cells";
    this.selectedObjectIds = [];
    this.preview = null;
    this.llmProposal = null;
    this.furnish = null;
    this.pendingFurnish = null;
    this.changed();
  }

  /** Rename the project (not an undo step). */
  setTitle(title: string): void {
    this.project.meta.title = title;
    this.changed();
  }

  // ── LLM proposal (src/llm/proposal.ts) ──────────────────────────────────────

  /** Open a proposal (it replaces any Furnish session) and show the Rooms tab. `then` opens as a Furnish session once it is applied or discarded. */
  setProposal(p: Proposal | null, then?: PendingFurnish) {
    this.llmProposal = p;
    if (then) this.pendingFurnish = then;
    this.furnish = null;
    if (p) this.patchLayout({ workspace: "rooms" });
    this.changed();
  }

  /** Check or uncheck one row; a locked door follows its key (checkRows). */
  toggleProposalRow(key: string, checked: boolean) {
    const p = this.llmProposal;
    if (!p) return;
    checkRows(p, new Set([key]), checked);
    this.changed();
  }

  /** Check or uncheck a room's room-text change and every row of that room (a locked door follows its key, also in another room). */
  setProposalRoom(roomId: number, checked: boolean) {
    const p = this.llmProposal;
    if (!p) return;
    for (const t of p.roomText) if (t.roomId === roomId) t.checked = checked;
    checkRows(p, new Set(p.rows.filter((r) => r.roomId === roomId).map((r) => r.key)), checked);
    this.changed();
  }

  /** Check or uncheck one room-text change. */
  toggleProposalRoomText(roomId: number, checked: boolean) {
    const p = this.llmProposal;
    if (!p) return;
    for (const t of p.roomText) if (t.roomId === roomId) t.checked = checked;
    this.changed();
  }

  discardProposal() {
    this.llmProposal = null;
    this.furnish = null;
    this.openPendingFurnish();
    this.setStatus("Discarded the proposal");
  }

  /** Add the proposal's checked rows (revalidated against the level as it is now) and room texts, as one undo step. */
  applyProposal() {
    const p = this.llmProposal;
    if (!p) return;
    if (this.level.id !== p.levelId) {
      this.setStatus("Switch to the proposal's level to apply it");
      return;
    }
    const done = this.commitProposal(p, p.source === "generate" ? "prompt level" : "decorate", () => { this.llmProposal = null; });
    if (done) this.openPendingFurnish();
  }

  /**
   * Add a proposal's checked rows and room texts to the active level as one undo step. `applied` runs just
   * before the commit notifies. Null (with a status) when nothing could be applied.
   */
  private commitProposal(p: Proposal, label: string, applied: () => void): ApplyResult | null {
    const level = this.level;
    const r = applyProposalToLevel(level, p, new Set(this.project.items.map((i) => i.id)));
    if (r.applied === 0 && r.roomsChanged === 0) {
      this.setStatus("Nothing applied" + (r.skipped.length ? `: ${r.skipped.join("; ")}` : ""));
      return null;
    }
    const before = { objects: structuredClone(level.objects), links: structuredClone(level.links), rooms: structuredClone(level.rooms) };
    level.objects = r.objects;
    level.links = r.links;
    if (r.roomsChanged) level.rooms = r.rooms;
    this.status = `Applied ${r.applied} additions${r.roomsChanged ? `, ${r.roomsChanged} room texts` : ""}${r.skipped.length ? ` (skipped ${r.skipped.length}: ${r.skipped.join("; ")})` : ""}`;
    applied();
    this.commit({
      label: `${label}: ${r.applied} additions`,
      levelId: level.id,
      objects: { before: before.objects, after: structuredClone(level.objects) },
      links: { before: before.links, after: structuredClone(level.links) },
      ...(r.roomsChanged ? { rooms: { before: before.rooms, after: structuredClone(level.rooms) } } : {}),
    });
    return r;
  }

  // ── Furnish session (src/llm/furnishSession.ts) ─────────────────────────────

  /** Open, change or (null) close the Furnish session; its ghosts are the proposal the map draws. */
  setFurnish(s: FurnishSession | null) {
    if (s === this.furnish) return;
    this.furnish = s;
    this.llmProposal = null;
    this.refreshFurnish();
    this.changed();
  }

  /** Rebuild the session's ghosts on the level as it is now; close the session when its level is gone. */
  private refreshFurnish() {
    if (!this.furnish) return;
    const level = this.levelById(this.furnish.levelId);
    if (!level) {
      this.furnish = null;
      this.llmProposal = null;
      return;
    }
    this.furnish = syncRooms(this.furnish, level);
    this.llmProposal = sessionProposal(this.furnish, level, this.project);
    this.furnish = keepPlaces(this.furnish, this.llmProposal);
  }

  /** Put the shown versions of these rooms on the map as one undo step. The session stays open; those rooms are marked applied. */
  applyFurnish(roomIds: number[]) {
    const s = this.furnish;
    if (!s) return;
    if (this.level.id !== s.levelId) {
      this.setStatus("Switch to the proposal's level to apply it");
      return;
    }
    this.refreshFurnish();
    // Exactly the ghosts on the map, not a new layout.
    const shown = this.llmProposal!;
    const p = { ...shown, rows: shown.rows.filter((r) => roomIds.includes(r.roomId) && r.objects.length > 0) };
    const rooms = [...new Set(p.rows.map((r) => r.roomId))];
    this.commitProposal(p, "furnish", () => { this.furnish = markApplied(this.furnish ?? s, rooms); });
  }

  /** Open a Furnish session on a level with the theme filled in (it asks for nothing by itself), and show the Rooms tab once. */
  openFurnish(o: PendingFurnish) {
    const level = this.levelById(o.levelId);
    if (!level) return;
    if (this.pendingFurnish?.levelId === o.levelId) this.pendingFurnish = null;
    // Here, not in setFurnish: that runs on every edit of an open session, and would keep pulling the user back.
    this.patchLayout({ workspace: "rooms" });
    this.setFurnish({ ...newSession(level, o.theme, Math.floor(Math.random() * 1_000_000), o.spriteNames), avoid: [...o.avoid], density: o.density });
  }

  /** The hand-off from From prompt…: waits until its level is active and no proposal or session is open. */
  private openPendingFurnish() {
    const o = this.pendingFurnish;
    if (o && !this.llmProposal && !this.furnish && this.level.id === o.levelId) this.openFurnish(o);
  }

  // ── Preview ──────────────────────────────────────────────────────────────────

  /** Start preview at the player start (or the given cell). */
  startPreview(at?: CellRef) {
    if (at) {
      this.preview = { levelId: this.level.id, x: at.x, z: at.z, facing: 0 };
    } else {
      const lv = this.project.levels.find((l) => l.objects.some((o) => o.kind === "playerStart"));
      const ps = lv?.objects.find((o) => o.kind === "playerStart");
      if (lv && ps) this.preview = { levelId: lv.id, x: ps.x, z: ps.z, facing: ps.facing ?? 0 };
      else {
        const l = this.level;
        const i = l.cells.solid.findIndex((v) => v === 0);
        if (i < 0) { this.setStatus("Dig something out first — nothing to walk on"); return; }
        this.preview = { levelId: l.id, x: i % l.width, z: Math.floor(i / l.width), facing: 0 };
      }
    }
    this.changed();
  }

  /** Start a fresh preview at a given cell and facing (e.g. a checkpoint from the Preview menu). */
  startPreviewAt(req: PreviewRequest) {
    this.preview = { levelId: req.levelId, x: req.x, z: req.z, facing: req.facing };
    this.changed();
  }

  /** Every checkpoint in every level (the Preview menu's rows). */
  checkpoints(): CheckpointRow[] {
    return listCheckpoints(this.project.levels);
  }

  stopPreview() {
    this.preview = null;
    this.changed();
  }

  // ── Coin sprites (project-level, not part of undo history) ──

  /** The sprites coin piles draw, by amount. */
  get coins(): CoinLook {
    return normaliseCoinLook(this.project.coins);
  }

  /** Set them (cleaned), or null for the default; absent from the project when they equal it. */
  setCoins(look: CoinLook | null) {
    const clean = normaliseCoinLook(look);
    if (isDefaultCoinLook(clean)) delete this.project.coins;
    else this.project.coins = clean;
    this.changed();
  }

  // ── Fluid types (project-level; like gameplay settings, not part of undo history) ──

  /** The project's effective fluid types (built-ins with edits, then custom types). */
  get fluids(): FluidTypeDef[] {
    return effectiveFluids(this.project);
  }

  /** Store a fluid list cleaned; absent from the project when it equals the built-in table. */
  private saveFluids(list: FluidTypeDef[]) {
    const clean = normaliseFluids(list);
    if (isDefaultFluids(clean)) delete this.project.fluids;
    else this.project.fluids = clean;
    this.changed();
  }

  /** Edit a fluid type (any field but its id); the list is re-cleaned (bands re-sorted). An undefined optional field clears it. */
  setFluidType(id: string, patch: Partial<Omit<FluidTypeDef, "id">>) {
    const list = this.fluids;
    const i = list.findIndex((f) => f.id === id);
    if (i < 0) return;
    list[i] = { ...list[i], ...patch, id };
    this.saveFluids(list);
  }

  /** Add a custom fluid type; returns its id, or null at the MAX_FLUID_TYPES limit. */
  addFluidType(): string | null {
    const list = this.fluids;
    if (list.length >= MAX_FLUID_TYPES) return null;
    const id = newCustomFluidId(list);
    list.push(customFluidDefaults(id));
    this.saveFluids(list);
    return id;
  }

  /** Remove a custom fluid type, or reset a built-in to its defaults (built-ins can't be removed). */
  removeFluidType(id: string) {
    const builtin = BUILTIN_FLUIDS.find((f) => f.id === id);
    const list = this.fluids;
    this.saveFluids(builtin ? list.map((f) => (f.id === id ? structuredClone({ ...builtin }) : f)) : list.filter((f) => f.id !== id));
  }

  /** Set (look fields) or clear (null) the active level's override of a fluid type's look. Undoable. */
  setLevelFluidLook(fluidId: string, look: Partial<FluidLook> | null) {
    const l = this.level;
    const before = l.fluidLooks ? structuredClone(l.fluidLooks) : undefined;
    const others = Object.entries(before ?? {}).filter(([k]) => k !== fluidId);
    const clean = look ? normaliseFluidLook(look) : undefined;
    const after = normaliseFluidLooks(Object.fromEntries(clean ? [...others, [fluidId, clean]] : others));
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    if (after) l.fluidLooks = after;
    else delete l.fluidLooks;
    this.commit({ label: "level fluid look", levelId: l.id, fluidLooks: { before, after: after ? structuredClone(after) : undefined } });
  }

  // ── Item catalogue (project-level; like gameplay settings, not part of undo history) ──

  itemById(id: string): ItemDef | undefined {
    return this.project.items.find((i) => i.id === id);
  }

  addItem(partial: Partial<ItemDef> = {}): ItemDef {
    const item = normaliseItem({ name: "New item", ...partial, id: partial.id ?? newId("item") });
    this.project.items.push(item);
    this.changed();
    return item;
  }

  /** Add definitions whose ids the catalogue doesn't have yet; one notification, none when nothing is new. */
  addItems(defs: readonly ItemDef[]): void {
    const items = mergeItems(this.project.items, defs);
    if (items.length === this.project.items.length) return;
    this.project.items = items;
    this.changed();
  }

  updateItem(id: string, patch: Partial<ItemDef>) {
    const i = this.project.items.findIndex((k) => k.id === id);
    if (i < 0) return;
    const next = { ...this.project.items[i], ...patch, id };
    // An undefined value/notes clears the optional field.
    if (next.value === undefined) delete next.value;
    this.project.items[i] = normaliseItem(next);
    this.changed();
  }

  /** The item-atlas catalogue entries whose sprite and id no catalogue item uses yet. */
  missingAtlasItems(): ItemDef[] {
    const sprites = new Set(this.project.items.map((i) => i.sprite));
    const ids = new Set(this.project.items.map((i) => i.id));
    return atlasCatalogue(ITEM_FRAME_NAMES).filter((a) => !sprites.has(a.sprite) && !ids.has(a.id));
  }

  /** Add the missing item-atlas entries (see missingAtlasItems) as one change. Returns how many were added. */
  addAtlasItems(): number {
    const missing = this.missingAtlasItems();
    if (!missing.length) return 0;
    this.project.items.push(...missing);
    this.changed();
    return missing.length;
  }

  removeItem(id: string) {
    this.project.items = this.project.items.filter((k) => k.id !== id);
    this.changed();
  }

  duplicateItem(id: string): ItemDef | undefined {
    const src = this.itemById(id);
    if (!src) return undefined;
    return this.addItem({ ...src, id: newId("item"), name: `${src.name} copy` });
  }

  /** How many times loot containers, destructible furniture and monsters (drops and the item they cast from; falling blocks' dropped furniture too) and placed Item objects (all levels) reference this item. */
  itemUsage(id: string): number {
    let n = 0;
    for (const l of this.project.levels)
      for (const o of l.objects) {
        if (o.kind === "loot") n += itemIdsOf(o.props).filter((k) => k === id).length;
        else if (o.kind === "monster" && o.props.castItemId === id) n += 1 + itemIdsOf({ itemIds: o.props.dropItemIds }).filter((k) => k === id).length;
        else if (o.kind === "decoration" || o.kind === "monster") n += itemIdsOf({ itemIds: o.props.dropItemIds }).filter((k) => k === id).length;
        else if (o.kind === "trap" && o.trapType === "fallingBlock" && o.props.furniture && typeof o.props.furniture === "object")
          n += itemIdsOf({ itemIds: (o.props.furniture as Record<string, unknown>).dropItemIds }).filter((k) => k === id).length; // its dropped furniture's drops
        else if (o.kind === "item" && o.props.itemId === id) n++;
      }
    return n;
  }
}

/** Trap types placed and edited as two nodes (start + end). */
/** Same source, target, event and action ("any" for a link without an event): an exact duplicate. */
function sameLink(a: Pick<Link, "from" | "to" | "event" | "action">, b: Pick<Link, "from" | "to" | "event" | "action">): boolean {
  return a.from === b.from && a.to === b.to && a.action === b.action && (a.event ?? "any") === (b.event ?? "any");
}

export function isSpan(def: TrapTypeDef | undefined): def is TrapTypeDef & { footprint: "edge" | "area" } {
  return def?.footprint === "edge" || def?.footprint === "area";
}

function fillOpen(level: Level, x: number, z: number): CellPatch | null {
  return applyBrush(level, [{ x, z }], { ...defaultBrush(), mode: "dig" });
}

export function useEditor(store: EditorStore): EditorStore {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}
