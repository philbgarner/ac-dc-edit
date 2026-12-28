import { describe, expect, it } from "vitest";
import { createProject } from "../model/ops";
import { defaultProps, paramsFor } from "../traps/registry";
import type { ItemDef, Project } from "../model/types";
import { avoidTerms, catalogueEntries, decorateCatalog, generateCatalog, isAvoided, itemObjectProps, propsForNew } from "./catalogue";
import { RECIPES } from "./recipes";

const item = (over: Partial<ItemDef>): ItemDef => ({ id: "it", name: "Thing", sprite: "", kind: "treasure", valueTier: 1, slots: 1, ...over });

function projectWith(items: ItemDef[] = []): Project {
  const p = createProject();
  p.items = items;
  return p;
}

describe("avoid terms", () => {
  it("splits phrases, drops 'no ' and stop words, keeps words of 3+ letters", () => {
    const t = avoidTerms(["no fire", "bright magic"]);
    expect(t).toEqual(expect.arrayContaining(["fire", "bright magic", "bright", "magic"]));
    expect(t).not.toContain("no fire");
    expect(avoidTerms(["spiders/rats; the undead"])).toEqual(["spiders", "rats", "the undead", "undead"]);
    expect(avoidTerms(["Fire", "fire"])).toEqual(["fire"]);
    expect(avoidTerms(["  ", ", ;"])).toEqual([]);
    expect(avoidTerms(["no "])).toEqual(["no"]); // as barrow: trimmed to "no" before the "no " check
  });

  it("matches any term as a substring of the joined parts", () => {
    expect(isAvoided(["torch", "light", "fire"], ["fire"])).toBe(true);
    expect(isAvoided(["Glyph-Burst"], ["burst"])).toBe(true);
    expect(isAvoided(["rat"], ["fire"])).toBe(false);
    expect(isAvoided(["rat"], [])).toBe(false);
  });
});

describe("catalogueEntries", () => {
  it("lists monsters, loot and items in that order, without custom and without furniture", () => {
    const e = catalogueEntries(projectWith([item({ id: "potion", name: "Potion", kind: "consumable" })]), []);
    const kinds = e.map((x) => x.kind);
    expect(kinds[0]).toBe("monster");
    expect(e.some((x) => x.id === "table" || x.id === "bed")).toBe(false);
    expect(kinds.indexOf("loot")).toBeGreaterThan(kinds.lastIndexOf("monster"));
    expect(kinds[kinds.length - 1]).toBe("item");
    expect(e.some((x) => x.id === "sign" || x.id === "custom")).toBe(false);
    expect(e.find((x) => x.kind === "item")).toEqual({ kind: "item", id: "potion", label: "Potion", tags: ["consumable"] });
    expect(e.find((x) => x.id === "coin pile")).toMatchObject({ kind: "loot", tags: ["treasure", "gold"] });
  });

  it("drops avoided entries by id, label or tag", () => {
    const e = catalogueEntries(projectWith([item({ id: "fb", name: "Fire bomb" })]), ["fire", "undead"]);
    expect(e.some((x) => x.id === "torch")).toBe(false);
    expect(e.some((x) => x.id === "skeleton" || x.id === "zombie" || x.id === "coffin")).toBe(false);
    expect(e.some((x) => x.id === "fb")).toBe(false);
    expect(e.some((x) => x.id === "rat")).toBe(true);
  });
});

describe("generateCatalog", () => {
  it("drops glyph-burst for fire, and (substring match, as barrow) the recipes that \"fire\"", () => {
    const c = generateCatalog(["fire"]);
    const dropped = ["glyph-burst", "plate-fires-gas-vent", "tripwire-fires-darts"];
    expect(c.recipes.map((r) => r.id)).toEqual(RECIPES.filter((r) => !dropped.includes(r.id)).map((r) => r.id));
    expect(generateCatalog(["magic"]).recipes.map((r) => r.id)).toEqual(RECIPES.filter((r) => r.id !== "glyph-burst").map((r) => r.id));
    expect(c.room_types).not.toContain("none");
    expect(c.room_types).toContain("crypt");
    expect(c.monsters.find((m) => m.id === "skeleton")).toEqual({ id: "skeleton", tags: ["undead"] });
    expect(c.monsters.some((m) => m.id === "boss" || m.id === "custom")).toBe(false);
  });
  it("sends every recipe when all are avoided", () => {
    const c = generateCatalog(["plate", "tripwire", "spikes", "tamper", "glyph", "lever"]);
    expect(c.recipes).toHaveLength(RECIPES.length);
  });
});

describe("propsForNew", () => {
  it("copies a template's sprite and stats, dropping per-instance keys", () => {
    const p = projectWith();
    p.levels[0].objects.push(
      { id: "plain", kind: "monster", x: 0, z: 0, props: { ...defaultProps(paramsFor("monster")), type: "skeleton", sprite: "" } },
      {
        id: "styled", kind: "monster", x: 1, z: 0,
        props: { type: "skeleton", sprite: "monsters/skel", hitDice: "3d8", notes: "boss", name: "Bob", dormant: "absent", alertChannel: "a", deathChannel: "d" },
      },
    );
    const props = propsForNew(p, "monster", "skeleton");
    expect(props.sprite).toBe("monsters/skel");
    expect(props.hitDice).toBe("3d8");
    expect(props.type).toBe("skeleton");
    expect(props).not.toHaveProperty("name");
    expect(props.notes).toBe(""); // dropped, then defaulted
    expect(props.dormant).toBe("no");
    expect(props.alertChannel).toBe("");
    expect(props.armourClass).toBe(7); // missing keys get defaults
  });

  it("drops loot contents from a loot template", () => {
    const p = projectWith();
    p.levels[0].objects.push({ id: "c", kind: "loot", x: 0, z: 0, props: { type: "chest", sprite: "loot/chest", gold: "9d6", itemIds: ["x"], startsLocked: true } });
    const props = propsForNew(p, "loot", "chest");
    expect(props.sprite).toBe("loot/chest");
    expect(props.gold).toBe("3d6");
    expect(props.itemIds).toEqual([]);
    expect(props.startsLocked).toBe(false);
  });

  it("uses the glyph sprite and registry defaults without a template", () => {
    const props = propsForNew(projectWith(), "monster", "rat");
    expect(props).toEqual({ ...defaultProps(paramsFor("monster")), type: "rat", sprite: "ascii/114" });
    expect(propsForNew(projectWith(), "decoration", "nope").sprite).toBe("");
  });
});

describe("itemObjectProps", () => {
  it("uses a glyph only when the catalogue item has no sprite", () => {
    const p = projectWith([item({ id: "a", name: "Healing potion", kind: "consumable" }), item({ id: "b", name: "Sword", sprite: "items/sword" })]);
    expect(itemObjectProps(p, "a")).toMatchObject({ itemId: "a", sprite: "ascii/033" });
    expect(itemObjectProps(p, "b")).toMatchObject({ itemId: "b", sprite: "" });
    expect(itemObjectProps(p, "missing")).toMatchObject({ itemId: "missing", sprite: "" });
  });
});

describe("decorateCatalog", () => {
  it("splits the entries by kind, gives items their kind, and empties recipes without traps", () => {
    const p = projectWith([item({ id: "k", name: "Brass key", kind: "key" })]);
    const c = decorateCatalog(p, ["fire"], true);
    expect(c.decorations).toEqual([]); // Furnish places furniture
    expect(c.monsters.map((m) => m.id)).toEqual(["rat", "snake", "goblin", "skeleton", "zombie", "orc", "spider", "ogre"]);
    expect(c.loot.map((l) => l.id)).toEqual(["chest", "coffer", "sack", "urn", "coin pile", "sarcophagus"]);
    expect(c.items).toEqual([{ id: "k", name: "Brass key", kind: "key" }]);
    expect(c.recipes).toEqual(generateCatalog(["fire"]).recipes);
    expect(c.room_types).toEqual(generateCatalog([]).room_types);
    expect(decorateCatalog(p, [], false).recipes).toEqual([]);
  });
});
