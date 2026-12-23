// Room concepts for Furnish: what a kind of room needs (roles such as "somewhere to sleep", "heat"), the shapes
// that may fill each role and where they stand. The model only names the objects; code picks the roles. Pure.
import type { Room, RoomType } from "../model/types";
import type { Density } from "./briefFit";
import { seededRng } from "./slots";
import type { Where } from "./placer";
import { UNNAMED_ROOM } from "./proposal";

export const FORMS = ["bed", "seat", "table", "shelf", "container", "vessel", "heap", "fire", "lamp", "hanging", "rug", "statue", "pillar", "coffin", "machine", "tool", "remains", "plant"] as const;
export type Form = (typeof FORMS)[number];
export type RoleId = "signature" | "rest" | "heat" | "light" | "storage" | "surface" | "seating" | "wall" | "floor" | "work" | "detail";
export interface RoleDef { id: RoleId; ask: string; forms: readonly Form[]; max: number; where: Where; anchors?: RoleId[]; row?: boolean; awayFromDoor?: boolean }
export interface ConceptRole { role: RoleId; ask?: string; forms?: readonly Form[]; required: boolean; where?: Where; row?: boolean; max?: number }
export interface Concept { id: string; label: string; roles: readonly ConceptRole[] }

/** barrow takes at most this many roles in one call. */
export const MAX_ROLES = 10;
const SMALL_ROOM_CELLS = 12;
const SMALL_ROOM_ROLES = 3;

export const DEFAULT_ROLES: Readonly<Record<RoleId, RoleDef>> = Object.freeze({
  signature: { id: "signature", ask: "the one object this kind of room cannot do without", forms: ["statue", "table", "seat", "coffin", "machine", "fire", "shelf", "container", "pillar"], max: 2, where: "center" },
  rest: { id: "rest", ask: "what someone sleeps on", forms: ["bed", "rug", "heap"], max: 6, where: "wall", row: true, awayFromDoor: true },
  heat: { id: "heat", ask: "what gives warmth: a fire or something that holds one", forms: ["fire"], max: 2, where: "wall" },
  light: { id: "light", ask: "what lights the room", forms: ["lamp", "fire"], max: 4, where: "corner" },
  storage: { id: "storage", ask: "what holds belongings or goods", forms: ["container", "shelf", "vessel", "heap"], max: 6, where: "beside", anchors: ["rest"] },
  surface: { id: "surface", ask: "a raised surface used for eating, work or display", forms: ["table"], max: 2, where: "open" },
  seating: { id: "seating", ask: "what people sit on", forms: ["seat", "rug", "heap"], max: 6, where: "around", anchors: ["surface", "heat"] },
  wall: { id: "wall", ask: "something hung flat on the wall", forms: ["hanging"], max: 3, where: "hang" },
  floor: { id: "floor", ask: "something flat that covers the floor", forms: ["rug"], max: 2, where: "under", anchors: ["surface", "rest"] },
  work: { id: "work", ask: "the main equipment for the work done here", forms: ["machine", "tool", "table", "vessel"], max: 3, where: "wall" },
  detail: { id: "detail", ask: "a small object that shows who uses this room", forms: ["vessel", "tool", "remains", "plant", "container"], max: 2, where: "beside", anchors: ["surface", "rest"] },
});
export const ROLE_IDS = Object.keys(DEFAULT_ROLES) as RoleId[];

type Extra = Omit<ConceptRole, "role" | "required">;
const need = (role: RoleId, extra: Extra = {}): ConceptRole => ({ role, required: true, ...extra });
const may = (role: RoleId, extra: Extra = {}): ConceptRole => ({ role, required: false, ...extra });

const CONCEPT_ROLES: Readonly<Record<RoomType, readonly ConceptRole[]>> = {
  bedroom: [need("rest"), need("storage"), may("light"), may("heat"), may("seating"), may("surface"), may("wall"), may("floor"), may("detail")],
  kitchen: [
    need("heat", { ask: "the fire or oven food is cooked on" }), need("work", { ask: "what food is prepared with or in" }),
    need("storage", { ask: "what holds food and drink" }), may("surface"), may("seating"), may("light"), may("wall"), may("detail"),
  ],
  library: [
    need("storage", { ask: "what holds the books or records", forms: ["shelf", "container", "vessel"], row: true, where: "wall" }),
    need("surface", { ask: "what people read or write at" }), may("seating"), may("light"),
    may("signature", { ask: "the most treasured record or object here" }), may("floor"), may("wall"), may("detail"),
  ],
  crypt: [
    need("signature", { ask: "what the most important dead person lies in", forms: ["coffin", "heap", "table"] }),
    may("storage", { ask: "what holds grave goods or remains" }), may("light"),
    may("rest", { ask: "what the lesser dead lie in", forms: ["coffin", "heap"] }), may("wall"), may("detail", { ask: "an offering left for the dead" }),
  ],
  shrine: [
    need("signature", { ask: "the thing that is worshipped here" }), need("surface", { ask: "where offerings are laid" }), need("light"),
    may("seating", { ask: "what worshippers sit or kneel on", forms: ["rug", "seat"], row: true, where: "open" }), may("wall"), may("floor"), may("detail"),
  ],
  prison: [
    need("rest"), need("signature", { ask: "what prisoners are held in or by", forms: ["machine", "container", "hanging", "tool"], where: "wall" }),
    may("seating", { ask: "what the guard sits on" }), may("light"), may("work", { ask: "what the guards use" }), may("detail", { ask: "something a prisoner left behind" }),
  ],
  treasury: [
    need("storage", { ask: "what holds the riches", forms: ["container", "shelf", "vessel"], row: true, where: "wall" }),
    need("signature", { ask: "the single most prized treasure, on display" }), may("light"), may("floor"), may("wall"), may("detail"),
  ],
  workshop: [
    need("work"), need("surface", { ask: "the bench the work is done at" }), need("storage", { ask: "what holds tools or materials" }),
    may("light"), may("seating"), may("heat"), may("detail"),
  ],
  storage: [
    need("storage", { ask: "what holds most of the goods", row: true, max: 6 }),
    may("work", { ask: "what moves, lifts or counts the goods" }), may("light"), may("detail"),
  ],
  hall: [
    need("signature", { ask: "the grandest object, where the leader or the eye goes" }), may("surface"), may("seating"), need("light"),
    may("heat"), may("wall"), may("floor"),
  ],
  cave: [
    may("rest", { ask: "what something living here lies on" }), may("heat"), need("detail", { ask: "what the cave's inhabitants left behind" }),
    may("storage"), may("light"),
  ],
  corridor: [need("light"), may("wall"), may("detail")],
  none: ROLE_IDS.map((role) => (role === "signature" ? need(role) : may(role))),
};

/** The room's concept: by its type, else a generic one labelled with the room's own name. */
export function conceptFor(room: Pick<Room, "type" | "name">): Concept {
  const type: RoomType = Object.prototype.hasOwnProperty.call(CONCEPT_ROLES, room.type) ? room.type : "none";
  const name = room.name.trim();
  const label = type !== "none" ? type : name === "" || UNNAMED_ROOM.test(name) ? "room" : name;
  return { id: type, label, roles: CONCEPT_ROLES[type] };
}

const NEEDS_ANCHOR: readonly Where[] = ["around", "beside", "under"];

/** The default role with the concept's changes. A new `where` that stands on its own drops the anchors. */
export function resolveRole(c: ConceptRole): RoleDef {
  const { anchors, ...base } = DEFAULT_ROLES[c.role];
  const where = c.where ?? base.where;
  return {
    ...base,
    where,
    ...(c.ask !== undefined ? { ask: c.ask } : {}),
    ...(c.forms ? { forms: c.forms } : {}),
    ...(c.max !== undefined ? { max: c.max } : {}),
    ...(c.row !== undefined ? { row: c.row } : {}),
    ...(anchors && NEEDS_ANCHOR.includes(where) ? { anchors } : {}),
  };
}

/** The role as this concept uses it, or the plain default for a role the concept doesn't list. */
export function roleIn(concept: Concept, id: RoleId): RoleDef {
  return resolveRole(concept.roles.find((r) => r.role === id) ?? { role: id, required: false });
}

const OPTIONAL_COUNT: Readonly<Record<Density, number>> = { sparse: 1, moderate: 3, rich: Infinity };

/** Which roles to fill: the required ones, then optional ones by density in a seeded order. In concept order. */
export function chooseRoles(concept: Concept, cells: number, density: Density, seed: number): RoleDef[] {
  const optional = concept.roles.filter((r) => !r.required);
  const rng = seededRng(seed);
  for (let i = optional.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [optional[i], optional[j]] = [optional[j], optional[i]];
  }
  const cap = cells < SMALL_ROOM_CELLS ? SMALL_ROOM_ROLES : MAX_ROLES;
  const chosen = new Set([...concept.roles.filter((r) => r.required), ...optional.slice(0, OPTIONAL_COUNT[density])].slice(0, cap));
  return concept.roles.filter((r) => chosen.has(r)).map(resolveRole);
}

const SOLID_SHARE: Readonly<Record<Density, number>> = { sparse: 0.08, moderate: 0.15, rich: 0.25 };

/** How many pieces that take floor space a room of this size gets. */
export function solidBudget(cells: number, density: Density): number {
  return Math.max(2, Math.floor(cells * SOLID_SHARE[density]));
}
