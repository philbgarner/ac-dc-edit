// "Decorate…": builds barrow's /v1/level/decorate request from the active level (the selected rooms, their
// connections and hints, the existing objects as fixed context, the catalogue), validates the returned
// decoration plan again (untrusted model output) into a Proposal, and remaps the shipped sample reply onto any
// level. Existing objects are never changed: additions only go in free cells. Pure apart from newId.
import { ROOM_TYPES, type CellRef, type Level, type PlacedObject, type Project, type RoomType } from "../model/types";
import { newId } from "../model/ops";
import { levelPalette } from "../palette";
import { npcName } from "../traps/registry";
import { openAreas } from "./areas";
import type { DecorateRequest } from "./barrowClient";
import { avoidTerms, decorateCatalog, isAvoided, itemObjectProps } from "./catalogue";
import { outlineRule } from "./look";
import { UNNAMED_ROOM, type Proposal, type ProposalRow, type RoomTextChange } from "./proposal";
import type { PlacedSpot } from "./placer";
import { clampStrength, placeByHint, placeSimple, recipeById, resolveRecipe, spotKeepsWayClear, type Placement, type RecipeCtx } from "./recipes";
import { hintPoint, isOpen, parseHint, pickFree, roomSlots, seededRng, takenCells, type Hint, type HintKind } from "./slots";

export const MAX_DECORATE_ROOMS = 12;
export const MAX_CONTEXT_OBJECTS = 40;
export const MAX_REQUEST_CHARS = 12_000;
export const MAX_PLACEMENTS_CAP = 200;
/** Above this many placements barrow sends few kinds with big counts, and tops them up. */
export const LARGE_PLACEMENTS = 24;
const MAX_COUNT = 3;
const MAX_LARGE_COUNT = 60;
/** Item kinds a plan adds one of at most, wherever it names them: in a container or on the floor. */
const SINGLE_ITEMS: readonly string[] = ["key", "treasure"];
/** Item kinds that may lie around in numbers. */
const PLENTIFUL_ITEMS: readonly string[] = ["consumable", "junk"];
/** One placement for this many open cells. */
const CELLS_PER_PLACEMENT = { sparse: 12, moderate: 5, rich: 3 } as const;
/** Of the copies of one piece of loot, this many hold the items named for it (a key or a treasure: the first only). */
const COPIES_WITH_ITEMS = 3;
const MAX_NEAR_HINTS = 4;
const OBJECT_TEXT = 120;

export interface DecorateOpts {
  prompt: string; seed: number; model: string; theme: string; avoid: string[];
  density: "sparse" | "moderate" | "rich"; difficulty: 1 | 2 | 3; maxPlacements: number; allowTraps: boolean; roomIds: number[];
}

/** The dialog's Max placements until it is typed in: enough for the rooms' open cells at that density. */
export function suggestedPlacements(cells: number, density: DecorateOpts["density"]): number {
  return clamp(Math.round(cells / CELLS_PER_PLACEMENT[density]), 12, MAX_PLACEMENTS_CAP);
}

type AdditionKind = "decoration" | "monster" | "loot" | "item" | "recipe";
const ADDITION_KINDS: readonly AdditionKind[] = ["decoration", "monster", "loot", "item", "recipe"];

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const hasRoom = (level: Level, id: number) => Object.prototype.hasOwnProperty.call(level.rooms, id);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const toInt = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);
const cut = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Each sent room's connections to other sent rooms, ascending: from the room graph when there is one, else from cell adjacency. */
export function roomConnections(level: Level, roomIds: ReadonlySet<number>): Map<number, number[]> {
  const sets = new Map<number, Set<number>>([...roomIds].map((id) => [id, new Set<number>()]));
  const join = (a: number, b: number) => {
    if (a === b || !roomIds.has(a) || !roomIds.has(b)) return;
    sets.get(a)!.add(b);
    sets.get(b)!.add(a);
  };
  if (level.graph) {
    for (const n of level.graph.rooms) for (const c of n.connections) join(n.id, c);
  } else {
    const { width, height } = level;
    const { solid, roomId } = level.cells;
    for (let z = 0; z < height; z++) {
      for (let x = 0; x < width; x++) {
        const i = z * width + x;
        if (solid[i]) continue;
        if (x + 1 < width && !solid[i + 1]) join(roomId[i], roomId[i + 1]);
        if (z + 1 < height && !solid[i + width]) join(roomId[i], roomId[i + width]);
      }
    }
  }
  return new Map([...sets].map(([id, s]) => [id, [...s].sort((a, b) => a - b)]));
}

/** The room id at the object's cell, 0 when it is out of bounds. */
export function objectRoom(level: Level, o: PlacedObject): number {
  if (!Number.isInteger(o.x) || !Number.isInteger(o.z) || o.x < 0 || o.z < 0 || o.x >= level.width || o.z >= level.height) return 0;
  return level.cells.roomId[o.z * level.width + o.x];
}

/** The hints valid in a room: kinds with a free cell, then up to 4 near:<id> for objects in or within 2 cells of it (not stairs or traps). */
export function roomHints(level: Level, roomId: number, taken: ReadonlySet<number>): string[] {
  const s = roomSlots(level, roomId);
  const w = level.width;
  const anyFree = (list: readonly CellRef[]) => list.some((c) => !taken.has(c.z * w + c.x));
  const out: string[] = [];
  if (anyFree(s.center)) out.push("center");
  if (anyFree(s.corner)) out.push("corner");
  if (anyFree(s.wall)) out.push("wall");
  if (anyFree(s.doorway)) out.push("doorway");
  if (anyFree(s.floor)) out.push("floor");
  const floor = new Set(s.floor.map((c) => c.z * w + c.x));
  const nearFloor = (o: PlacedObject) => {
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = o.x + dx, z = o.z + dz;
        if (x >= 0 && z >= 0 && x < w && z < level.height && floor.has(z * w + x)) return true;
      }
    return false;
  };
  let near = 0;
  for (const o of level.objects) {
    if (near >= MAX_NEAR_HINTS) break;
    if (o.kind === "stairs" || o.kind === "trap") continue;
    if (objectRoom(level, o) === roomId || nearFloor(o)) { out.push(`near:${o.id}`); near++; }
  }
  return out;
}

const objectType = (o: PlacedObject) => (o.kind === "trap" ? o.trapType ?? "" : typeof o.props.type === "string" ? o.props.type : "");
const objectName = (o: PlacedObject) => (o.kind === "npc" ? npcName(o) : typeof o.props.name === "string" ? o.props.name : "").slice(0, OBJECT_TEXT);

function contextPriority(o: DecorateRequest["level"]["objects"][number]): number {
  const kind = o.kind;
  if ((kind === "monster" || kind === "npc" || kind === "loot") && (o.name !== "" || o.notes !== "")) return 0;
  if (kind === "monster" || kind === "npc" || kind === "loot" || kind === "decoration" || kind === "item") return 1;
  if (kind === "playerStart" || kind === "stairs") return 2;
  return 3;
}

/** The existing objects in the sent rooms, as fixed context: named monsters, NPCs and loot first, traps last, at most 40. */
export function contextObjects(level: Level, roomIds: ReadonlySet<number>): DecorateRequest["level"]["objects"] {
  const list = level.objects
    .filter((o) => roomIds.has(objectRoom(level, o)))
    .map((o) => ({
      id: o.id, kind: o.kind, type: objectType(o), name: objectName(o),
      notes: typeof o.props.notes === "string" ? o.props.notes.slice(0, OBJECT_TEXT) : "",
      room: objectRoom(level, o), fixed: true as const,
    }));
  return list
    .map((o, i) => ({ o, i, p: contextPriority(o) }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .slice(0, MAX_CONTEXT_OBJECTS)
    .map((e) => e.o);
}

function openCellCount(level: Level, roomId: number): number {
  let n = 0;
  const { solid, roomId: rid } = level.cells;
  for (let i = 0; i < rid.length; i++) if (!solid[i] && rid[i] === roomId) n++;
  return n;
}

export function buildDecorateRequest(level: Level, project: Project, opts: DecorateOpts): { request: DecorateRequest; trimmed: string[] } {
  const ids = [...new Set(opts.roomIds)]
    .filter((id) => Number.isInteger(id) && hasRoom(level, id) && openCellCount(level, id) > 0)
    .slice(0, MAX_DECORATE_ROOMS);
  const idSet = new Set(ids);
  const taken = takenCells(level);
  const connections = roomConnections(level, idSet);
  const objects = contextObjects(level, idSet);
  // barrow drops a hint to an object it wasn't told of (one just outside the sent rooms).
  const sent = new Set(objects.map((o) => `near:${o.id}`));
  const rooms = ids.map((id) => {
    const room = level.rooms[id];
    return {
      id, name: room.name, type: room.type, description: room.description ?? "",
      cells: openCellCount(level, id),
      connections: connections.get(id) ?? [],
      text_editable: UNNAMED_ROOM.test(room.name) && !room.description,
      hints: roomHints(level, id, taken).filter((h) => !h.startsWith("near:") || sent.has(h)),
    };
  });
  const request: DecorateRequest = {
    prompt: opts.prompt,
    seed: opts.seed,
    ...(opts.model ? { model: opts.model } : {}),
    options: { temperature: 0.7, max_tokens: 900, think: false },
    theme: { mood: opts.theme, tags: [], avoid: [...opts.avoid] },
    limits: {
      density: opts.density, difficulty: opts.difficulty,
      max_placements: clamp(Math.round(Number.isFinite(opts.maxPlacements) ? opts.maxPlacements : 12), 1, MAX_PLACEMENTS_CAP),
      preserve_existing: true, allow_new_traps: opts.allowTraps, allow_texture_changes: false,
    },
    level: { name: level.name, width: level.width, height: level.height, rooms, objects },
    catalog: decorateCatalog(project, opts.avoid, opts.allowTraps),
  };

  const trimmed: string[] = [];
  const tooLong = () => JSON.stringify(request).length > MAX_REQUEST_CHARS;
  const steps: [string, () => void][] = [
    ["object notes shortened", () => { for (const o of request.level.objects) o.notes = o.notes.slice(0, 60); }],
    ["traps left out of the context", () => { request.level.objects = request.level.objects.filter((o) => o.kind !== "trap"); }],
    ["only 20 objects sent", () => { request.level.objects = request.level.objects.slice(0, 20); }],
    ["room descriptions shortened", () => { for (const r of request.level.rooms) r.description = r.description.slice(0, 80); }],
  ];
  for (const [note, step] of steps) {
    if (!tooLong()) break;
    step();
    trimmed.push(note);
  }
  if (tooLong()) trimmed.push("the request is large; select fewer rooms");
  return { request, trimmed };
}

const DEFAULT_HINT: Readonly<Record<Exclude<AdditionKind, "recipe">, Hint>> = {
  monster: { kind: "center" }, loot: { kind: "corner" }, decoration: { kind: "wall" }, item: { kind: "floor" },
};

/**
 * Spreads a room's additions over its open areas (areas.ts): each goes to one of the emptiest, those with fewest of
 * its own kind first, so that every alcove gets something and none gets it all. Null in a room that is a single space.
 */
function areaSpreader(ctx: RecipeCtx, roomId: number) {
  const { level } = ctx;
  const w = level.width;
  const key = (c: CellRef) => c.z * w + c.x;
  const areas = openAreas(level, roomId).map((cells) => {
    const keys = new Set(cells.map(key));
    const mid = { x: cells.reduce((n, c) => n + c.x, 0) / cells.length, z: cells.reduce((n, c) => n + c.z, 0) / cells.length };
    return { cells, keys, mid, kinds: new Map<string, number>() };
  });
  if (areas.length < 2) return null;
  const { slots } = ctx;
  const facing = new Map(slots.wall.map((s) => [key(s), s.facing]));
  const corners = new Set(slots.corner.map(key));
  const fullness = (a: (typeof areas)[number]) => a.cells.filter((c) => ctx.taken.has(key(c))).length / a.cells.length;
  const inOrder = (kind: string) => areas
    .map((a) => ({ a, v: (a.kinds.get(kind) ?? 0) / a.cells.length + fullness(a) + (ctx.rng() * 1.5) / a.cells.length }))
    .sort((p, q) => p.v - q.v)
    .map((e) => e.a);
  /** Lower is better: the cells that fit the hint, in any order (for the middle of the area, the nearer the likelier). */
  const misfit = (a: (typeof areas)[number], hint: HintKind, c: CellRef) => {
    if (hint === "center") return Math.hypot(c.x - a.mid.x, c.z - a.mid.z) + ctx.rng() * 0.9;
    const fits = hint === "corner" ? corners.has(key(c)) : hint === "wall" ? facing.has(key(c)) : true;
    return (fits ? 0 : 1) + ctx.rng() * 0.5;
  };
  return {
    /** A free spot for one more of `kind`, or null when every area is full. */
    pick(kind: string, hint: HintKind, blocks: boolean): PlacedSpot | null {
      for (const a of inOrder(kind)) {
        const spot = a.cells
          .filter((c) => !ctx.taken.has(key(c)))
          .map((c) => ({ c, v: misfit(a, hint, c) }))
          .sort((p, q) => p.v - q.v)
          .find(({ c }) => !blocks || spotKeepsWayClear(ctx, c))?.c;
        if (!spot) continue;
        a.kinds.set(kind, (a.kinds.get(kind) ?? 0) + 1);
        return { ...spot, facing: facing.get(key(spot)) ?? 2 };
      }
      return null;
    },
    /** The room's slots narrowed to one area, for a trap that builds itself round a spot. */
    narrow(kind: string): RecipeCtx["slots"] {
      const a = inOrder(kind)[0];
      a.kinds.set(kind, (a.kinds.get(kind) ?? 0) + 1);
      const inside = <T extends CellRef>(list: readonly T[]) => list.filter((c) => a.keys.has(key(c)));
      const d2 = (c: CellRef) => (c.x - a.mid.x) ** 2 + (c.z - a.mid.z) ** 2;
      return { ...slots, floor: inside(slots.floor), corner: inside(slots.corner), wall: inside(slots.wall), center: inside(slots.center).sort((p, q) => d2(p) - d2(q)) };
    },
  };
}

/** Validate barrow's decoration plan against the level and the request it answered, into a decorate Proposal. */
export function parseDecoratePlan(raw: unknown, level: Level, project: Project, request: DecorateRequest, seed: number): Proposal {
  const warnings: string[] = [];
  const rows: ProposalRow[] = [];
  const roomText: RoomTextChange[] = [];
  const proposal = (notes: string): Proposal =>
    ({ levelId: level.id, source: "decorate", title: `Decorate ${level.name}`, notes, rows, roomText, warnings });
  if (!isPlainObject(raw) || !Array.isArray(raw.additions)) {
    warnings.push("barrow's plan had no additions");
    return proposal(isPlainObject(raw) && typeof raw.notes === "string" ? raw.notes.slice(0, 1000) : "");
  }
  if (raw.format !== "barrow.decoration-plan") warnings.push("unexpected plan format; read it anyway");

  const sentRooms = new Map(request.level.rooms.map((r) => [r.id, r]));
  const terms = avoidTerms(request.theme.avoid);
  const cat = request.catalog;
  const catalogIds: Record<AdditionKind, Set<string>> = {
    decoration: new Set(cat.decorations.filter((e) => !isAvoided([e.id, ...e.tags], terms)).map((e) => e.id)),
    monster: new Set(cat.monsters.filter((e) => !isAvoided([e.id, ...e.tags], terms)).map((e) => e.id)),
    loot: new Set(cat.loot.filter((e) => !isAvoided([e.id, ...e.tags], terms)).map((e) => e.id)),
    item: new Set(cat.items.filter((e) => !isAvoided([e.id, e.name, e.kind], terms)).map((e) => e.id)),
    recipe: new Set(request.limits.allow_new_traps ? cat.recipes.filter((e) => !isAvoided([e.id, e.description, ...e.tags], terms)).map((e) => e.id) : []),
  };
  const existingNames = new Set(level.objects.map((o) => (typeof o.props.name === "string" ? o.props.name.trim().toLowerCase() : "")).filter((n) => n !== ""));
  const objectIds = new Set(level.objects.map((o) => o.id));

  // Room text.
  for (const r of Array.isArray(raw.rooms) ? raw.rooms : []) {
    if (!isPlainObject(r) || !Number.isInteger(r.id)) continue;
    const id = r.id as number;
    const sent = sentRooms.get(id);
    if (!sent || !hasRoom(level, id)) continue;
    if (!sent.text_editable) { warnings.push(`room ${id} already has a name; its new text was dropped`); continue; }
    const t: RoomTextChange = { roomId: id, checked: true };
    const name = cut(r.name, 60);
    const description = cut(r.description, 240);
    if (name) t.name = name;
    if (description) t.description = description;
    if (r.type !== undefined) {
      if (typeof r.type === "string" && r.type !== "none" && (ROOM_TYPES as readonly string[]).includes(r.type) && level.rooms[id].type === "none") t.type = r.type as RoomType;
      else warnings.push(`room ${id}: type ${String(r.type).slice(0, 30)} not applied`);
    }
    if (t.name !== undefined || t.description !== undefined || t.type !== undefined) roomText.push(t);
  }

  // Additions.
  const ctx: RecipeCtx = { level, project, slots: { roomId: 0, floor: [], center: [], corner: [], wall: [], doorway: [] }, taken: takenCells(level), rng: seededRng(seed), avoid: request.theme.avoid };
  let budget = request.limits.max_placements;
  const singles = new Set(project.items.filter((d) => SINGLE_ITEMS.includes(d.kind)).map((d) => d.id));
  /** The keys and treasures added so far. */
  const given = new Set<string>();
  const large = budget > LARGE_PLACEMENTS;
  const spreaders = new Map<number, ReturnType<typeof areaSpreader>>();
  const palette = levelPalette(level);
  const addRow = (roomId: number, label: string, p: Placement) =>
    rows.push({ key: `d${rows.length}`, roomId, label, objects: p.objects.map((o) => outlineRule(o, project.items, palette)), links: p.links, checked: true });

  raw.additions.forEach((a: unknown, i: number) => {
    const warn = (reason: string) => warnings.push(`addition ${i + 1}: ${reason}`);
    if (!isPlainObject(a) || !Number.isInteger(a.room) || !sentRooms.has(a.room as number) || !hasRoom(level, a.room as number)) return warn("unknown room");
    const room = a.room as number;
    const kind = typeof a.kind === "string" && (ADDITION_KINDS as readonly string[]).includes(a.kind) ? (a.kind as AdditionKind) : null;
    if (!kind) return warn("unknown kind");
    const id = typeof a.id === "string" ? a.id : "";
    if (!catalogIds[kind].has(id)) return warn("not in the catalogue");

    let h: Hint | null = null;
    if (a.hint !== undefined && a.hint !== null) {
      h = parseHint(a.hint);
      const listed = typeof a.hint === "string" && sentRooms.get(room)!.hints.includes(a.hint);
      if (!h || !listed || (h.near !== undefined && !objectIds.has(h.near))) {
        warn(`hint ${String(a.hint).slice(0, 40)} isn't valid there; used the default`);
        h = null;
      } else if (h.kind === "doorway" && kind !== "recipe") {
        warn("a doorway would be blocked; used the default");
        h = null;
      }
    }

    const itemKind = kind === "item" ? project.items.find((d) => d.id === id)?.kind ?? "" : "";
    const plentiful = large && h?.near === undefined && (kind !== "item" || PLENTIFUL_ITEMS.includes(itemKind));
    const count = kind === "recipe" ? 1 : clamp(SINGLE_ITEMS.includes(itemKind) ? 1 : toInt(a.count) || 1, 1, plentiful ? MAX_LARGE_COUNT : MAX_COUNT);
    const strength = clampStrength(toInt(a.strength) || 2);
    const name = kind === "decoration" ? cut(a.name, 40) : "";
    if (typeof a.name === "string" && existingNames.has(a.name.trim().toLowerCase()) && a.name.trim() !== "") {
      return warn(`would duplicate an existing ${a.name.trim().slice(0, 40)}`);
    }
    if (kind === "item" && given.has(id)) return warn("already added; a key or a treasure is added once");
    if (budget <= 0) return warn("over the placement limit");
    const n = Math.min(count, budget);
    ctx.slots = roomSlots(level, room);
    if (!spreaders.has(room)) spreaders.set(room, areaSpreader(ctx, room));
    const spread = spreaders.get(room) ?? null;
    const failed = (error: string) => warnings.push(`addition ${i + 1} (${id}): ${error}`);
    let placed = 0;

    if (kind === "recipe") {
      const def = recipeById(id)!;
      // One trap to an area where the room has several; near a named object or on a doorway it goes where it was put.
      const all = ctx.slots;
      const steered = (h?.kind ?? def.defaultHint) === "doorway" || h?.near !== undefined;
      if (spread && !steered) ctx.slots = spread.narrow("recipe");
      let r = resolveRecipe(ctx, id, h, strength);
      ctx.slots = all;
      if ("error" in r && spread && !steered) r = resolveRecipe(ctx, id, h, strength);
      if ("error" in r) failed(r.error);
      else { addRow(room, `${def.label} (strength ${strength})`, r); placed++; }
    } else if (kind === "item") {
      const def = project.items.find((d) => d.id === id);
      const note = cut(a.note, OBJECT_TEXT);
      for (let k = 0; k < n; k++) {
        const hint = h ?? DEFAULT_HINT.item;
        const spot = hint.near !== undefined ? null
          : spread?.pick(id, hint.kind, false) ?? (hint.kind !== "center" ? placeByHint(ctx, id, hint.kind, false) : null);
        const cell = spot ?? pickFree(ctx.slots.center, hintPoint(level, ctx.slots, hint), ctx.taken, level.width, ctx.rng);
        if (!cell || !isOpen(level, cell.x, cell.z)) { failed("no free cell in this room"); break; }
        ctx.taken.add(cell.z * level.width + cell.x);
        const o: PlacedObject = { id: newId("obj"), kind: "item", x: cell.x, z: cell.z, facing: 0, props: { ...itemObjectProps(project, id), ...(note ? { notes: note } : {}) } };
        addRow(room, def?.name || id, { objects: [o], links: [], cells: [cell.z * level.width + cell.x] });
        if (singles.has(id)) given.add(id);
        placed++;
      }
    } else {
      const extra: Record<string, unknown> = {};
      const note = cut(a.note, OBJECT_TEXT);
      if (note) extra.notes = note;
      if (kind === "decoration" && name) extra.name = name;
      if (kind === "loot") extra.itemIds = (Array.isArray(a.items) ? a.items : []).filter((x): x is string => typeof x === "string" && catalogIds.item.has(x)).slice(0, 3);
      for (let k = 0; k < n; k++) {
        const holds = k < COPIES_WITH_ITEMS && Array.isArray(extra.itemIds) ? (extra.itemIds as string[]).filter((x, j, all) => !singles.has(x) || (!given.has(x) && all.indexOf(x) === j)) : [];
        const props = kind === "loot" ? { ...extra, itemIds: holds } : extra;
        // Monsters keep away from each other whatever their type; other things only from their own.
        const group = kind === "monster" ? "monster" : id;
        const r = placeSimple(ctx, kind, id, h, props, spread ? (where, blocks) => spread.pick(group, where, blocks) : undefined);
        if ("error" in r) { failed(r.error); break; }
        for (const x of holds) if (singles.has(x)) given.add(x);
        addRow(room, name ? `${id} "${name}"` : id, r);
        placed++;
      }
    }
    budget -= placed;
  });

  return proposal(typeof raw.notes === "string" ? raw.notes.slice(0, 1000) : "");
}

/**
 * Fit the shipped sample plan to any level: sample rooms 1, 2, 3… become the request's rooms in order (entries for
 * missing rooms are dropped), `near:@n` becomes the n-th context object (or is removed), and room text survives only
 * for text-editable rooms. The result still goes through parseDecoratePlan.
 */
export function remapSampleReply(sample: unknown, request: DecorateRequest): unknown {
  if (!isPlainObject(sample)) return sample;
  const plan = structuredClone(sample);
  const rooms = request.level.rooms;
  const roomFor = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= rooms.length ? rooms[(v as number) - 1] : null);
  if (Array.isArray(plan.rooms)) {
    plan.rooms = plan.rooms.flatMap((r: unknown) => {
      if (!isPlainObject(r)) return [];
      const target = roomFor(r.id);
      return target && target.text_editable ? [{ ...r, id: target.id }] : [];
    });
  }
  if (Array.isArray(plan.additions)) {
    plan.additions = plan.additions.flatMap((a: unknown) => {
      if (!isPlainObject(a)) return [];
      const target = roomFor(a.room);
      if (!target) return [];
      const out: Record<string, unknown> = { ...a, room: target.id };
      const m = typeof a.hint === "string" ? /^near:@(\d+)$/.exec(a.hint) : null;
      if (m) {
        const obj = request.level.objects[Number(m[1]) - 1];
        if (obj) out.hint = `near:${obj.id}`;
        else delete out.hint;
      }
      return [out];
    });
  }
  return plan;
}

