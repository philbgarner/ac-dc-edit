// The Furnish session: per room, every version tried so far (ideas, changes, swaps, edits, rearrangements), what
// is locked and which version is on show, plus what to ask barrow next and the proposal the map draws as ghosts.
// Editor-only and never saved. Every function returns a new session (or the same one when nothing changed).
import type { Level, Project } from "../model/types";
import { newId } from "../model/ops";
import type { Density } from "./briefFit";
import { chooseRoles, conceptFor, roleIn, ROLE_IDS, type RoleId } from "./concepts";
import { MAX_COUNT, MAX_NAME, MAX_REJECT, MAX_THEME, furnishRows, type FillItem, type FurnishAsk, type FurnishReply } from "./furnish";
import { occupancyOf, occupy } from "./occupancy";
import type { PlacedSpot } from "./placer";
import type { Proposal } from "./proposal";

export const MAX_VERSIONS = 20;
const MAX_SHOWN = 300;

/** `changes`: the words of every Change that led to this version, oldest first. */
export interface FurnishVersion { id: string; items: FillItem[]; placeSeed: number; people: string; materials: string; changes: string[]; from: "idea" | "change" | "edit" | "swap" | "arrange" }
/** `ideas` holds version ids; `current` indexes `versions` (-1: none yet); `theme` is what the latest idea was asked with. */
export interface RoomDraft { roomId: number; versions: FurnishVersion[]; ideas: string[]; current: number; roleSeed: number; warnings: string[]; applied: boolean; theme: string; /** Its room is deleted or walled up; an undo brings both back. */ gone?: boolean }
/** `id` tells a reply whether its session is still the open one. */
export interface FurnishSession { id: string; levelId: string; theme: string; avoid: string[]; density: Density; rooms: Record<number, RoomDraft>; activeRoomId: number; seed: number; spriteNames: readonly string[]; shown: string[] }

const own = <T>(rec: Record<number, T>, id: number): T | undefined => (Object.prototype.hasOwnProperty.call(rec, id) ? rec[id] : undefined);

/** Open cells per room id. */
export function roomCellCounts(level: Level): Map<number, number> {
  const counts = new Map<number, number>();
  const { roomId, solid } = level.cells;
  for (let i = 0; i < roomId.length; i++) if (roomId[i] && !solid[i]) counts.set(roomId[i], (counts.get(roomId[i]) ?? 0) + 1);
  return counts;
}

export function newSession(level: Level, theme: string, seed: number, spriteNames: readonly string[], roomIds?: number[]): FurnishSession {
  const counts = roomCellCounts(level);
  const ids = Object.values(level.rooms)
    .filter((r) => (counts.get(r.id) ?? 0) > 0 && (roomIds ? roomIds.includes(r.id) : r.type !== "corridor"))
    .map((r) => r.id)
    .sort((a, b) => a - b);
  const rooms: Record<number, RoomDraft> = {};
  for (const id of ids) rooms[id] = { roomId: id, versions: [], ideas: [], current: -1, roleSeed: seed + id * 7919, warnings: [], applied: false, theme: "" };
  return { id: newId("furnish"), levelId: level.id, theme, avoid: [], density: "moderate", rooms, activeRoomId: ids[0] ?? 0, seed, spriteNames, shown: [] };
}

export const draftOf = (s: FurnishSession, roomId: number): RoomDraft | undefined => own(s.rooms, roomId);
export function currentVersion(d: RoomDraft | undefined): FurnishVersion | undefined {
  return d && d.current >= 0 ? d.versions[d.current] : undefined;
}
/** The session's rooms that are on the level, in id order. */
export const draftsOf = (s: FurnishSession): RoomDraft[] => Object.values(s.rooms).filter((d) => !d.gone).sort((a, b) => a.roomId - b.roomId);
/** Has the room a version on show as ghosts? */
export const isPending = (d: RoomDraft): boolean => !d.applied && currentVersion(d) !== undefined;

const withDraft = (s: FurnishSession, d: RoomDraft): FurnishSession => ({ ...s, rooms: { ...s.rooms, [d.roomId]: d } });

function update(s: FurnishSession, roomId: number, change: (d: RoomDraft) => RoomDraft): FurnishSession {
  const d = draftOf(s, roomId);
  if (!d) return s;
  const next = change(d);
  return next === d ? s : withDraft(s, next);
}

/** Append a version. The oldest one that isn't an idea makes room (else the oldest idea), never the one on show. */
function append(d: RoomDraft, v: FurnishVersion, select: boolean): RoomDraft {
  let versions = [...d.versions, v];
  let ideas = v.from === "idea" ? [...d.ideas, v.id] : d.ideas;
  const keep = select ? v.id : currentVersion(d)?.id;
  while (versions.length > MAX_VERSIONS) {
    const free = versions.filter((o) => o.id !== keep && o.id !== v.id);
    const drop = free.find((o) => !ideas.includes(o.id)) ?? free[0];
    versions = versions.filter((o) => o !== drop);
    ideas = ideas.filter((id) => id !== drop.id);
  }
  return { ...d, versions, ideas, current: versions.findIndex((o) => o.id === keep), applied: select ? false : d.applied };
}

const copyItems = (items: readonly FillItem[]) => items.map((i) => ({ ...i }));
const inRoleOrder = (items: FillItem[]) => [...items].sort((a, b) => ROLE_IDS.indexOf(a.role) - ROLE_IDS.indexOf(b.role));

const kindOfPlace = (f: FillItem["form"]) => (f === "rug" || f === "hanging" ? f : "standing");
const without = ({ at: _at, ...i }: FillItem): FillItem => i;
/** `next` where `old` stood, when it stands, lies or hangs the same way. */
const inPlaceOf = (old: FillItem, next: FillItem): FillItem =>
  old.at && kindOfPlace(old.form) === kindOfPlace(next.form) ? { ...without(next), at: old.at } : without(next);

/** Locked items on show; none once applied, because they are on the map then. */
function lockedItems(d: RoomDraft): FillItem[] {
  return d.applied ? [] : (currentVersion(d)?.items ?? []).filter((i) => i.locked);
}

/** Add a version at the end and show it (`show` false: it only waits under ▶). */
export function addVersion(s: FurnishSession, roomId: number, v: Omit<FurnishVersion, "id">, show = true): FurnishSession {
  return update(s, roomId, (d) => append(d, { ...v, id: newId("ver") }, show));
}

/** Add an idea: the locked items plus the new ones. It is shown at once only when nothing else is on show. */
export function addIdea(s: FurnishSession, roomId: number, reply: FurnishReply): FurnishSession {
  return update(s, roomId, (d) => {
    const locked = lockedItems(d);
    const fresh = reply.items.filter((i) => !locked.some((k) => k.role === i.role || k.name === i.name));
    const items = inRoleOrder([...copyItems(locked), ...fresh]);
    const placeSeed = d.roleSeed + d.ideas.length;
    const v: FurnishVersion = { id: newId("ver"), items, placeSeed, people: reply.people, materials: reply.materials, changes: [], from: "idea" };
    return { ...append(d, v, !isPending(d)), warnings: reply.warnings, theme: s.theme };
  });
}

/** Small edits collect in one "edit" version instead of piling up. */
function edited(d: RoomDraft, items: FillItem[]): RoomDraft {
  const v = currentVersion(d)!;
  if (v.from !== "edit") return append(d, { ...v, id: newId("ver"), items, from: "edit" }, true);
  return { ...d, versions: d.versions.map((o) => (o === v ? { ...v, items } : o)) };
}

/** Change an item of the version on show. Lock, checkbox and look changes stay in that version; the rest are edits. */
export function setItem(s: FurnishSession, roomId: number, itemId: string, patch: Partial<Pick<FillItem, "count" | "name" | "locked" | "on" | "stripped">>): FurnishSession {
  return update(s, roomId, (d) => {
    const v = currentVersion(d);
    const old = v?.items.find((i) => i.id === itemId);
    if (!v || !old) return d;
    const next = { ...old, ...patch };
    next.name = next.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || old.name;
    next.count = Math.min(MAX_COUNT, Math.max(1, Math.trunc(Number.isFinite(next.count) ? next.count : old.count)));
    const items = v.items.map((i) => (i === old ? next : i));
    if (next.name !== old.name || next.count !== old.count) return edited(d, items);
    if (next.locked === old.locked && next.on === old.on && !!next.stripped === !!old.stripped) return d;
    return { ...d, versions: d.versions.map((o) => (o === v ? { ...v, items } : o)) };
  });
}

/** Take an item out, as a new version (stepping back brings it back). */
export function removeItem(s: FurnishSession, roomId: number, itemId: string): FurnishSession {
  const v = currentVersion(draftOf(s, roomId));
  if (!v?.items.some((i) => i.id === itemId)) return s;
  return addVersion(s, roomId, { ...v, items: v.items.filter((i) => i.id !== itemId), from: "edit" });
}

/** Add barrow's item for a role to the version on show; nothing when that role is filled by now. */
export function addRole(s: FurnishSession, roomId: number, reply: FurnishReply): FurnishSession {
  const v = currentVersion(draftOf(s, roomId));
  const item = reply.items[0];
  if (!v || !item || v.items.some((i) => i.role === item.role)) return s;
  return addVersion(s, roomId, { ...v, items: inRoleOrder([...v.items, item]), from: "edit" });
}

/** Same objects, new places, except the locked ones. */
export function rearrange(s: FurnishSession, roomId: number): FurnishSession {
  const v = currentVersion(draftOf(s, roomId));
  return v ? addVersion(s, roomId, { ...v, items: v.items.map((i) => (i.locked ? i : without(i))), placeSeed: v.placeSeed + 101, from: "arrange" }) : s;
}

/**
 * The version a late reply builds on: the one on show when it still holds the item(s) asked about, else the
 * version that was on show when asking, if it is still kept. In that second case the user has moved on, so the
 * result is added without taking over the view.
 */
function baseVersion(d: RoomDraft, askedVersionId: string, itemIds: readonly string[]): FurnishVersion | undefined {
  const v = currentVersion(d);
  if (v && itemIds.some((id) => v.items.some((i) => i.id === id))) return v;
  return d.versions.find((o) => o.id === askedVersionId);
}

/**
 * Put the reply's objects in the asked, unlocked items' places. Everything else, and roles the reply missed,
 * stays. The same session when that replaces nothing.
 */
export function applyChange(s: FurnishSession, roomId: number, askedVersionId: string, asked: readonly FillItem[], change: string, reply: FurnishReply): FurnishSession {
  const d = draftOf(s, roomId);
  const base = d && baseVersion(d, askedVersionId, asked.map((i) => i.id));
  if (!base) return s;
  const ids = new Set(asked.map((i) => i.id));
  const items = base.items.map((i) => {
    const n = ids.has(i.id) && !i.locked && i.on ? reply.items.find((r) => r.role === i.role) : undefined;
    return n ? inPlaceOf(i, n) : i;
  });
  if (items.every((i, k) => i === base.items[k])) return s;
  const v = { items: copyItems(items), changes: [...base.changes, change], placeSeed: base.placeSeed, people: reply.people || base.people, materials: reply.materials || base.materials, from: "change" as const };
  const next = addVersion(s, roomId, v, currentVersion(d) === base);
  return update(next, roomId, (o) => ({ ...o, warnings: reply.warnings }));
}

/** Swap one item for the reply's: it keeps its id, count and place in the list. Nothing when it's gone or locked by now. */
export function applySwap(s: FurnishSession, roomId: number, askedVersionId: string, itemId: string, reply: FurnishReply): FurnishSession {
  const d = draftOf(s, roomId);
  const base = d && baseVersion(d, askedVersionId, [itemId]);
  const old = base?.items.find((i) => i.id === itemId);
  const fresh = reply.items[0];
  if (!base || !old || !fresh || old.locked) return s;
  const items = base.items.map((i) => (i === old ? inPlaceOf(i, { ...i, form: fresh.form, name: fresh.name, on: true, colour: fresh.colour, effects: fresh.effects, stripped: false }) : i));
  return addVersion(s, roomId, { ...base, items, from: "swap" }, currentVersion(d) === base);
}

const select = (d: RoomDraft, index: number): RoomDraft =>
  index < 0 || index >= d.versions.length || (index === d.current && !d.applied) ? d : { ...d, current: index, applied: false };

/** Show the version before (-1), after (1), or the same one again (0) as ghosts, also for an applied room. */
export function stepVersion(s: FurnishSession, roomId: number, dir: -1 | 0 | 1): FurnishSession {
  return update(s, roomId, (d) => select(d, d.current + dir));
}

/** Show the n-th idea (from 0). */
export function pickIdea(s: FurnishSession, roomId: number, n: number): FurnishSession {
  return update(s, roomId, (d) => select(d, d.versions.findIndex((v) => v.id === d.ideas[n])));
}

/** These rooms are on the map now: their versions are kept but no longer drawn. */
export function markApplied(s: FurnishSession, roomIds: readonly number[]): FurnishSession {
  return roomIds.reduce((n, id) => update(n, id, (d) => (d.applied ? d : { ...d, applied: true })), s);
}

export function addShown(s: FurnishSession, texts: readonly string[]): FurnishSession {
  const fresh = texts.filter((t, i) => !s.shown.includes(t) && texts.indexOf(t) === i);
  return fresh.length ? { ...s, shown: [...s.shown, ...fresh].slice(-MAX_SHOWN) } : s;
}

/** Hide rooms that were deleted or have no open cells left, and show them again when they are back. */
export function syncRooms(s: FurnishSession, level: Level): FurnishSession {
  const counts = roomCellCounts(level);
  let next = s;
  for (const d of Object.values(s.rooms)) {
    const gone = !own(level.rooms, d.roomId) || !counts.get(d.roomId);
    if (gone !== !!d.gone) next = withDraft(next, { ...d, gone });
  }
  const here = draftsOf(next);
  if (here.some((d) => d.roomId === next.activeRoomId)) return next;
  const activeRoomId = here[0]?.roomId ?? 0;
  return activeRoomId === next.activeRoomId ? next : { ...next, activeRoomId };
}

// ── What to ask barrow ───────────────────────────────────────────────────────

const conceptOf = (level: Level, roomId: number) => conceptFor(own(level.rooms, roomId) ?? { type: "none", name: "" });

/** Names from these versions, newest first, without repeats or the ones in `except`. */
function namesIn(versions: readonly FurnishVersion[], except: readonly string[], role?: RoleId): string[] {
  const out = new Set<string>();
  for (const v of [...versions].reverse()) for (const i of v.items) if ((!role || i.role === role) && !except.includes(i.name)) out.add(i.name);
  return [...out].slice(0, MAX_REJECT);
}

const askBase = (s: FurnishSession, roomId: number, n: number) => ({ theme: s.theme, avoid: [...s.avoid], seed: s.seed + roomId * 100 + n, model: "" });

/** A new idea: fresh objects for the roles no locked item holds. `roles` is empty when everything is locked. */
export function askForIdea(s: FurnishSession, level: Level, roomId: number, nth: number): FurnishAsk {
  const d = draftOf(s, roomId);
  const keep = d ? lockedItems(d) : [];
  const roles = chooseRoles(conceptOf(level, roomId), roomCellCounts(level).get(roomId) ?? 0, s.density, (d?.roleSeed ?? s.seed) + nth)
    .filter((r) => !keep.some((k) => k.role === r.id));
  const ideas = d ? d.versions.filter((v) => d.ideas.includes(v.id)) : [];
  return { ...askBase(s, roomId, nth), roles, keep, reject: namesIn(ideas, keep.map((k) => k.name)) };
}

/** The theme with this room's changes; the oldest changes go first when it gets too long. */
function themeWith(s: FurnishSession, changes: readonly string[]): string {
  for (let from = 0; from < changes.length; from++) {
    const text = `${s.theme}. This room: ${changes.slice(from).join("; ")}`;
    if (text.length <= MAX_THEME) return text;
  }
  // Even the newest one alone is too much: shorten the theme, not the change.
  const last = changes.length ? `. This room: ${changes[changes.length - 1]}` : "";
  return s.theme.slice(0, Math.max(0, MAX_THEME - last.length)) + last.slice(0, MAX_THEME);
}

/** The items a Change may replace: not the locked ones, nor the ones that are switched off. */
export const unlockedItems = (d: RoomDraft | undefined): FillItem[] => (currentVersion(d)?.items ?? []).filter((i) => !i.locked && i.on);

/**
 * New objects for the unlocked items' roles, with the words added to the theme and the present names turned down.
 * (Sending barrow the current list with the change made the 7B copy the list back.)
 */
export function askForChange(s: FurnishSession, level: Level, roomId: number, change: string): FurnishAsk {
  const d = draftOf(s, roomId);
  const v = currentVersion(d);
  const old = unlockedItems(d);
  const concept = conceptOf(level, roomId);
  return {
    ...askBase(s, roomId, 40 + (d?.versions.length ?? 0)), theme: themeWith(s, [...(v?.changes ?? []), change]),
    roles: old.map((i) => roleIn(concept, i.role)), keep: (v?.items ?? []).filter((i) => i.locked), reject: old.map((i) => i.name),
  };
}

/** Something else for one item's role. */
export function askForSwap(s: FurnishSession, level: Level, roomId: number, itemId: string): FurnishAsk {
  const d = draftOf(s, roomId);
  const items = currentVersion(d)?.items ?? [];
  const item = items.find((i) => i.id === itemId);
  const keep = items.filter((i) => i.id !== itemId);
  const base = { ...askBase(s, roomId, 60 + (d?.versions.length ?? 0)), theme: themeWith(s, currentVersion(d)?.changes ?? []) };
  if (!d || !item) return { ...base, roles: [], keep, reject: [] };
  const reject = [item.name, ...namesIn(d.versions, [item.name, ...keep.map((k) => k.name)], item.role)].slice(0, MAX_REJECT);
  return { ...base, roles: [roleIn(conceptOf(level, roomId), item.role)], keep, reject };
}

/** One object for a role the version on show doesn't have. */
export function askForRole(s: FurnishSession, level: Level, roomId: number, role: RoleId): FurnishAsk {
  const d = draftOf(s, roomId);
  const keep = currentVersion(d)?.items ?? [];
  const base = { ...askBase(s, roomId, 80 + (d?.versions.length ?? 0)), theme: themeWith(s, currentVersion(d)?.changes ?? []) };
  const roles = keep.some((k) => k.role === role) ? [] : [roleIn(conceptOf(level, roomId), role)];
  return { ...base, roles, keep, reject: namesIn(d?.versions ?? [], keep.map((k) => k.name), role) };
}

// ── Ghosts ───────────────────────────────────────────────────────────────────

/** The versions on show, placed on the level as it is now. Object ids are new each time, so a version can be applied again. */
export function sessionProposal(s: FurnishSession, level: Level, project: Project): Proposal {
  const p: Proposal = { levelId: s.levelId, source: "furnish", title: `Furnish ${level.name}`, notes: "", rows: [], roomText: [], warnings: [] };
  const drafts = draftsOf(s).filter(isPending);
  if (!drafts.length) return p;
  const occ = occupancyOf(level);
  const warnings = new Set<string>();
  for (const d of drafts) {
    const v = currentVersion(d)!;
    const r = furnishRows(level, project, d.roomId, conceptOf(level, d.roomId), v.items, { seed: v.placeSeed, density: s.density, spriteNames: s.spriteNames, occ });
    for (const row of r.rows) {
      for (const o of row.objects) occupy(occ, level, o);
      p.rows.push({ ...row, key: `${d.roomId}:${row.key}` });
    }
    for (const w of r.warnings) warnings.add(`${own(level.rooms, d.roomId)?.name ?? `Room ${d.roomId}`}: ${w}`);
  }
  p.warnings = [...warnings];
  return p;
}

/**
 * Remember where the proposal put the objects on show, so locking, hiding or editing one, or adding another,
 * leaves the rest where they are. The same session when there is nothing new to remember.
 */
export function keepPlaces(s: FurnishSession, p: Proposal): FurnishSession {
  const rows = new Map(p.rows.map((r) => [r.key, r.objects]));
  let next = s;
  for (const d of draftsOf(s).filter(isPending)) {
    const v = currentVersion(d)!;
    let added = false;
    const items = v.items.map((i) => {
      const at = (rows.get(`${d.roomId}:${i.id}`) ?? []).map((o) => ({ x: o.x, z: o.z, facing: o.facing ?? 0 }) as PlacedSpot);
      // A piece the map pushed aside keeps its old place in mind, so an undo puts it back.
      if (at.length <= (i.at?.length ?? 0)) return i;
      added = true;
      return { ...i, at };
    });
    if (added) next = withDraft(next, { ...d, versions: d.versions.map((o) => (o === v ? { ...v, items } : o)) });
  }
  return next;
}
