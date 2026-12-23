import { describe, expect, it } from "vitest";
import { CP437_CHARS } from "../engine/asciiGlyphs";
import { createLevel, createProject } from "../model/ops";
import type { PlacedObject, Project } from "../model/types";
import { DECORATION_TYPES } from "../traps/registry";
import { FORMS, type Form } from "./concepts";
import { FORM_GLYPHS, FORM_TYPES, itemArt, nameKey, spriteFor } from "./furnishSprites";

function projectWith(...props: Record<string, unknown>[]): Project {
  const p = createProject();
  const l = createLevel("L", 8, 8);
  l.objects = props.map((q, i): PlacedObject => ({ id: `o${i}`, kind: "decoration", x: i, z: 0, props: q }));
  p.levels = [l];
  return p;
}

describe("tables", () => {
  it("cover every form with a real type and the glyph they mean", () => {
    const chars: Record<Form, string> = {
      bed: "≡", seat: "╥", table: "╤", shelf: "¶", container: "(", vessel: "δ", heap: "≈", fire: "☼", lamp: "¡", hanging: "▓", rug: "▒", statue: "Ω",
      pillar: "○", coffin: "|", machine: "Φ", tool: "⌠", remains: "%", plant: "♣",
    };
    for (const f of FORMS) {
      expect(DECORATION_TYPES).toContain(FORM_TYPES[f]);
      expect(CP437_CHARS[FORM_GLYPHS[f]], f).toBe(chars[f]);
    }
  });
});

describe("nameKey", () => {
  it("ignores order, little words, plurals, digits and case", () => {
    expect(nameKey("pile of furs")).toBe(nameKey("fur pile"));
    expect(nameKey("The Berries")).toBe("berry");
    expect(nameKey("glass_vase_02")).toBe("glass vase");
    expect(nameKey("of the 12")).toBe("");
  });
});

describe("spriteFor", () => {
  it("prefers an object of that name, then the atlas, then a styled type, then the glyph", () => {
    const p = projectWith({ type: "custom", name: "Fur pile", sprite: "my/furs" }, { type: "table", sprite: "my/table" });
    const atlas = ["ascii/001", "SB_oak_table", "log-stool", "log-stool~rot90", "fur pile"];
    expect(spriteFor("pile of furs", "heap", p, atlas)).toEqual({ sprite: "my/furs", type: "custom", from: "object" });
    expect(spriteFor("log stools", "seat", p, atlas)).toEqual({ sprite: "log-stool", type: "chair", from: "atlas" });
    expect(spriteFor("oak table", "table", p, atlas)).toEqual({ sprite: "my/table", type: "table", from: "type" });
    expect(spriteFor("oak desk", "table", p, atlas)).toEqual({ sprite: "ascii/209", type: "table", from: "glyph" });
    expect(spriteFor("stone hearth", "fire", p, atlas)).toEqual({ sprite: "ascii/015", type: "custom", from: "glyph" });
  });
  it("then tries the last two words, then the last one, before the type and the glyph", () => {
    const p = projectWith({ type: "custom", name: "stool", sprite: "my/stool" }, { type: "custom", name: "torch", sprite: "ascii/173" }, { type: "table", sprite: "my/table" });
    const atlas = ["log stool", "stool", "hearth", "table"];
    expect(spriteFor("mossy log stool", "seat", p, atlas)).toMatchObject({ sprite: "log stool", from: "atlas" });
    expect(spriteFor("wooden stool", "seat", p, atlas)).toMatchObject({ sprite: "my/stool", from: "object" });
    expect(spriteFor("stone hearth", "fire", p, atlas)).toMatchObject({ sprite: "hearth", from: "atlas" });
    expect(spriteFor("oak table", "table", p, atlas)).toMatchObject({ sprite: "table", from: "atlas" });
    expect(spriteFor("wall torch", "fire", p, atlas)).toMatchObject({ sprite: "ascii/015", from: "glyph" }); // not the other object's glyph
    expect(spriteFor("torch", "fire", p, atlas)).toMatchObject({ sprite: "ascii/173", from: "object" });
  });
  it("skips objects without a sprite, and odd names are only names", () => {
    const p = projectWith({ type: "custom", name: "tent", sprite: "" }, { type: "custom", name: 5, sprite: "x" });
    for (const name of ["tent", "constructor", "__proto__", "toString", "♣♣"]) expect(spriteFor(name, "heap", p, []).from, name).toBe("glyph");
  });
  it("hands over a project object's tint and effects, only when it has any", () => {
    const p = projectWith({ type: "custom", name: "brazier", sprite: "my/brazier", tint: "#aa0000" }, { type: "custom", name: "loom", sprite: "my/loom" });
    expect(spriteFor("brazier", "fire", p, []).own).toEqual({ tint: "#aa0000" });
    expect(spriteFor("loom", "machine", p, [])).not.toHaveProperty("own");
    expect(spriteFor("anvil", "tool", p, [])).not.toHaveProperty("own");
  });
});

describe("itemArt", () => {
  const atlas = ["ascii/001", "items/0030 {v} ceramic vase", "items/0099 {v} vase of ceramics", "bone key", "candle", "items/light 1"];
  it("finds item art by name, also without the leading words", () => {
    expect(itemArt("ceramic vase", atlas)).toBe("items/0030 {v} ceramic vase");
    expect(itemArt("cracked ceramic vase", atlas)).toBe("items/0030 {v} ceramic vase");
  });
  it("then takes any sprite of exactly that name, else null", () => {
    expect(itemArt("bone key", atlas)).toBe("bone key");
    expect(itemArt("wax candle", atlas)).toBeNull();
    for (const name of ["", "of the", "constructor", "__proto__"]) expect(itemArt(name, atlas), name).toBeNull();
    expect(itemArt("ceramic vase", ["ascii/001"])).toBeNull();
  });
});
