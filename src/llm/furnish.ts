// Furnish: builds barrow's /v1/level/furnish request for one room, checks the reply again (untrusted model
// output) into fill items, and turns items into proposal rows of placed decorations. Pure apart from newId.
import type { Level, PlacedObject, Project } from "../model/types";
import { newId, roomCells } from "../model/ops";
import { cleanItemLook } from "../model/items";
import { effectsOf, hasEffects } from "../model/spriteEffects";
import { levelPalette } from "../palette";
import { defaultProps, paramsFor } from "../traps/registry";
import type { FurnishRequest, FurnishRequestItem } from "./barrowClient";
import type { Density } from "./briefFit";
import { avoidTerms, isAvoided, propsForNew } from "./catalogue";
import { MAX_ROLES, roleIn, solidBudget, type Concept, type Form, type RoleDef, type RoleId } from "./concepts";
import { objectRoom } from "./decorate";
import { spriteFor } from "./furnishSprites";
import { MAX_LIVELY, capLively, lookForSprite, outlineRule, parseColour, parseEffects, type LivelyEffect, type LookWords } from "./look";
import type { Occupancy } from "./occupancy";
import { placeItems, type PlaceItem, type PlacedSpot } from "./placer";
import type { ProposalRow } from "./proposal";

export const MAX_NAME = 40;
export const MAX_COUNT = 6;
export const MAX_THEME = 400;
export const MAX_CHANGE = 200;
export const MAX_REJECT = 30;
const MAX_AVOID = 20;
const MAX_ITEMS = 12;
const MAX_PRESENT = 20;

export interface FillItem { id: string; role: RoleId; form: Form; name: string; count: number; locked: boolean; on: boolean; /** Where its copies stand on the map, once shown. */ at?: PlacedSpot[]; /** barrow's words for its look, matched to the palette when drawn. */ colour?: string; effects?: LivelyEffect[]; /** The user took its look away. */ stripped?: boolean }
export interface FurnishAsk { theme: string; avoid: string[]; roles: RoleDef[]; keep: FillItem[]; reject: string[]; current?: FillItem[]; change?: string; seed: number; model: string }
export interface FurnishReply { items: FillItem[]; people: string; materials: string; warnings: string[] }

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

/** The distinct names (or types) of the decorations and loot in the room. */
export function presentNames(level: Level, roomId: number): string[] {
  const out = new Set<string>();
  for (const o of level.objects) {
    if ((o.kind !== "decoration" && o.kind !== "loot") || objectRoom(level, o) !== roomId) continue;
    const name = text(o.props.name, MAX_NAME) || text(o.props.type, MAX_NAME);
    if (name) out.add(name);
  }
  return [...out].slice(0, MAX_PRESENT);
}

export function buildFurnishRequest(level: Level, roomId: number, concept: Concept, ask: FurnishAsk): FurnishRequest {
  const cells = roomCells(level, roomId);
  const span = (list: number[]) => (list.length ? list.reduce((a, b) => Math.max(a, b)) - list.reduce((a, b) => Math.min(a, b)) + 1 : 1);
  const room = Object.prototype.hasOwnProperty.call(level.rooms, roomId) ? level.rooms[roomId] : undefined;
  const items = (list: readonly FillItem[], counts: boolean): FurnishRequestItem[] =>
    list.slice(0, MAX_ITEMS).map((i) => ({ role: i.role, name: i.name.slice(0, MAX_NAME), ...(counts ? { count: i.count } : {}) }));
  return {
    seed: Math.max(0, Math.trunc(ask.seed)) % 0x100000000,
    ...(ask.model ? { model: ask.model } : {}),
    options: { temperature: 0.7, max_tokens: 600, think: false },
    theme: text(ask.theme, MAX_THEME),
    avoid: ask.avoid.slice(0, MAX_AVOID).map((a) => text(a, MAX_NAME)).filter((a) => a !== ""),
    room: {
      id: roomId, name: text(room?.name, MAX_NAME), concept: text(concept.label, MAX_NAME), description: text(room?.description, 240),
      width: span(cells.map((c) => c.x)), depth: span(cells.map((c) => c.z)), cells: cells.length,
    },
    roles: ask.roles.slice(0, MAX_ROLES).map((r) => ({ id: r.id, ask: r.ask, forms: [...r.forms], max: r.max })),
    keep: items(ask.keep, false),
    present: presentNames(level, roomId),
    reject: ask.reject.slice(0, MAX_REJECT).map((n) => n.slice(0, MAX_NAME)),
    ...(ask.current ? { current: items(ask.current, true) } : {}),
    ...(ask.change ? { change: text(ask.change, MAX_CHANGE) } : {}),
  };
}

/** Shapes that say nothing as a name ("bed" or "table" does; barrow has the same list). */
const VAGUE = new Set(["container", "fire", "hanging", "heap", "machine", "plant", "remains", "seat", "tool", "vessel"]);

/** Lower case, one space between words, no leading article. */
const cleanName = (v: unknown): string => (typeof v === "string" ? v.toLowerCase().replace(/\s+/g, " ").trim().replace(/^(an?|the) /, "") : "");

/** Check barrow's plan against the request it answered: at most one good item per asked role. */
export function parseFurnishReply(raw: unknown, req: FurnishRequest): FurnishReply {
  const warnings: string[] = [];
  const items: FillItem[] = [];
  const reply = isPlainObject(raw) ? raw : {};
  const out = { items, people: text(reply.people, 160), materials: text(reply.materials, 120), warnings };
  if (!Array.isArray(reply.fill)) {
    warnings.push("barrow's plan had no objects");
    return out;
  }
  const roles = new Map(req.roles.map((r) => [r.id, r]));
  const terms = avoidTerms(req.avoid);
  const used = new Set([...req.keep.map((k) => k.name), ...req.reject, ...req.present].map(cleanName));
  const seen = new Set<string>();
  reply.fill.slice(0, 40).forEach((entry: unknown, i) => {
    const warn = (reason: string) => warnings.push(`object ${i + 1}: ${reason}`);
    if (!isPlainObject(entry)) return warn("not an object");
    const role = typeof entry.role === "string" ? roles.get(entry.role) : undefined;
    if (!role) return warn("unknown role");
    if (seen.has(role.id)) return warn(`a second object for ${role.id}`);
    const name = cleanName(entry.name);
    if (!name || name.length > MAX_NAME) return warn("no usable name");
    if (name === role.id || VAGUE.has(name)) return warn(`"${name}" doesn't name an object`);
    if (typeof entry.form !== "string" || !role.forms.includes(entry.form)) return warn(`${name}: the wrong shape for ${role.id}`);
    if (isAvoided([name], terms)) return warn(`${name}: on the avoid list`);
    if (used.has(name)) return warn(`${name}: already used or turned down`);
    seen.add(role.id);
    used.add(name);
    const count = typeof entry.count === "number" && Number.isFinite(entry.count) ? Math.trunc(entry.count) : 1;
    const colour = parseColour(entry.colour), effects = parseEffects(entry.effects);
    items.push({
      ...(colour ? { colour } : {}), ...(effects.length ? { effects } : {}),
      id: newId("fill"), role: role.id as RoleId, form: entry.form as Form, name,
      count: Math.min(role.max, MAX_COUNT, Math.max(1, count)), locked: false, on: true,
    });
  });
  return out;
}

const takesFloor = (form: Form) => form !== "rug" && form !== "hanging";

/** `ownLook`: a project object gave the tint or effects, which then win over barrow's. */
function newDecoration(project: Project, item: FillItem, spriteNames: readonly string[]): { props: Record<string, unknown>; ownLook: boolean } {
  const look = spriteFor(item.name, item.form, project, spriteNames);
  const base = look.from === "type"
    ? propsForNew(project, "decoration", look.type)
    : { ...defaultProps(paramsFor("decoration")), type: look.type, sprite: look.sprite, ...(look.from === "object" ? look.own : undefined) };
  const ownLook = (look.from === "object" || look.from === "type") && Object.keys(cleanItemLook(base)).length > 0;
  const flat = item.form === "rug" ? { display: "floor" } : item.form === "hanging" ? { display: "wall" } : null;
  return { props: { ...base, name: item.name, ...(flat ? { ...flat, blocksMove: false, pushable: false } : {}) }, ownLook };
}

/** The props with barrow's look added; rugs and hangings are decals, which show a tint but no effects. */
function dressed(props: Record<string, unknown>, words: LookWords, palette: readonly string[]): Record<string, unknown> {
  const add = lookForSprite(words, palette, String(props.sprite));
  if (!hasEffects({ kind: "decoration", props } as PlacedObject)) delete add.effects;
  return { ...props, ...add };
}

/**
 * Place the items that are on, within the room's budget, and give each one a row. A row says in `note` why some
 * of its pieces are missing (its objects may be empty); the same notes come back as warnings.
 */
export function furnishRows(
  level: Level, project: Project, roomId: number, concept: Concept, items: readonly FillItem[],
  opts: { seed: number; density: Density; spriteNames: readonly string[]; occ: Occupancy },
): { rows: ProposalRow[]; warnings: string[] } {
  const on = items.filter((i) => i.on);
  const counts = new Map(on.map((i) => [i.id, i.count]));
  const notes = new Map<string, string>();
  const required = new Set<RoleId>(concept.roles.filter((r) => r.required).map((r) => r.role));

  // Fit the pieces that take floor space to the room: fewer copies from the last item back, then whole optional items.
  const solid = on.filter((i) => takesFloor(i.form)).reverse();
  let over = solid.reduce((n, i) => n + i.count, 0) - solidBudget(roomCells(level, roomId).length, opts.density);
  // Take one copy at a time from whatever there is most of, so a table keeps some of its chairs.
  while (over > 0) {
    const most = solid.reduce<FillItem | null>((m, i) => (counts.get(i.id)! > (m ? counts.get(m.id)! : 1) ? i : m), null);
    if (!most) break;
    counts.set(most.id, counts.get(most.id)! - 1);
    over--;
  }
  for (const i of solid) {
    const n = counts.get(i.id)!;
    if (n < i.count) notes.set(i.id, `${n} of ${i.count} used (enough for this room at ${opts.density} density)`);
  }
  for (const i of solid) {
    if (over <= 0) break;
    if (required.has(i.role) || i.locked) continue;
    counts.set(i.id, 0);
    over--;
    notes.set(i.id, `left out (the room is full at ${opts.density} density)`);
  }

  const kept = on.filter((i) => counts.get(i.id)! > 0);
  const names = new Map(kept.map((i) => [i.id, i.name]));
  const place = kept.map((i): PlaceItem => {
    const role = roleIn(concept, i.role);
    const rug = i.form === "rug", hanging = i.form === "hanging";
    const where = hanging ? "hang" : role.where === "under" && !rug ? "open" : role.where;
    const anchors = role.anchors?.flatMap((a) => kept.filter((k) => k.role === a && k.id !== i.id).map((k) => k.id));
    return {
      key: i.id, count: counts.get(i.id)!, where, blocks: !rug && !hanging,
      ...(i.at?.length ? { at: i.at } : {}),
      ...(anchors?.length ? { anchors } : {}),
      ...(role.row ? { row: true } : {}),
      ...(role.awayFromDoor ? { awayFromDoor: true } : {}),
      ...(rug && where !== "under" ? { flat: true } : {}),
    };
  });
  const result = placeItems(level, roomId, place, opts.seed, opts.occ);
  for (const u of result.unplaced) {
    const total = counts.get(u.key)!;
    // The placer names an anchor by its key; people read the object's name.
    const reason = [...names].reduce((r, [id, name]) => r.split(id).join(name), u.reason);
    const before = notes.get(u.key);
    notes.set(u.key, `${before ? `${before}; ` : ""}${u.missing} of ${total} not placed (${reason})`);
  }

  const made = new Map(on.filter((i) => result.spots.get(i.id)?.length).map((i) => [i.id, newDecoration(project, i, opts.spriteNames)]));
  // Cap the glowing and wobbling pieces: what is in the room already counts, and locked pieces go first.
  const present = new Set(level.objects
    .filter((o) => o.kind === "decoration" && objectRoom(level, o) === roomId && effectsOf(o).some((e) => e.enabled && (e.type === "glow" || e.type === "wobble")))
    .map((o) => o.props.name)).size;
  const eligible = on.filter((i) => made.get(i.id)?.ownLook === false && !i.stripped && takesFloor(i.form)).sort((a, b) => Number(b.locked) - Number(a.locked));
  const capped = new Map(capLively(eligible, Math.max(0, MAX_LIVELY - present)).map((i) => [i.id, i.effects]));
  const palette = levelPalette(level);
  const propsOf = (i: FillItem): Record<string, unknown> => {
    const m = made.get(i.id);
    if (!m) return {};
    if (i.stripped) {
      const { tint: _t, tintStrength: _s, effects: _e, ...plain } = m.props;
      return plain;
    }
    return m.ownLook ? m.props : dressed(m.props, { colour: i.colour, effects: capped.has(i.id) ? capped.get(i.id) : i.effects }, palette);
  };

  const rows = on.map((i): ProposalRow => {
    const spots = result.spots.get(i.id) ?? [];
    const props = propsOf(i);
    const objects = spots.map((s) => outlineRule({ id: newId("obj"), kind: "decoration", x: s.x, z: s.z, facing: s.facing, props: structuredClone(props) }, [], palette));
    const n = objects.length || i.count;
    const note = notes.get(i.id);
    return { key: i.id, roomId, label: n > 1 ? `${i.name} ×${n}` : i.name, objects, links: [], checked: true, ...(note ? { note } : {}) };
  });
  return { rows, warnings: on.flatMap((i) => (notes.has(i.id) ? [`${i.name}: ${notes.get(i.id)}`] : [])) };
}
