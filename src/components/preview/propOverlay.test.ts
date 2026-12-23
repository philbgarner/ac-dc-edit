import { describe, expect, it } from "vitest";
import { createLevel } from "../../model/ops";
import type { Level } from "../../model/types";
import { createPropOverlay, VISUAL_PROP_KEYS } from "./propOverlay";

function project() {
  const a = createLevel("A", 8, 8);
  a.objects = [{ id: "g", kind: "monster", x: 1, z: 1, props: { type: "goblin", armourClass: 7, itemIds: ["x"] } }];
  const b = createLevel("B", 8, 8);
  b.objects = [{ id: "c", kind: "loot", x: 2, z: 2, props: { type: "chest" } }];
  const levels = new Map<string, Level>([[a.id, a], [b.id, b]]);
  return { a, b, source: (id: string) => levels.get(id) };
}

describe("createPropOverlay", () => {
  it("clones levels, so edits never touch the source", () => {
    const { a, source } = project();
    const ov = createPropOverlay(source);
    const l = ov.level(a.id)!;
    expect(l).not.toBe(a);
    expect(l.objects[0]).toEqual(a.objects[0]);
    ov.setProp(a.id, "g", "armourClass", 2);
    expect(l.objects[0].props.armourClass).toBe(2);
    expect(a.objects[0].props.armourClass).toBe(7);
    expect(ov.level("missing")).toBeUndefined();
  });

  it("keeps the same clone (and its edits) across repeated level() calls", () => {
    const { a, source } = project();
    const ov = createPropOverlay(source);
    ov.setProp(a.id, "g", "armourClass", 3);
    expect(ov.level(a.id)).toBe(ov.level(a.id));
    expect(ov.level(a.id)!.objects[0].props.armourClass).toBe(3);
  });

  it("tracks overrides by comparing with the project, including new and array props", () => {
    const { a, b, source } = project();
    const ov = createPropOverlay(source);
    expect(ov.isOverridden(a.id, "g", "armourClass")).toBe(false);
    ov.setProp(a.id, "g", "armourClass", 7); // same as the project
    expect(ov.isOverridden(a.id, "g", "armourClass")).toBe(false);
    ov.setProp(a.id, "g", "armourClass", 1);
    ov.setProp(a.id, "g", "itemIds", ["x", "y"]);
    ov.setProp(b.id, "c", "gold", "5d6");
    expect(ov.overriddenKeys(a.id, "g").sort()).toEqual(["armourClass", "itemIds"]);
    expect(ov.overrides()).toEqual([
      { levelId: a.id, objectId: "g", key: "armourClass", value: 1, original: 7 },
      { levelId: a.id, objectId: "g", key: "itemIds", value: ["x", "y"], original: ["x"] },
      { levelId: b.id, objectId: "c", key: "gold", value: "5d6", original: undefined },
    ]);
  });

  it("reverts one key or every key of an object", () => {
    const { a, b, source } = project();
    const ov = createPropOverlay(source);
    ov.setProp(a.id, "g", "armourClass", 1);
    ov.setProp(a.id, "g", "name", "Grub");
    ov.setProp(b.id, "c", "gold", "5d6");
    expect(ov.revert(a.id, "g", "armourClass")).toEqual(["armourClass"]);
    expect(ov.level(a.id)!.objects[0].props.armourClass).toBe(7);
    expect(ov.revert(a.id, "g", "armourClass")).toEqual([]);
    expect(ov.revert(b.id, "c")).toEqual(["gold"]);
    expect("gold" in ov.level(b.id)!.objects[0].props).toBe(false);
    expect(ov.overrides().map((o) => o.key)).toEqual(["name"]);
  });

  it("a value saved to the project stops counting as overridden", () => {
    const { a, source } = project();
    const ov = createPropOverlay(source);
    ov.setProp(a.id, "g", "armourClass", 0);
    a.objects[0].props = { ...a.objects[0].props, armourClass: 0 }; // what store.updateObjectPropsOn does
    expect(ov.isOverridden(a.id, "g", "armourClass")).toBe(false);
    expect(ov.overrides()).toEqual([]);
  });

  it("counts what the renderer reads of a light as visual", () => {
    for (const k of ["light", "lightColour", "lightBrightness", "lightRadius"]) expect(VISUAL_PROP_KEYS.has(k)).toBe(true);
  });
  it("flags visual props as needing a rebuild", () => {
    const { a, source } = project();
    const ov = createPropOverlay(source);
    ov.setProp(a.id, "g", "armourClass", 1);
    expect(ov.needsRebuild).toBe(false);
    ov.setProp(a.id, "g", "sprite", "monsters/orc");
    expect(ov.needsRebuild).toBe(true);
    ov.clearRebuild();
    expect(ov.needsRebuild).toBe(false);
    expect(() => ov.setProp(a.id, "nope", "x", 1)).toThrow(/No object/);
  });
});
