import { describe, expect, it } from "vitest";
import {
  commonFields, copyObjects, fieldDisabled, fieldValue, groupDelta, MIXED, objectsInRect, selectionSummary, stampObjects,
} from "./multiSelect";
import { createLevel } from "./ops";
import type { Level, PlacedObject } from "./types";
import { defaultProps, paramsFor } from "../traps/registry";

const obj = (id: string, kind: PlacedObject["kind"], x: number, z: number, extra: Partial<PlacedObject> = {}): PlacedObject => ({
  id, kind, x, z, facing: 0, props: defaultProps(paramsFor(kind, extra.trapType)), ...extra,
});
const trap = (id: string, trapType: string, x: number, z: number, extra: Partial<PlacedObject> = {}) => obj(id, "trap", x, z, { trapType, ...extra });

function level(objects: PlacedObject[] = [], w = 16, h = 12): Level {
  const l = createLevel("T", w, h);
  l.objects = objects;
  return l;
}

const keys = (objs: PlacedObject[]) => commonFields(objs).params.map((p) => p.key);

describe("objectsInRect", () => {
  it("takes objects whose anchor cell is inside, with either corner order", () => {
    const l = level([obj("a", "decoration", 2, 2), obj("b", "monster", 4, 3), obj("c", "loot", 6, 6)]);
    const all = () => true;
    expect(objectsInRect(l, { x: 1, z: 1 }, { x: 4, z: 3 }, all).map((o) => o.id)).toEqual(["a", "b"]);
    expect(objectsInRect(l, { x: 4, z: 3 }, { x: 1, z: 1 }, all).map((o) => o.id)).toEqual(["a", "b"]);
    expect(objectsInRect(l, { x: 4, z: 1 }, { x: 1, z: 3 }, all).map((o) => o.id)).toEqual(["a", "b"]);
  });

  it("skips hidden objects", () => {
    const l = level([obj("a", "decoration", 2, 2), obj("b", "monster", 3, 2)]);
    expect(objectsInRect(l, { x: 0, z: 0 }, { x: 5, z: 5 }, (o) => o.kind !== "monster").map((o) => o.id)).toEqual(["a"]);
  });

  it("doesn't take a tripwire whose only end node is inside", () => {
    const l = level([trap("w", "tripwire", 1, 1, { to: { x: 8, z: 1 } })]);
    expect(objectsInRect(l, { x: 6, z: 0 }, { x: 9, z: 3 }, () => true)).toEqual([]);
    expect(objectsInRect(l, { x: 0, z: 0 }, { x: 2, z: 2 }, () => true).map((o) => o.id)).toEqual(["w"]);
  });
});

describe("commonFields", () => {
  it("furniture + monster share Name, Facing and Offsets but not type (different options); monsters have no Scale", () => {
    const f = commonFields([obj("a", "decoration", 0, 0), obj("b", "monster", 1, 0)]);
    expect(f.fixed).toEqual(["name", "facing", "offsets"]);
    expect(f.params.map((p) => p.key)).not.toContain("type");
  });

  it("furniture + loot share Scale too", () => {
    expect(commonFields([obj("a", "decoration", 0, 0), obj("b", "loot", 1, 0)]).fixed).toEqual(["name", "facing", "scale", "offsets"]);
  });

  it("two spike traps share all their params", () => {
    const want = paramsFor("trap", "spikes").filter((p) => p.key !== "name" && p.type !== "levelCell" && p.type !== "furniture").map((p) => p.key);
    expect(keys([trap("a", "spikes", 0, 0), trap("b", "spikes", 1, 0)])).toEqual(want);
  });

  it("spikes + gas share only the keys with equal schemas", () => {
    const k = keys([trap("a", "spikes", 0, 0), trap("b", "gas", 1, 0)]);
    expect(k).toEqual(expect.arrayContaining(["damage", "damageType", "rearm", "startsEnabled"]));
    expect(k).not.toContain("attackBonus");
    expect(k).not.toContain("gas");
    const gas = paramsFor("trap", "gas");
    for (const p of paramsFor("trap", "spikes").filter((q) => k.includes(q.key))) {
      const g = gas.find((q) => q.key === p.key)!;
      expect([g.type, g.min, g.max, g.step, JSON.stringify(g.options)]).toEqual([p.type, p.min, p.max, p.step, JSON.stringify(p.options)]);
    }
  });

  it("any item removes Facing", () => {
    expect(commonFields([obj("a", "decoration", 0, 0), obj("i", "item", 1, 0)]).fixed).not.toContain("facing");
  });

  it("never includes levelCell or furniture params", () => {
    expect(keys([obj("a", "stairs", 0, 0), obj("b", "stairs", 1, 0)])).not.toContain("destination");
    expect(keys([trap("a", "fallingBlock", 0, 0), trap("b", "fallingBlock", 1, 0)])).not.toContain("furniture");
    expect(keys([trap("a", "fallingBlock", 0, 0), trap("b", "fallingBlock", 1, 0)])).toContain("damage");
  });
});

describe("fieldValue", () => {
  it("returns the shared value, or MIXED when one differs", () => {
    const a = trap("a", "spikes", 0, 0), b = trap("b", "spikes", 1, 0);
    a.props.damage = "1d4"; b.props.damage = "1d4";
    expect(fieldValue([a, b], "damage")).toBe("1d4");
    b.props.damage = "2d4";
    expect(fieldValue([a, b], "damage")).toBe(MIXED);
  });

  it("compares arrays and objects by JSON", () => {
    const a = obj("a", "loot", 0, 0), b = obj("b", "loot", 1, 0);
    a.props.itemIds = ["x", "y"]; b.props.itemIds = ["x", "y"];
    expect(fieldValue([a, b], "itemIds")).toEqual(["x", "y"]);
    b.props.itemIds = ["y", "x"];
    expect(fieldValue([a, b], "itemIds")).toBe(MIXED);
  });

  it("reads monsters' resistance lists, absent as none", () => {
    const a = obj("a", "monster", 0, 0), b = obj("b", "monster", 1, 0);
    b.props.damageResists = [];
    expect(commonFields([a, b]).params.map((p) => p.key)).toContain("damageResists");
    expect(fieldValue([a, b], "damageResists")).toEqual([]);
    b.props.damageResists = ["fire"];
    expect(fieldValue([a, b], "damageResists")).toBe(MIXED);
  });

  it("a missing prop reads as its default", () => {
    const a = trap("a", "spikes", 0, 0), b = trap("b", "spikes", 1, 0);
    delete b.props.damage;
    expect(fieldValue([a, b], "damage")).toBe(a.props.damage);
  });

  it("disables a field only when its enabledWhen fails for every object", () => {
    const a = obj("a", "item", 0, 0), b = obj("b", "item", 1, 0);
    // gold applies only to coin piles (blank item id).
    a.props.itemId = "sword"; b.props.itemId = "sword";
    expect(fieldDisabled([a, b], "gold")).toBe(true);
    b.props.itemId = "";
    expect(fieldDisabled([a, b], "gold")).toBe(false);
  });
});

describe("groupDelta", () => {
  const l = level([], 10, 8);
  const group = [obj("a", "decoration", 2, 2), trap("w", "tripwire", 4, 5, { to: { x: 7, z: 5 } })];
  it("passes an in-bounds delta through", () => expect(groupDelta(l, group, 1, -1)).toEqual({ dx: 1, dz: -1 }));
  it("clamps at every edge (end nodes count)", () => {
    expect(groupDelta(l, group, -5, 0)).toEqual({ dx: -2, dz: 0 });
    expect(groupDelta(l, group, 5, 0)).toEqual({ dx: 2, dz: 0 });
    expect(groupDelta(l, group, 0, -9)).toEqual({ dx: 0, dz: -2 });
    expect(groupDelta(l, group, 0, 9)).toEqual({ dx: 0, dz: 2 });
  });
  it("returns 0 when blocked", () => {
    const edge = [obj("a", "decoration", 0, 0), obj("b", "decoration", 9, 7)];
    expect(groupDelta(l, edge, -1, 1)).toEqual({ dx: 0, dz: 0 });
  });
});

describe("copyObjects / stampObjects", () => {
  function scene() {
    const plate = trap("p", "pressurePlate", 3, 4);
    const spikes = trap("s", "spikes", 5, 6);
    const wire = trap("w", "tripwire", 4, 5, { to: { x: 6, z: 5 } });
    const gas = trap("g", "pit", 8, 8, { to: { x: 9, z: 9 }, area: [{ x: 9, z: 8 }, { x: 8, z: 9 }, { x: 9, z: 9 }] });
    const outside = trap("o", "spikes", 1, 1);
    const start = obj("ps", "playerStart", 2, 4);
    const l = level([plate, spikes, wire, gas, outside, start], 16, 12);
    l.links = [
      { id: "l1", from: "p", to: "s", action: "activate" },
      { id: "l2", from: "p", to: "o", action: "activate" },
      { id: "l3", from: "w", to: "g", action: "toggle", event: "enter" },
    ];
    return l;
  }

  it("positions copies relative to the top-left, keeps inside links only, and leaves out the player start", () => {
    const l = scene();
    const clip = copyObjects(l, ["p", "s", "w", "g", "ps"])!;
    expect(clip.origin).toEqual({ x: 3, z: 4 });
    expect(clip.droppedStart).toBe(true);
    expect(clip.objects.map((o) => [o.id, o.x, o.z])).toEqual([["p", 0, 0], ["s", 2, 2], ["w", 1, 1], ["g", 5, 4]]);
    expect(clip.objects.find((o) => o.id === "w")!.to).toEqual({ x: 3, z: 1 });
    expect(clip.links.map((k) => k.id).sort()).toEqual(["l1", "l3"]);
  });

  it("stamps new ids, moves area and end nodes, and remaps inside links", () => {
    const l = scene();
    const clip = copyObjects(l, ["p", "s", "w", "g"])!;
    const res = stampObjects(l, clip, 1, 1);
    expect(res.objects).toHaveLength(4);
    const ids = new Set(["p", "s", "w", "g", "o", "ps"]);
    for (const o of res.objects) expect(ids.has(o.id)).toBe(false);
    const [p, s, w, g] = res.objects;
    expect([p.x, p.z, s.x, s.z]).toEqual([1, 1, 3, 3]);
    expect(w.to).toEqual({ x: 4, z: 2 });
    expect(g.area).toEqual([{ x: 7, z: 5 }, { x: 6, z: 6 }, { x: 7, z: 6 }]);
    expect(g.to).toEqual({ x: 7, z: 6 });
    expect(res.links.map((k) => [k.from, k.to, k.action, k.event])).toEqual([[p.id, s.id, "activate", undefined], [w.id, g.id, "toggle", "enter"]]);
    for (const k of res.links) expect(["l1", "l3"]).not.toContain(k.id);
    // The source objects are untouched.
    expect(l.objects.find((o) => o.id === "w")!.to).toEqual({ x: 6, z: 5 });
  });

  it("drops copies that land off the level, with their links", () => {
    const l = scene();
    const clip = copyObjects(l, ["p", "s"])!;
    const res = stampObjects(l, clip, 14, 10); // s lands at (16, 12): off a 16×12 level
    expect(res.objects.map((o) => [o.x, o.z])).toEqual([[14, 10]]);
    expect(res.links).toEqual([]);
  });

  it("drops a copy whose end node or area would land off the level, even when its anchor fits", () => {
    const l = scene();
    const clip = copyObjects(l, ["w"])!; // tripwire: anchor (0, 0), end node (2, 0) in the clip
    expect(stampObjects(l, clip, 14, 5).objects).toEqual([]); // end node at x = 16: off a 16-wide level
    const gasClip = copyObjects(l, ["g"])!;
    expect(stampObjects(l, gasClip, 15, 5).objects).toEqual([]); // area reaches x = 16
    expect(stampObjects(l, gasClip, 14, 5).objects).toHaveLength(1);
  });

  it("returns null when only the player start is selected", () => {
    expect(copyObjects(scene(), ["ps"])).toBeNull();
  });
});

describe("selectionSummary", () => {
  it("groups by exact type label in order of first appearance", () => {
    const objs = [
      obj("a", "decoration", 0, 0), trap("b", "spikes", 0, 0), obj("c", "decoration", 0, 0), trap("d", "gas", 0, 0), trap("e", "spikes", 0, 0),
    ];
    expect(selectionSummary(objs)).toEqual([
      { label: "Furniture", ids: ["a", "c"] },
      { label: "Spike trap", ids: ["b", "e"] },
      { label: "Gas trap", ids: ["d"] },
    ]);
  });
});
