import type { FluidLook, Level, LevelDefaultTextures, LevelGraph, Link, PlacedObject, Room } from "./types";
import type { MusicPick } from "./music";
import { applyCellPatch, type CellPatch } from "./ops";

export type LevelSkySettings = Pick<Level, "skyId" | "skyWalls" | "hideOuterWalls" | "rain">;

/**
 * One undoable step. Cell edits are stored as sparse before/after values;
 * objects, links and rooms are small, so they're stored as whole-array
 * snapshots (cheap and impossible to get subtly wrong).
 */
export interface Patch {
  label: string;
  levelId: string;
  cells?: CellPatch | null;
  objects?: { before: PlacedObject[]; after: PlacedObject[] };
  links?: { before: Link[]; after: Link[] };
  rooms?: { before: Record<number, Room>; after: Record<number, Room> };
  /** A level default texture change (undefined = unset). */
  defaultTextures?: { before: LevelDefaultTextures | undefined; after: LevelDefaultTextures | undefined };
  /** A level background colour change (undefined = unset). */
  background?: { before: string | undefined; after: string | undefined };
  /** A level ambient light change (undefined = unset, fully lit). */
  ambientLight?: { before: number | undefined; after: number | undefined };
  /** A level's largest walkable floor step change (undefined = no limit). */
  maxStep?: { before: number | undefined; after: number | undefined };
  /** A level's music choice (undefined = the project's default, null = Silence). */
  music?: { before: string | null | undefined; after: string | null | undefined };
  /** What a level plays of its piece (undefined = all of it). */
  musicPick?: { before: MusicPick | undefined; after: MusicPick | undefined };
  /** A level colour palette change (undefined = unset, i.e. VGA 16). */
  palette?: { before: string[] | undefined; after: string[] | undefined };
  /** A level's fluid look overrides change (undefined = none). */
  fluidLooks?: { before: Record<string, Partial<FluidLook>> | undefined; after: Record<string, Partial<FluidLook>> | undefined };
  /** A level's room graph change (undefined = none). */
  graph?: { before: LevelGraph | undefined; after: LevelGraph | undefined };
  /** A level's sky, extra sky wall rows, hidden outer walls and rain change (undefined = unset). */
  sky?: { before: LevelSkySettings; after: LevelSkySettings };
  /**
   * A compound step over several levels (e.g. "palette on every level"): each member is applied
   * to its own level by the store (applyPatch itself stays single-level). `levelId` is the level
   * that was active when it was made.
   */
  group?: Patch[];
}

export function applyPatch(level: Level, patch: Patch, direction: "undo" | "redo"): void {
  const pick = <T,>(p: { before: T; after: T }) => structuredClone(direction === "undo" ? p.before : p.after);
  if (patch.cells) applyCellPatch(level, patch.cells, direction);
  if (patch.objects) level.objects = pick(patch.objects);
  if (patch.links) level.links = pick(patch.links);
  if (patch.rooms) level.rooms = pick(patch.rooms);
  if (patch.defaultTextures) {
    const d = pick(patch.defaultTextures);
    if (d) level.defaultTextures = d;
    else delete level.defaultTextures;
  }
  if (patch.background) {
    const b = pick(patch.background);
    if (b) level.background = b;
    else delete level.background;
  }
  if (patch.ambientLight) {
    const a = pick(patch.ambientLight);
    if (a !== undefined) level.ambientLight = a;
    else delete level.ambientLight;
  }
  if (patch.maxStep) {
    const m = pick(patch.maxStep);
    if (m !== undefined) level.maxStep = m;
    else delete level.maxStep;
  }
  if (patch.music) {
    const m = pick(patch.music);
    if (m !== undefined) level.music = m;
    else delete level.music;
  }
  if (patch.musicPick) {
    const m = pick(patch.musicPick);
    if (m) level.musicPick = m;
    else delete level.musicPick;
  }
  if (patch.palette) {
    const p = pick(patch.palette);
    if (p) level.palette = p;
    else delete level.palette;
  }
  if (patch.fluidLooks) {
    const f = pick(patch.fluidLooks);
    if (f) level.fluidLooks = f;
    else delete level.fluidLooks;
  }
  if (patch.graph) {
    const g = pick(patch.graph);
    if (g) level.graph = g;
    else delete level.graph;
  }
  if (patch.sky) {
    const s = pick(patch.sky);
    if (s.skyId) level.skyId = s.skyId;
    else delete level.skyId;
    if (s.skyWalls) level.skyWalls = s.skyWalls;
    else delete level.skyWalls;
    if (s.hideOuterWalls) level.hideOuterWalls = true;
    else delete level.hideOuterWalls;
    if (s.rain) level.rain = s.rain;
    else delete level.rain;
  }
}

export function isEmptyPatch(p: Patch): boolean {
  if (p.group) return p.group.every(isEmptyPatch);
  return !p.cells && !p.objects && !p.links && !p.rooms && !p.defaultTextures && !p.background && !p.ambientLight && !p.maxStep && !p.music && !p.musicPick && !p.palette && !p.fluidLooks && !p.graph && !p.sky;
}

/** A patch without the parts that belong to `levelId` (a group loses that member); null when nothing is left. */
function withoutLevel(p: Patch, levelId: string): Patch | null {
  if (!p.group) return p.levelId === levelId ? null : p;
  const group = p.group.filter((m) => m.levelId !== levelId);
  if (group.length === 0) return null;
  if (group.length === p.group.length) return p;
  return { ...p, group, levelId: group.some((m) => m.levelId === p.levelId) ? p.levelId : group[0]!.levelId };
}

const MAX_HISTORY = 200;

export class History {
  private undoStack: Patch[] = [];
  private redoStack: Patch[] = [];

  push(patch: Patch): void {
    if (isEmptyPatch(patch)) return;
    this.undoStack.push(patch);
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Returns the patch that was undone so the caller can apply it to the right level. */
  undo(): Patch | undefined {
    const p = this.undoStack.pop();
    if (p) this.redoStack.push(p);
    return p;
  }

  redo(): Patch | undefined {
    const p = this.redoStack.pop();
    if (p) this.undoStack.push(p);
    return p;
  }

  /** Drop entries for a deleted level. */
  forgetLevel(levelId: string): void {
    const keep = (stack: Patch[]) => stack.map((p) => withoutLevel(p, levelId)).filter((p): p is Patch => p !== null);
    this.undoStack = keep(this.undoStack);
    this.redoStack = keep(this.redoStack);
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
