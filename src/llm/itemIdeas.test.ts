import { describe, expect, it } from "vitest";
import { normaliseItem } from "../model/items";
import { createProject } from "../model/ops";
import type { ItemDef, Project } from "../model/types";
import { PALETTE } from "../palette";
import type { ItemsRequest } from "./barrowClient";
import type { BriefLoot, ParsedBrief } from "./briefFit";
import sample from "./fixtures/items-response.sample.json";
import { askForItems, buildItemsRequest, itemSummary, newItems, parseItemIdeas, wantsItems, type ItemsAsk } from "./itemIdeas";

const projectWith = (...items: Partial<ItemDef>[]): Project => {
  const p = createProject();
  p.items = items.map((i) => normaliseItem(i));
  return p;
};
const brief = (loot: BriefLoot = "modest", over: Partial<ParsedBrief> = {}): ParsedBrief => ({
  title: "The Drowned Crypt", theme: "a flooded crypt", notes: "", connections: [], hazards: [], monsters: [], loot,
  rooms: ["vault", "nave", "ossuary"].map((id) => ({ id, type: "none", name: id, description: "long text" })), ...over,
});
const ASK: ItemsAsk = { count: 8, theme: "typed", avoid: [], seed: 42, model: "" };
const request = (loot: BriefLoot = "modest", ask: Partial<ItemsAsk> = {}): ItemsRequest => buildItemsRequest(createProject(), brief(loot), { ...ASK, ...ask });

const treasure = (name: string, over: Record<string, unknown> = {}) => ({ kind: "treasure", name, worth: "modest", size: "small", room: "nave", colour: "#c0c0c0", effects: [], ...over });
const potion = (name: string, does: string, worth = "modest") => ({ ...treasure(name, { worth }), kind: "consumable", does });
const parse = (items: unknown[], req = request("rich"), project = projectWith(), key: unknown = null) => parseItemIdeas({ items, key }, req, project, []);

describe("wantsItems", () => {
  it("only when there is no treasure or consumable", () => {
    expect(wantsItems(projectWith())).toBe(true);
    expect(wantsItems(projectWith({ kind: "key" }, { kind: "junk" }))).toBe(true);
    expect(wantsItems(projectWith({ kind: "treasure" }))).toBe(false);
    expect(wantsItems(projectWith({ kind: "consumable" }))).toBe(false);
  });
});

describe("buildItemsRequest", () => {
  it("offers effects and values by loot level", () => {
    const base = ["heal", "detect magic", "poison"];
    for (const loot of ["none", "poor"] as const) expect(request(loot)).toMatchObject({ does: base, worth: ["trivial", "modest"] });
    expect(request("modest")).toMatchObject({ does: base, worth: ["trivial", "modest", "valuable"] });
    expect(request("rich")).toMatchObject({ does: [...base, "charm"], worth: ["trivial", "modest", "valuable", "rich", "priceless"] });
  });
  it("doesn't offer avoided effects, and refuses them in the reply", () => {
    const req = request("rich", { avoid: ["poison", "no magic"] });
    expect(req.does).toEqual(["heal", "charm"]);
    const { ideas } = parse([potion("venomous mushroom", "poison")], req);
    expect(ideas[0].def).toMatchObject({ kind: "treasure" });
    expect(ideas[0].def.thrown).toBeUndefined();
    expect(request("modest", { avoid: ["heal", "poison", "magic"] }).does).toEqual(["heal"]);
  });
  it("fills in the rest", () => {
    const p = projectWith({ name: "n".repeat(60) }, ...Array.from({ length: 70 }, (_, i) => ({ name: `thing ${i}` })));
    const r = buildItemsRequest(p, brief(), { ...ASK, count: 99, avoid: ["fire"] });
    expect(r).toMatchObject({ seed: 42, count: 12, key: true, title: "The Drowned Crypt", theme: "a flooded crypt", avoid: ["fire"], options: { temperature: 0.7, max_tokens: 920, think: false } });
    expect(r.rooms[0]).toEqual({ id: "vault", name: "vault", type: "none" });
    expect(r.existing).toHaveLength(60);
    expect(r.existing[0]).toHaveLength(40);
    expect(r).not.toHaveProperty("model");
    expect(request("modest", { count: 0.2, model: "big" })).toMatchObject({ count: 1, model: "big" });
    expect(buildItemsRequest(p, brief("modest", { theme: " " }), ASK).theme).toBe("typed");
    expect(buildItemsRequest(p, brief("modest", { theme: "" }), { ...ASK, theme: "" }).theme).toBe("The Drowned Crypt");
  });
});

describe("parseItemIdeas", () => {
  it("reads the sample reply: 8 items and a key", () => {
    const { ideas, warnings } = parseItemIdeas(sample.plan, request(), createProject(), []);
    expect(warnings).toEqual([]);
    expect(ideas).toHaveLength(9);
    expect(ideas.map((i) => itemSummary(i.def))).toEqual([
      "treasure · valuable", "treasure · modest", "treasure · modest · 2 slots", "treasure · trivial", "consumable · heals 1 · trivial",
      "consumable · detects magic · modest", "consumable · thrown poison · trivial", "junk", "key",
    ]);
    expect(ideas[0]).toMatchObject({ room: "vault", def: { variableQuality: true }, words: { colour: "#c0c0c0" } });
    expect(ideas[4].def).not.toHaveProperty("variableQuality");
    expect(ideas[7].def.valueTier).toBe(0);
    expect(ideas[8]).not.toHaveProperty("room");
    expect(ideas[8].def).toMatchObject({ name: "bone key", kind: "key", valueTier: 1, slots: 1 });
    expect(new Set(ideas.map((i) => i.def.id)).size).toBe(9);
    expect(ideas.every((i) => i.def.sprite.startsWith("ascii/") && !i.def.tint && !i.def.effects)).toBe(true);
  });

  it("heals 1 to 4 by worth", () => {
    const { ideas } = parse(["trivial", "modest", "valuable", "rich", "priceless"].map((w, i) => potion(`brew ${"abcde"[i]}`, "heal", w)));
    expect(ideas.map((i) => i.def.use?.heal)).toEqual([1, 2, 3, 4, 4]);
  });

  it("allows one priceless item and only offered values", () => {
    expect(parse([treasure("crown", { worth: "priceless" }), treasure("orb", { worth: "priceless" })]).ideas.map((i) => i.def.valueTier)).toEqual([5, 4]);
    expect(parse([treasure("crown", { worth: "priceless" }), treasure("orb", { worth: "constructor" }), treasure("cup", { worth: 3 })], request("poor")).ideas.map((i) => i.def.valueTier)).toEqual([2, 1, 1]);
  });

  it("allows charm once and only when offered; other effects turn into treasure", () => {
    const rich = parse([potion("love dust", "charm"), potion("rose oil", "charm"), potion("odd brew", "toString"), treasure("plain brew", { kind: "consumable" })]);
    expect(rich.ideas.map((i) => [i.def.kind, i.def.thrown?.effect])).toEqual([["consumable", "charm"], ["treasure", undefined], ["treasure", undefined], ["treasure", undefined]]);
    expect(rich.warnings).toEqual(["rose oil", "odd brew", "plain brew"].map((n) => `"${n}" has no usable effect; made it treasure`));
    const modest = parse([potion("love dust", "charm")], request("modest"));
    expect(modest.ideas[0].def).toMatchObject({ kind: "treasure", variableQuality: true });
    expect(modest.ideas[0].def).not.toHaveProperty("thrown");
  });

  it("drops repeats, avoided names and unknown kinds", () => {
    const { ideas, warnings } = parse(
      [treasure("pile of furs"), treasure("cup"), treasure("cups"), treasure("fire opal"), treasure("golem", { kind: "constructor" }), treasure(" "), "x", null],
      request("rich", { avoid: ["fire"] }), projectWith({ name: "Fur pile" }), { name: "fire key" },
    );
    expect(ideas.map((i) => i.def.name)).toEqual(["cup"]);
    expect(warnings).toEqual([
      'Dropped "pile of furs": there is already one', 'Dropped "cups": there is already one', 'Dropped "fire opal": on the avoid list',
      'Dropped "golem": unknown kind', 'Dropped "fire key": on the avoid list',
    ]);
  });

  it("keeps a room only when the brief has it, and no more items than asked for", () => {
    const { ideas } = parse([treasure("a", { room: "constructor" }), treasure("b"), treasure("c")], request("rich", { count: 2 }));
    expect(ideas.map((i) => i.room)).toEqual([undefined, "nave"]);
  });

  it("gives nothing and a warning for a malformed reply", () => {
    for (const raw of [null, [], "x", {}, { items: "x" }]) {
      expect(parseItemIdeas(raw, request(), createProject(), [])).toEqual({ ideas: [], warnings: ["barrow's items weren't usable"] });
    }
  });

  it("keeps at most two lively items", () => {
    const { ideas } = parse(["a", "b", "c"].map((n) => treasure(`${n} lamp`, { effects: ["glow"] })));
    expect(ideas.map((i) => i.words.effects)).toEqual([["glow"], ["glow"], []]);
  });
});

describe("newItems", () => {
  it("tints glyph items for the palette, never items with atlas art", () => {
    const raw = { items: [treasure("ruby cup", { colour: "#b22222" }), treasure("ceramic vase", { colour: "#b22222" })] };
    const { ideas } = parseItemIdeas(raw, request(), createProject(), ["items/0030 {v} ceramic vase"]);
    const before = structuredClone(ideas);
    const [cup, vase] = newItems(ideas, PALETTE);
    expect(cup.def.tint).toMatch(/^#/);
    expect(cup.room).toBe("nave");
    expect(vase.def.sprite).toBe("items/0030 {v} ceramic vase");
    expect(vase.def).not.toHaveProperty("tint");
    expect(newItems(ideas, ["#000000", "#cc6677"])[0].def.tint).toBe("#cc6677");
    for (const { def } of [cup, vase]) expect(def.effects?.map((e) => [e.type, e.params.colour])).toContainEqual(["outline", "#000000"]);
    expect(newItems(ideas, ["#ffffff", "#221100"])[1].def.effects?.[0].params.colour).toBe("#221100");
    expect(ideas).toEqual(before);
  });
});

describe("askForItems", () => {
  it("puts barrow's warnings first and lets errors through", async () => {
    const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const s = { url: "http://x", model: "" };
    const plan = { items: [treasure("cup"), treasure("cup")] };
    const r = await askForItems(s, createProject(), brief(), ASK, [], { fetch: answer(200, { ok: true, plan, warnings: ["from barrow"] }) });
    expect(r.ideas).toHaveLength(1);
    expect(r.warnings).toEqual(["from barrow", 'Dropped "cup": there is already one']);
    await expect(askForItems(s, createProject(), brief(), ASK, [], { fetch: answer(429, {}) })).rejects.toMatchObject({ code: "busy" });
  });
});
