import { describe, expect, it } from "vitest";
import { createProject } from "../model/ops";
import type { Level, Project } from "../model/types";
import type { Form, RoleId } from "./concepts";
import type { FillItem, FurnishReply } from "./furnish";
import {
  MAX_VERSIONS, addIdea, addRole, addShown, addVersion, applyChange, applySwap, askForChange, askForIdea, askForRole, askForSwap, currentVersion, draftOf, draftsOf,
  isPending, keepPlaces, markApplied, newSession, pickIdea, rearrange, removeItem, sessionProposal, setItem, stepVersion, syncRooms, unlockedItems, type FurnishSession,
} from "./furnishSession";
import { twoRoomLevel } from "./testLevel";

let n = 0;
const fill = (role: RoleId, form: Form, name: string, count = 1): FillItem => ({ id: `f${n++}`, role, form, name, count, locked: false, on: true });
const reply = (...items: FillItem[]): FurnishReply => ({ items, people: "p", materials: "m", warnings: [] });
const idea = (tag: string) => reply(fill("rest", "bed", `${tag} bed`), fill("storage", "container", `${tag} chest`), fill("light", "lamp", `${tag} lamp`));

function setup(): { level: Level; project: Project; s: FurnishSession } {
  const level = twoRoomLevel();
  level.rooms[1].type = "bedroom";
  const project = createProject();
  project.levels = [level];
  return { level, project, s: newSession(level, "monks", 10, []) };
}
const cur = (s: FurnishSession, room = 1) => currentVersion(draftOf(s, room))!;
const names = (s: FurnishSession, room = 1) => cur(s, room).items.map((i) => i.name).sort();
const byRole = (s: FurnishSession, role: RoleId) => cur(s).items.find((i) => i.role === role)!;
/** Ask for a change and apply a reply to it. */
const change = (s: FurnishSession, words: string, r: FurnishReply) => applyChange(s, 1, cur(s).id, unlockedItems(draftOf(s, 1)), words, r);

describe("newSession", () => {
  it("takes the rooms with open cells, without corridors unless they are listed", () => {
    const { level, s } = setup();
    level.rooms[9] = { id: 9, name: "Empty", type: "none", color: "#000" };
    expect(Object.keys(newSession(level, "", 1, []).rooms)).toEqual(["1", "2"]);
    expect(s).toMatchObject({ activeRoomId: 1, theme: "monks", density: "moderate" });
    expect(Object.keys(newSession(level, "", 1, [], [2, 3]).rooms)).toEqual(["2", "3"]);
  });
});

describe("ideas", () => {
  it("show the first at once; later ones wait to be picked", () => {
    let { s } = setup();
    s = addIdea(addIdea(s, 1, idea("a")), 1, idea("b"));
    expect(names(s)).toContain("a bed");
    s = pickIdea(s, 1, 1);
    expect(names(s)).toContain("b bed");
    expect(pickIdea(s, 1, 7)).toBe(s);
  });
  it("keep locked items and send them as keep, not their roles", () => {
    const { level, s: s0 } = setup();
    let s = addIdea(s0, 1, idea("a"));
    s = setItem(s, 1, byRole(s, "rest").id, { locked: true });
    const ask = askForIdea(s, level, 1, 1);
    expect(ask.keep.map((i) => i.name)).toEqual(["a bed"]);
    expect(ask.roles.map((r) => r.id)).not.toContain("rest");
    expect([...ask.reject].sort()).toEqual(["a chest", "a lamp"]);
    s = pickIdea(addIdea(s, 1, idea("b")), 1, 1);
    expect(names(s)).toEqual(["a bed", "b chest", "b lamp"]);
  });
  it("build up rejected names, newest first, and new seeds", () => {
    const { level, s: s0 } = setup();
    const s = addIdea(addIdea(s0, 1, idea("a")), 1, idea("b"));
    const ask = askForIdea(s, level, 1, 2);
    expect(ask.reject.map((x) => x[0]).join("")).toBe("bbbaaa");
    expect(ask.seed).toBe(10 + 100 + 2);
    expect(askForIdea(s, level, 2, 0).reject).toEqual([]);
  });
});

describe("change", () => {
  it("asks for new objects with the words in the theme and the present names turned down", () => {
    const { level, s: s0 } = setup();
    let s = addIdea(s0, 1, idea("a"));
    s = setItem(s, 1, byRole(s, "rest").id, { locked: true });
    const ask = askForChange(s, level, 1, "poorer");
    expect(ask.theme).toBe("monks. This room: poorer");
    expect(ask.keep.map((i) => i.name)).toEqual(["a bed"]);
    expect([...ask.reject].sort()).toEqual(["a chest", "a lamp"]);
    expect(ask.roles.map((r) => r.id).sort()).toEqual(["light", "storage"]);
    expect(ask).not.toHaveProperty("current");
    expect(ask).not.toHaveProperty("change");
  });
  it("replaces by role in place and keeps locked items and roles the reply missed", () => {
    let { s } = setup();
    s = addIdea(s, 1, idea("a"));
    s = setItem(s, 1, byRole(s, "rest").id, { locked: true });
    const roles = cur(s).items.map((i) => i.role);
    s = change(s, "poorer", reply(fill("rest", "heap", "straw"), fill("storage", "container", "sack", 2)));
    expect(names(s)).toEqual(["a bed", "a lamp", "sack"]);
    expect(cur(s).items.map((i) => i.role)).toEqual(roles);
    expect(cur(s).from).toBe("change");
    expect(change(s, "older", reply())).toBe(s); // nothing filled: no version
  });
  it("stacks the changes through edits, swaps and rearranging; ideas start afresh", () => {
    const { level, s: s0 } = setup();
    let s = change(addIdea(s0, 1, idea("a")), "poorer", idea("b"));
    s = rearrange(s, 1);
    s = setItem(s, 1, byRole(s, "light").id, { count: 2 });
    s = applySwap(s, 1, cur(s).id, byRole(s, "rest").id, reply(fill("rest", "heap", "straw")));
    expect(cur(s).changes).toEqual(["poorer"]);
    expect(askForSwap(s, level, 1, byRole(s, "rest").id).theme).toBe("monks. This room: poorer");
    expect(askForChange(s, level, 1, "damaged by fire").theme).toBe("monks. This room: poorer; damaged by fire");
    s = change(s, "damaged by fire", idea("c"));
    expect(cur(s).changes).toEqual(["poorer", "damaged by fire"]);
    expect(askForIdea(s, level, 1, 1).theme).toBe("monks");
    s = pickIdea(s, 1, 0);
    expect(cur(s).changes).toEqual([]);
    expect(askForSwap(s, level, 1, byRole(s, "rest").id).theme).toBe("monks");
  });
  it("drops the oldest changes when the theme gets too long, never the newest", () => {
    const { level, s: s0 } = setup();
    let s = change(addIdea(s0, 1, idea("a")), "x".repeat(200), idea("b"));
    s = change(s, "y".repeat(150), idea("c"));
    const theme = askForChange(s, level, 1, "older").theme;
    expect(theme.length).toBeLessThanOrEqual(400);
    expect(theme.startsWith("monks. This room: ")).toBe(true);
    const longer = askForChange(s, level, 1, "z".repeat(100)).theme;
    expect(longer).toBe(`monks. This room: ${"y".repeat(150)}; ${"z".repeat(100)}`);
    const long = askForChange({ ...s, theme: "t".repeat(400) }, level, 1, "older").theme;
    expect(long).toHaveLength(400);
    expect(long.endsWith(". This room: older")).toBe(true);
  });
  it("keeps an item locked, and leaves out one removed, while barrow was thinking", () => {
    let { s } = setup();
    s = addIdea(s, 1, idea("a"));
    const asked = unlockedItems(draftOf(s, 1)), version = cur(s).id;
    s = setItem(s, 1, byRole(s, "rest").id, { locked: true });
    s = removeItem(s, 1, byRole(s, "light").id);
    s = applyChange(s, 1, version, asked, "poorer", idea("b"));
    expect(names(s)).toEqual(["a bed", "b chest"]);
  });
});

describe("swap and add role", () => {
  it("a swap keeps the id, count and order, and rejects earlier names for the role", () => {
    const { level, s: s0 } = setup();
    let s = addIdea(s0, 1, idea("a"));
    const chest = byRole(s, "storage"), at = cur(s).items.indexOf(chest);
    s = setItem(s, 1, chest.id, { count: 3 });
    const ask = askForSwap(s, level, 1, chest.id);
    expect([ask.roles.map((r) => r.id), ask.keep.map((i) => i.name).sort(), ask.reject]).toEqual([["storage"], ["a bed", "a lamp"], ["a chest"]]);
    s = applySwap(s, 1, cur(s).id, chest.id, reply(fill("storage", "shelf", "rack")));
    expect(cur(s).items[at]).toMatchObject({ id: chest.id, count: 3, form: "shelf", name: "rack" });
    expect(askForSwap(s, level, 1, chest.id).reject).toEqual(["rack", "a chest"]);
    expect(applySwap(s, 1, cur(s).id, chest.id, reply())).toBe(s); // an empty reply never loses the item
  });
  it("a late swap doesn't take over the view of another idea", () => {
    let { s } = setup();
    s = addIdea(addIdea(s, 1, idea("a")), 1, idea("b"));
    const version = cur(s).id, chest = byRole(s, "storage");
    s = pickIdea(s, 1, 1);
    s = applySwap(s, 1, version, chest.id, reply(fill("storage", "shelf", "rack")));
    expect(names(s)).toContain("b bed");
    expect(names(stepVersion(s, 1, 1))).toEqual(["a bed", "a lamp", "rack"]);
  });
  it("adds one object for a free role", () => {
    const { level, s: s0 } = setup();
    let s = addIdea(s0, 1, idea("a"));
    expect(askForRole(s, level, 1, "heat")).toMatchObject({ roles: [{ id: "heat" }], reject: [] });
    expect(askForRole(s, level, 1, "rest").roles).toEqual([]);
    s = addRole(s, 1, reply(fill("heat", "fire", "brazier")));
    expect(names(s)).toEqual(["a bed", "a chest", "a lamp", "brazier"]);
    expect(addRole(s, 1, reply(fill("heat", "fire", "oven")))).toBe(s);
  });
});

describe("versions", () => {
  it("small edits share one edit version; lock and checkbox never add one", () => {
    let { s } = setup();
    s = addIdea(s, 1, idea("a"));
    const [bed, other] = cur(s).items;
    s = setItem(s, 1, bed.id, { locked: true });
    s = setItem(s, 1, bed.id, { on: false });
    expect(draftOf(s, 1)!.versions).toHaveLength(1);
    s = setItem(s, 1, bed.id, { count: 99 });
    s = setItem(s, 1, other.id, { name: "  iron   box " });
    expect(draftOf(s, 1)!.versions.map((v) => v.from)).toEqual(["idea", "edit"]);
    expect(cur(s).items.slice(0, 2)).toMatchObject([{ count: 6, locked: true, on: false }, { name: "iron box" }]);
    expect(setItem(s, 1, other.id, { name: " " })).toBe(s);
    expect(setItem(s, 1, "gone", { count: 2 })).toBe(s);
  });
  it("rearrange only changes the layout seed", () => {
    let { s } = setup();
    s = addIdea(s, 1, idea("a"));
    const before = cur(s);
    s = rearrange(s, 1);
    expect(cur(s).items).toEqual(before.items);
    expect(cur(s).placeSeed).not.toBe(before.placeSeed);
  });
  it("adding after stepping back keeps the later versions", () => {
    let { s } = setup();
    s = rearrange(rearrange(addIdea(s, 1, idea("a")), 1), 1);
    const ids = draftOf(s, 1)!.versions.map((v) => v.id);
    s = stepVersion(stepVersion(s, 1, -1), 1, -1);
    s = removeItem(s, 1, cur(s).items[0].id);
    expect(draftOf(s, 1)!.versions.slice(0, 3).map((v) => v.id)).toEqual(ids);
    expect(draftOf(s, 1)!.current).toBe(3);
  });
  it("caps at 20, dropping the oldest that isn't an idea or on show", () => {
    let { s } = setup();
    s = addIdea(addIdea(s, 1, idea("a")), 1, idea("b"));
    const ideas = draftOf(s, 1)!.ideas;
    for (let i = 0; i < 40; i++) s = rearrange(s, 1);
    const d = draftOf(s, 1)!;
    expect(d.versions).toHaveLength(MAX_VERSIONS);
    expect(d.ideas).toEqual(ideas);
    expect(d.versions.slice(0, 2).map((v) => v.id)).toEqual(ideas);
    expect(d.current).toBe(MAX_VERSIONS - 1);
    // Only ideas: the oldest goes, but never the one on show.
    let t = setup().s;
    for (let i = 0; i < 25; i++) t = addIdea(t, 1, idea(`i${i}`));
    expect(draftOf(t, 1)!.versions).toHaveLength(MAX_VERSIONS);
    expect(names(t)).toContain("i0 bed");
  });
});

describe("applied rooms", () => {
  it("draw nothing until a version is picked, shown again or a new idea comes", () => {
    const { level, project, s: s0 } = setup();
    let s = addIdea(s0, 1, idea("a"));
    s = setItem(s, 1, byRole(s, "rest").id, { locked: true });
    s = markApplied(s, [1, 2]);
    expect(sessionProposal(s, level, project).rows).toEqual([]);
    expect(askForIdea(s, level, 1, 1).keep).toEqual([]); // the locked bed is on the map
    expect(isPending(draftOf(stepVersion(s, 1, 0), 1)!)).toBe(true);
    expect(isPending(draftOf(pickIdea(s, 1, 0), 1)!)).toBe(true);
    s = addIdea(s, 1, idea("b"));
    expect(names(s)).toEqual(["b bed", "b chest", "b lamp"]);
    expect(isPending(draftOf(s, 1)!)).toBe(true);
  });
});

describe("sessionProposal", () => {
  it("keys rows by room, never overlaps, and gives new object ids each time", () => {
    const { level, project, s: s0 } = setup();
    const s = addIdea(addIdea(s0, 1, idea("a")), 2, idea("b"));
    const p = sessionProposal(s, level, project), q = sessionProposal(s, level, project);
    expect(p).toMatchObject({ source: "furnish", levelId: level.id });
    expect(p.rows.map((r) => r.key)).toEqual([1, 2].flatMap((r) => cur(s, r).items.map((i) => `${r}:${i.id}`)));
    const objects = p.rows.flatMap((r) => r.objects);
    expect(objects.length).toBeGreaterThan(3);
    expect(new Set(objects.map((o) => `${o.x},${o.z}`)).size).toBe(objects.length);
    const at = (x: typeof p) => x.rows.flatMap((r) => r.objects.map((o) => [o.x, o.z]));
    expect(at(q)).toEqual(at(p));
    const ids = new Set(objects.map((o) => o.id));
    expect(q.rows.some((r) => r.objects.some((o) => ids.has(o.id)))).toBe(false);
  });
});

describe("syncRooms and addShown", () => {
  it("hides deleted and filled-in rooms, moves the active one, and brings a room back with its versions", () => {
    const { level, s: s0 } = setup();
    const s = addIdea(s0, 1, idea("a"));
    expect(syncRooms(s, level)).toBe(s);
    const room = level.rooms[1];
    delete level.rooms[1];
    const t = syncRooms(s, level);
    expect(draftsOf(t).map((d) => d.roomId)).toEqual([2]);
    level.rooms[1] = room;
    const back = syncRooms(t, level);
    expect(draftsOf(back).map((d) => d.roomId)).toEqual([1, 2]);
    expect(names(back)).toEqual(names(s));
    delete level.rooms[1];
    expect(t.activeRoomId).toBe(2);
    level.cells.solid.fill(1);
    const none = syncRooms(t, level);
    expect(draftsOf(none)).toEqual([]);
    expect(none.activeRoomId).toBe(0);
    expect(syncRooms(none, level)).toBe(none);
  });
  it("collects shown suggestions once, and unknown rooms change nothing", () => {
    const { s } = setup();
    const t = addShown(s, ["a", "b", "a"]);
    expect(t.shown).toEqual(["a", "b"]);
    expect(addShown(t, ["b"])).toBe(t);
    expect(addIdea(s, 99, idea("a"))).toBe(s);
    expect(addVersion(s, 99, { items: [], placeSeed: 1, people: "", materials: "", changes: [], from: "edit" })).toBe(s);
  });
});

describe("places", () => {
  const show = (s: FurnishSession, level: Level, project: Project) => {
    const p = sessionProposal(s, level, project);
    return { s: keepPlaces(s, p), at: (id: string) => p.rows.find((r) => r.key === `1:${id}`)!.objects.map((o) => `${o.x},${o.z},${o.facing}`) };
  };
  it("a locked object stays put through new ideas, changes and Rearrange, for many seeds", () => {
    const { level, project } = setup();
    for (let seed = 1; seed <= 40; seed++) {
      let a = show(addIdea(newSession(level, "monks", seed, []), 1, idea("a")), level, project);
      const chest = byRole(a.s, "storage");
      const home = a.at(chest.id);
      a = show(setItem(a.s, 1, chest.id, { locked: true }), level, project);
      a = show(pickIdea(addIdea(a.s, 1, idea("b")), 1, 1), level, project);
      expect(a.at(chest.id)).toEqual(home);
      a = show(change(a.s, "poorer", idea("c")), level, project);
      expect(a.at(chest.id)).toEqual(home);
      a = show(rearrange(a.s, 1), level, project);
      expect(a.at(chest.id)).toEqual(home);
    }
  });
  it("hiding, locking or removing one object doesn't move the others", () => {
    const { level, project, s } = setup();
    let a = show(addIdea(s, 1, idea("a")), level, project);
    const bed = byRole(a.s, "rest"), chest = byRole(a.s, "storage"), home = a.at(chest.id);
    expect(home).toHaveLength(1);
    a = show(setItem(a.s, 1, bed.id, { on: false }), level, project);
    expect(a.at(chest.id)).toEqual(home);
    a = show(setItem(a.s, 1, chest.id, { locked: true }), level, project);
    expect(a.at(chest.id)).toEqual(home);
    a = show(removeItem(a.s, 1, bed.id), level, project);
    expect(a.at(chest.id)).toEqual(home);
  });
  it("Rearrange still moves what isn't locked", () => {
    const { level, project } = setup();
    let moved = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const a = show(addIdea(newSession(level, "monks", seed, []), 1, idea("a")), level, project);
      const bed = byRole(a.s, "rest").id;
      if (show(rearrange(a.s, 1), level, project).at(bed).join() !== a.at(bed).join()) moved++;
    }
    expect(moved).toBeGreaterThan(3);
  });
  it("a change leaves switched-off objects switched off and unasked", () => {
    const { level, s: s0 } = setup();
    let s = addIdea(s0, 1, idea("a"));
    s = setItem(s, 1, byRole(s, "light").id, { on: false });
    expect(askForChange(s, level, 1, "poorer").roles.map((r) => r.id)).not.toContain("light");
    s = change(s, "poorer", idea("b"));
    expect(byRole(s, "light")).toMatchObject({ name: "a lamp", on: false });
    expect(byRole(s, "rest").name).toBe("b bed");
  });
});

describe("looks", () => {
  it("stripping adds no version and survives a lock and a new idea", () => {
    let s = addIdea(setup().s, 1, idea("a"));
    const versions = draftOf(s, 1)!.versions.length;
    s = setItem(s, 1, byRole(s, "rest").id, { stripped: true });
    s = setItem(s, 1, byRole(s, "rest").id, { locked: true });
    expect(draftOf(s, 1)!.versions).toHaveLength(versions);
    s = pickIdea(addIdea(s, 1, idea("b")), 1, 1);
    expect(byRole(s, "rest")).toMatchObject({ name: "a bed", stripped: true });
  });
  it("a swap takes the new object's look and is not stripped", () => {
    let s = addIdea(setup().s, 1, idea("a"));
    const id = byRole(s, "rest").id;
    s = setItem(s, 1, id, { stripped: true });
    s = applySwap(s, 1, cur(s).id, id, reply({ ...fill("rest", "bed", "cot"), colour: "#722f37", effects: ["wobble"] }));
    expect(byRole(s, "rest")).toMatchObject({ name: "cot", colour: "#722f37", effects: ["wobble"], stripped: false });
  });
});
