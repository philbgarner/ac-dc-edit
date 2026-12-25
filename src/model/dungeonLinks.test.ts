import { describe, expect, it } from "vitest";
import { createLevel } from "./ops";
import type { Level, PlacedObject } from "./types";
import { connectionsOf, connectionText, exitsOf, levelRows, playerStartOf } from "./dungeonLinks";

const open = (name: string, size = 8): Level => {
  const lv = createLevel(name, size, size);
  lv.id = name;
  lv.cells.solid.fill(0);
  return lv;
};
let n = 0;
const to = (kind: "stairs" | "teleport" | "slide", levelId: string | null, x = 1, z = 1): PlacedObject => ({
  id: `o${++n}`, kind: kind === "stairs" ? "stairs" : "trap", ...(kind === "stairs" ? {} : { trapType: kind }), x: 2, z: 2,
  props: { destination: levelId === null ? null : { levelId, x, z } },
});
const pit = (x: number, z: number, end?: { x: number; z: number }): PlacedObject => ({ id: `o${++n}`, kind: "trap", trapType: "pit", x, z, ...(end ? { to: end } : {}), props: {} });

describe("exitsOf", () => {
  it("takes stairs, teleporters and slides with a destination in the project", () => {
    const [a, b] = [open("a"), open("b")];
    a.objects.push(to("stairs", "b"), to("teleport", "a", 3, 3), to("slide", "b"), to("stairs", null), to("stairs", "gone"), to("stairs", "b", 8, 0));
    expect(exitsOf([a, b], a).map((e) => [e.kind, e.to.levelId])).toEqual([["stairs", "b"], ["teleport", "a"], ["slide", "b"]]);
  });
  it("has one for each cell a pit drops from", () => {
    const [a, b] = [open("a"), open("b")];
    b.cells.solid[1 * 8 + 2] = 1;
    a.objects.push(pit(1, 1, { x: 3, z: 1 }));
    expect(exitsOf([a, b], a).map((e) => e.to)).toEqual([{ levelId: "b", x: 1, z: 1 }, { levelId: "b", x: 3, z: 1 }]);
    b.objects.push(pit(1, 1));
    expect(exitsOf([a, b], b)).toEqual([]);
  });
});

describe("connectionsOf", () => {
  it("puts everything between two levels in one connection, whichever way it leads", () => {
    const [a, b, c] = [open("a"), open("b"), open("c")];
    a.objects.push(to("stairs", "b"), to("stairs", "b"), pit(1, 1, { x: 3, z: 1 }), to("teleport", "a"));
    b.objects.push(to("stairs", "a"));
    c.objects.push(to("teleport", "a"));
    const all = connectionsOf([a, b, c]);
    expect(all).toEqual([
      { a: "a", b: "b", ways: [{ kind: "stairs", there: 2, back: 1 }, { kind: "pit", there: 1, back: 0 }] },
      { a: "a", b: "c", ways: [{ kind: "teleport", there: 0, back: 1 }] },
    ]);
    expect(all.map(connectionText)).toEqual(["2 stairs, pit", "teleporter"]);
  });
});

describe("levelRows", () => {
  it("orders levels by their distance from the start and keeps the others apart", () => {
    const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((name) => open(name));
    c.objects.push(to("stairs", "b"), to("stairs", "a"));
    a.objects.push(to("stairs", "d"));
    d.objects.push(to("stairs", "c"));
    e.objects.push(to("stairs", "a"));
    expect(levelRows([a, b, c, d, e], "c")).toEqual({ rows: [["c"], ["a", "b"], ["d"]], apart: ["e"] });
    expect(levelRows([a], "nope")).toEqual({ rows: [], apart: ["a"] });
  });
});

it("playerStartOf is the first in project order", () => {
  const [a, b, c] = [open("a"), open("b"), open("c")];
  const start = (id: string): PlacedObject => ({ id, kind: "playerStart", x: 0, z: 0, props: {} });
  expect(playerStartOf([a, b])).toBeNull();
  c.objects.push(start("late"));
  b.objects.push(start("first"));
  expect(playerStartOf([a, b, c])?.object.id).toBe("first");
});
