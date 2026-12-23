import { describe, expect, it } from "vitest";
import { createProject } from "../model/ops";
import type { Level, PlacedObject, Project } from "../model/types";
import { conceptFor, roleIn, solidBudget, type Form, type RoleId } from "./concepts";
import { buildFurnishRequest, furnishRows, parseFurnishReply, type FillItem, type FurnishAsk } from "./furnish";
import { layerOf, occupancyOf } from "./occupancy";
import { applyProposalToLevel } from "./proposal";
import { bedroomLevel } from "./testLevel";
import sample from "./fixtures/furnish-response.sample.json";

const bedroom = conceptFor({ type: "bedroom", name: "" });
const fill = (role: RoleId, form: Form, name: string, count = 1, over: Partial<FillItem> = {}): FillItem =>
  ({ id: name.replace(/ /g, "_"), role, form, name, count, locked: false, on: true, ...over });
const ask = (over: Partial<FurnishAsk> = {}): FurnishAsk => ({
  theme: "prehistoric", avoid: [], roles: (["rest", "storage", "light", "heat", "seating", "wall"] as const).map((r) => roleIn(bedroom, r)),
  keep: [], reject: [], seed: 1, model: "", ...over,
});
const request = (over: Partial<FurnishAsk> = {}, level = bedroomLevel()) => buildFurnishRequest(level, 1, bedroom, ask(over));
const rows = (items: FillItem[], over: { seed?: number; density?: "sparse" | "moderate" | "rich"; level?: Level } = {}) => {
  const level = over.level ?? bedroomLevel();
  return furnishRows(level, createProject(), 1, bedroom, items, { seed: over.seed ?? 1, density: over.density ?? "rich", spriteNames: [], occ: occupancyOf(level) });
};
const dist = (a: PlacedObject, b: PlacedObject) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

describe("buildFurnishRequest", () => {
  it("measures the room and lists what is in it", () => {
    const l = bedroomLevel();
    l.objects.push(
      { id: "a", kind: "decoration", x: 3, z: 3, props: { type: "table", name: "" } }, { id: "b", kind: "decoration", x: 4, z: 3, props: { type: "custom", name: "Loom" } },
      { id: "c", kind: "loot", x: 5, z: 3, props: { type: "table" } }, { id: "d", kind: "monster", x: 6, z: 3, props: { type: "rat" } }, { id: "e", kind: "decoration", x: 1, z: 4, props: { type: "urn" } },
    );
    const r = request({ model: "m" }, l);
    expect(r.room).toEqual({ id: 1, name: "Barracks", concept: "bedroom", description: "", width: 9, depth: 7, cells: 63 });
    expect(r.present).toEqual(["table", "Loom"]);
    expect(r).toMatchObject({ model: "m", keep: [], reject: [] });
    expect(r).not.toHaveProperty("current");
    expect(r.roles[0]).toEqual({ id: "rest", ask: "what someone sleeps on", forms: ["bed", "rug", "heap"], max: 6 });
  });
  it("sends keep without counts, and current and change for a refinement", () => {
    const bed = fill("rest", "bed", "cot", 2);
    expect(request({ keep: [bed], current: [bed], change: " poorer " })).toMatchObject({ keep: [{ role: "rest", name: "cot" }], current: [{ role: "rest", name: "cot", count: 2 }], change: "poorer" });
  });
});

describe("parseFurnishReply", () => {
  const parse = (entries: unknown[], over: Partial<FurnishAsk> = {}) => parseFurnishReply({ fill: entries }, request(over));

  it("reads the sample reply", () => {
    const r = parseFurnishReply(sample.plan, request());
    expect(r.items.map((i) => [i.role, i.form, i.name, i.count])).toEqual([
      ["rest", "heap", "pile of furs", 2], ["storage", "container", "hide pouch", 1], ["light", "lamp", "torch", 2], ["heat", "fire", "stone hearth", 1],
      ["seating", "seat", "log stool", 3], ["wall", "hanging", "painted hide", 1],
    ]);
    expect(r).toMatchObject({ people: "hunters who sleep close to the fire", materials: "hide, bone, flint", warnings: [] });
    expect(new Set(r.items.map((i) => i.id)).size).toBe(6);
  });
  it("drops a bad role, form or name, an avoided, kept or rejected name and a second object for a role", () => {
    const r = parse([
      { role: "floor", form: "rug", name: "mat" }, { role: "constructor", form: "bed", name: "x" }, "junk",
      { role: "rest", form: "statue", name: "stone sleeper" }, { role: "rest", form: "heap", name: "heap" }, { role: "rest", form: "heap", name: 5 },
      { role: "rest", form: "heap", name: "Skull pile" }, { role: "rest", form: "bed", name: "a Cot" }, { role: "rest", form: "bed", name: "hammock" },
      { role: "rest", form: "heap", name: "The  Straw heap", count: 99 }, { role: "rest", form: "bed", name: "bunk" },
    ], { avoid: ["skulls", "skull"], reject: ["cot"], keep: [fill("detail", "tool", "hammock")] });
    expect(r.items.map((i) => [i.name, i.count])).toEqual([["straw heap", 6]]);
    expect(r.warnings).toHaveLength(10);
  });
  it("takes a plain object word that is also a form, but not a vague one or the role itself", () => {
    const r = parse([{ role: "rest", form: "heap", name: "heap" }, { role: "rest", form: "bed", name: "rest" }, { role: "rest", form: "bed", name: "Bed" }, { role: "heat", form: "fire", name: "fire" }, { role: "light", form: "lamp", name: "lamp" }]);
    expect(r.items.map((i) => i.name)).toEqual(["bed", "lamp"]);
  });
  it("takes a missing or odd count as 1 and a reply without a fill as nothing", () => {
    expect(parse([{ role: "heat", form: "fire", name: "hearth", count: "3" }]).items[0].count).toBe(1);
    expect(parseFurnishReply(null, request())).toEqual({ items: [], people: "", materials: "", warnings: ["barrow's plan had no objects"] });
  });
});

describe("furnishRows", () => {
  const hut = () => [
    fill("rest", "heap", "pile of furs", 2), fill("storage", "container", "hide pouch"), fill("light", "lamp", "torch", 2), fill("heat", "fire", "stone hearth"),
    fill("seating", "seat", "log stool", 3), fill("wall", "hanging", "painted hide"), fill("floor", "rug", "reed mat"),
  ];

  it("gives one row per item with named, styled decorations", () => {
    const r = rows(hut());
    expect(r.rows.map((x) => [x.key, x.label, x.objects.length])).toEqual([
      ["pile_of_furs", "pile of furs ×2", 2], ["hide_pouch", "hide pouch", 1], ["torch", "torch ×2", 2], ["stone_hearth", "stone hearth", 1],
      ["log_stool", "log stool ×3", 3], ["painted_hide", "painted hide", 1], ["reed_mat", "reed mat", 1],
    ]);
    expect(r.warnings).toEqual([]);
    expect(r.rows[0].objects[0]).toMatchObject({ kind: "decoration", props: { type: "custom", name: "pile of furs", sprite: "ascii/247", blocksMove: true } });
    const ids = r.rows.flatMap((x) => x.objects.map((o) => o.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("makes hangings and rugs things you walk over", () => {
    const r = rows(hut());
    expect(r.rows[5].objects[0].props).toMatchObject({ display: "wall", blocksMove: false, pushable: false });
    expect(r.rows[6].objects[0].props).toMatchObject({ display: "floor", blocksMove: false, pushable: false });
    expect([5, 6].map((i) => layerOf(r.rows[i].objects[0]))).toEqual(["wall", "floor"]);
  });
  it("puts seats at the table, or the hearth without one, and storage by the bed, for many seeds", () => {
    for (let seed = 1; seed <= 15; seed++) {
      const [bed, chest, , hearth, stools] = rows(hut(), { seed }).rows;
      for (const s of stools.objects) expect(dist(s, hearth.objects[0])).toBe(1);
      for (const c of chest.objects) expect(Math.min(...bed.objects.map((b) => dist(b, c)))).toBeLessThanOrEqual(2);
      const table = rows([...hut(), fill("surface", "table", "stump")], { seed }).rows;
      for (const s of table[4].objects) expect(dist(s, table[7].objects[0])).toBe(1);
    }
  });
  it("everything it places can be applied, also bedrolls with a rug", () => {
    for (let seed = 1; seed <= 15; seed++) {
      const level = bedroomLevel();
      const r = rows([fill("rest", "rug", "bedroll", 3), fill("floor", "rug", "mat", 2), ...hut().slice(1, 6)], { seed, level });
      const done = applyProposalToLevel(level, { levelId: level.id, source: "furnish", title: "", notes: "", rows: r.rows, roomText: [], warnings: [] });
      expect(done.skipped).toEqual([]);
    }
  });
  it("trims copies from the last item back, then leaves out optional items, but not locked ones", () => {
    const r = rows([fill("rest", "bed", "cot", 3), fill("storage", "container", "chest", 3), fill("seating", "seat", "stool", 6), fill("wall", "hanging", "flag", 3)], { density: "moderate" });
    expect(r.rows.map((x) => x.objects.length)).toEqual([3, 3, 3, 3]);
    expect(r.warnings).toEqual(["stool: 3 of 6 used (enough for this room at moderate density)"]);
    const many = [fill("rest", "bed", "cot", 2), fill("storage", "container", "chest", 2), fill("heat", "fire", "brazier"), fill("light", "lamp", "candle"), fill("surface", "table", "desk", 1, { locked: true }), fill("detail", "tool", "comb")];
    const s = rows(many, { density: "sparse" });
    expect(solidBudget(63, "sparse")).toBe(5);
    expect(s.rows.map((x) => x.objects.length)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(s.rows[5].note).toContain("the room is full");
  });
  it("leaves out items that are off and names what didn't fit", () => {
    const level = bedroomLevel();
    for (let z = 1; z <= 7; z++) for (let x = 2; x <= 10; x++) if (z !== 4 && !(x >= 5 && x <= 7 && z >= 3 && z <= 5)) level.objects.push({ id: `${x},${z}`, kind: "decoration", x, z, props: { type: "crate" } });
    const r = rows([fill("surface", "table", "stump", 1), fill("seating", "seat", "log stool", 6), fill("heat", "fire", "hearth", 1, { on: false })], { level });
    expect(r.rows.map((x) => x.label.replace(/ ×\d/, ""))).toEqual(["stump", "log stool"]);
    expect(r.warnings.join()).toMatch(/^log stool: \d of 6 not placed \(.*(stump|way through).*\)$/);
    expect(r.warnings.join()).not.toContain("log_stool");
  });
});

describe("looks", () => {
  const made = (items: FillItem[], over: { level?: Level; project?: Project; spriteNames?: string[] } = {}) => {
    const level = over.level ?? bedroomLevel();
    const r = furnishRows(level, over.project ?? createProject(), 1, bedroom, items, { seed: 1, density: "rich", spriteNames: over.spriteNames ?? [], occ: occupancyOf(level) });
    return r.rows.map((x) => x.objects[0].props);
  };
  const types = (props: Record<string, unknown>) => ((props.effects ?? []) as { type: string }[]).map((e) => e.type);
  const lamp = (name: string, over: Partial<FillItem> = {}) => fill("light", "lamp", name, 1, { effects: ["glow"], ...over });

  it("parses colour and effects, and keeps an item with bad ones", () => {
    const r = parseFurnishReply({ fill: [
      { role: "rest", form: "bed", name: "cot", colour: "8B4513", effects: ["wiggle", "outline"] },
      { role: "light", form: "lamp", name: "candle", colour: "mauvish", effects: "glow" },
    ] }, request());
    expect(r.items[0]).toMatchObject({ colour: "#8b4513", effects: ["wobble"] });
    expect(r.items[1]).not.toHaveProperty("colour");
    expect(r.items[1]).not.toHaveProperty("effects");
    expect(r.warnings).toEqual([]);
  });
  it("tints glyph pieces; sprite art only glows; a rug is tinted without effects", () => {
    const [cot, torch, rug] = made(
      [fill("rest", "bed", "cot", 1, { colour: "#5c4033" }), lamp("torch", { colour: "#e07b20" }), fill("floor", "rug", "mat", 1, { colour: "#722f37", effects: ["glow"] })],
      { spriteNames: ["torch"] },
    );
    expect(cot.tint).toBe("#aa5500");
    expect(torch.tint).toBeFalsy();
    expect(types(torch)).toEqual(["glow"]);
    expect(rug.tint).toBe("#aa0000");
    expect(rug).not.toHaveProperty("effects");
  });
  it("lets a project object of the same name keep its tint", () => {
    const project = createProject();
    project.levels = [bedroomLevel()];
    project.levels[0].objects.push({ id: "a", kind: "decoration", x: 3, z: 3, props: { type: "custom", name: "cot", sprite: "ascii/240", tint: "#00aa00" } });
    expect(made([fill("rest", "bed", "cot", 1, { colour: "#722f37", effects: ["glow"] })], { project })[0]).toMatchObject({ tint: "#00aa00" });
  });
  it("lets two pieces glow, locked ones first, counting those already in the room", () => {
    const lit = (items: FillItem[], level?: Level) => made(items, { level }).map((p) => types(p).includes("glow"));
    const three = [lamp("candle"), lamp("lantern"), lamp("taper")];
    expect(lit(three)).toEqual([true, true, false]);
    expect(lit([three[0], three[1], { ...three[2], locked: true }])).toEqual([true, false, true]);
    const level = bedroomLevel();
    level.objects.push({ id: "a", kind: "decoration", x: 3, z: 3, props: { type: "custom", name: "brazier", effects: [{ type: "glow" }] } });
    expect(lit(three, level)).toEqual([true, false, false]);
  });
  it("never outlines furniture, not for a dark tint nor from a project object", () => {
    const project = createProject();
    project.levels = [bedroomLevel()];
    project.levels[0].objects.push({ id: "a", kind: "decoration", x: 3, z: 3, props: { type: "custom", name: "cot", sprite: "ascii/240", tint: "#00aa00", effects: [{ type: "outline" }, { type: "wobble" }] } });
    const [cot, candle] = made([fill("rest", "bed", "cot", 1), lamp("candle", { colour: "#722f37" })], { project });
    expect([types(cot), types(candle)]).toEqual([["wobble"], ["glow"]]);
    expect(candle.tint).toBe("#aa0000");
  });
  it("strips the tint and every effect", () => {
    const [p] = made([lamp("candle", { colour: "#722f37", stripped: true })]);
    for (const key of ["tint", "tintStrength", "effects"]) expect(p).not.toHaveProperty(key);
  });
});
