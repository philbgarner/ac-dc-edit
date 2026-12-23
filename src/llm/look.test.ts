import { describe, expect, it } from "vitest";
import { PALETTE } from "../palette";
import type { PlacedObject } from "../model/types";
import { defaultEffect } from "../model/spriteEffects";
import { capLively, lookForSprite, lookFrom, lookMarks, outlineRule, parseColour, parseEffects, withOutline } from "./look";

const stack = (look: { effects?: { type: string; params: Record<string, unknown> }[] }) => (look.effects ?? []).map((e) => [e.type, e.params.colour]);

describe("parsing", () => {
  it("reads hex and colour words", () => {
    expect(["#ABC", " 8B4513 ", "Brown"].map(parseColour)).toEqual(["#aabbcc", "#8b4513", "#8b5a2b"]);
    expect(["constructor", "__proto__", "#12", 7].map(parseColour)).toEqual([undefined, undefined, undefined, undefined]);
  });
  it("keeps glow and wobble once, in order", () => {
    expect(parseEffects(["Wiggle", "outline", "glow", "wobble", 3])).toEqual(["wobble", "glow"]);
    expect(parseEffects("glow")).toEqual([]);
  });
});

describe("lookFrom", () => {
  it("tints by hue, dark tints too, without an outline", () => {
    expect(lookFrom({ colour: "#5c4033" }, PALETTE)).toEqual({ tint: "#aa5500" });
    const wine = lookFrom({ colour: "#722f37" }, PALETTE);
    expect(wine.tint).toBe("#aa0000");
    expect(stack(wine)).toEqual([]);
    expect(lookFrom({ colour: "#e3dac9" }, PALETTE)).toEqual({});
    expect(lookFrom({}, PALETTE)).toEqual({});
  });
  it("glows in the matched colour, yellow without one, and never tints black", () => {
    expect(stack(lookFrom({ colour: "#e07b20", effects: ["glow"] }, PALETTE))).toEqual([["glow", lookFrom({ colour: "#e07b20" }, PALETTE).tint]]);
    expect(stack(lookFrom({ effects: ["glow"] }, PALETTE))).toEqual([["glow", "#ffff55"]]);
    expect(lookFrom({ colour: "#aa0000" }, ["#000000"])).toEqual({});
  });
  it("gives sprite art the glow only", () => {
    const look = lookForSprite({ colour: "#722f37", effects: ["glow"] }, PALETTE, "my/brazier");
    expect(look).not.toHaveProperty("tint");
    expect(stack(look)).toEqual([["glow", "#aa0000"]]);
    expect(lookForSprite({ colour: "#722f37" }, PALETTE, "ascii/015").tint).toBe("#aa0000");
  });
});

describe("capLively and lookMarks", () => {
  it("keeps the first two lively pieces", () => {
    const pieces = [{ effects: ["glow"] }, { effects: [] }, { effects: ["wobble"] }, { effects: ["glow"] }];
    expect(capLively(pieces).map((p) => p.effects)).toEqual([["glow"], [], ["wobble"], []]);
    expect(capLively(pieces, 0).map((p) => p.effects)).toEqual([[], [], [], []]);
  });
  it("marks the tint and the enabled effects", () => {
    expect(lookMarks(lookFrom({ colour: "#722f37", effects: ["wobble", "glow"] }, PALETTE) as Record<string, unknown>))
      .toEqual({ tint: "#aa0000", marks: "✦≈", label: "tinted #aa0000, glow, wobble" });
    expect(lookMarks({ effects: [{ type: "glow", enabled: false }] })).toEqual({ tint: null, marks: "", label: "" });
  });
});

describe("outlines", () => {
  const obj = (kind: PlacedObject["kind"], props: Record<string, unknown> = {}): PlacedObject => ({ id: "o", kind, x: 1, z: 1, facing: 0, props });
  const fx = (o: PlacedObject) => stack(o.props as Parameters<typeof stack>[0]);
  const DARK = ["#ffffff", "#201008", "#aa0000"];

  it("uses the palette's nearest colour to black, under a glow and over a wobble", () => {
    expect(stack({ effects: withOutline([], DARK) })).toEqual([["outline", "#201008"]]);
    const both = withOutline([defaultEffect("wobble", "fx1"), defaultEffect("glow", "fx2")], PALETTE);
    expect(both.map((e) => [e.id, e.type])).toEqual([["fx1", "wobble"], ["fx3", "outline"], ["fx2", "glow"]]);
    expect(both[1].params).toEqual({ width: 1, colour: "#000000" });
  });
  it("keeps an outline that is already there, on or off", () => {
    const own = [{ ...defaultEffect("outline"), enabled: false }];
    expect(withOutline(own, PALETTE)).toEqual(own);
  });
  it.each(["monster", "npc", "loot", "item"] as const)("outlines a %s", (kind) => {
    const o = obj(kind);
    expect(fx(outlineRule(o, [], PALETTE))).toEqual([["outline", "#000000"]]);
    expect(o.props).toEqual({});
  });
  it("leaves traps alone and takes outlines off furniture, keeping its other effects", () => {
    const trap = { ...obj("trap"), trapType: "spikes" };
    expect(outlineRule(trap, [], PALETTE)).toBe(trap);
    expect(fx(outlineRule(obj("decoration", { effects: [{ type: "outline" }, { type: "glow" }] }), [], PALETTE)).map(([t]) => t)).toEqual(["glow"]);
    expect(outlineRule(obj("decoration", { effects: [{ type: "outline" }] }), [], PALETTE).props).not.toHaveProperty("effects");
  });
  it("leaves a placed item to its outlined catalogue item, else adds the outline to that item's own effects", () => {
    const placed = obj("item", { itemId: "gem" });
    const glow = [defaultEffect("glow", "fx1")];
    expect(outlineRule(placed, [{ id: "gem", effects: withOutline(glow, PALETTE) }], PALETTE)).toBe(placed);
    expect(fx(outlineRule(placed, [{ id: "gem", effects: glow }], PALETTE)).map(([t]) => t)).toEqual(["outline", "glow"]);
  });
});
