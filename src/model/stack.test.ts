import { describe, expect, it } from "vitest";
import { sendToTopOrder, stackAt, stackCounts } from "./stack";
import type { PlacedObject } from "./types";

const ob = (id: string, x: number, z: number, extra: Partial<PlacedObject> = {}): PlacedObject => ({ id, kind: "decoration", x, z, props: {}, ...extra }) as PlacedObject;
const ids = (l: PlacedObject[]) => l.map((o) => o.id);

describe("stackAt", () => {
  it("returns the cell's objects, last array element first", () => {
    const objs = [ob("a", 1, 1), ob("b", 2, 2), ob("c", 1, 1), ob("d", 1, 1)];
    expect(ids(stackAt(objs, 1, 1))).toEqual(["d", "c", "a"]);
  });
  it("ignores other cells, span ends and area cells", () => {
    const objs = [ob("a", 1, 1), ob("span", 5, 5, { to: { x: 1, z: 1 } }), ob("b", 0, 0)];
    expect(ids(stackAt(objs, 1, 1))).toEqual(["a"]);
  });
  it("honours a visibility predicate", () => {
    const objs = [ob("a", 1, 1), ob("m", 1, 1, { kind: "monster" }), ob("c", 1, 1)];
    expect(ids(stackAt(objs, 1, 1, (o) => o.kind !== "monster"))).toEqual(["c", "a"]);
  });
});

describe("stackCounts", () => {
  it("counts only cells with 2 or more", () => {
    const objs = [ob("a", 1, 1), ob("b", 1, 1), ob("c", 1, 1), ob("d", 2, 0), ob("e", 3, 3), ob("f", 3, 3)];
    expect(stackCounts(objs, 10)).toEqual(new Map([[11, 3], [33, 2]]));
  });
  it("honours the predicate", () => {
    const objs = [ob("a", 1, 1), ob("b", 1, 1, { kind: "loot" }), ob("c", 3, 3), ob("d", 3, 3)];
    expect(stackCounts(objs, 10, (o) => o.kind !== "loot")).toEqual(new Map([[33, 2]]));
  });
});

describe("sendToTopOrder", () => {
  it("moves the target to the end and keeps the rest in order", () => {
    const objs = [ob("a", 0, 0), ob("b", 0, 0), ob("c", 0, 0)];
    expect(ids(sendToTopOrder(objs, "a"))).toEqual(["b", "c", "a"]);
  });
  it("returns the same array when already last or missing", () => {
    const objs = [ob("a", 0, 0), ob("b", 0, 0)];
    expect(sendToTopOrder(objs, "b")).toBe(objs);
    expect(sendToTopOrder(objs, "zz")).toBe(objs);
  });
});
