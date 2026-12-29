import { describe, expect, it } from "vitest";
import { applyBrush, cellIndex, createLevel, defaultBrush } from "./ops";
import { CAP_CEILING_HEIGHT, CAP_STEP, capY, rockCapCells, TOP_NONE, topHeightAt, topHeightByte, topIndexFor, topStackAt, topStatus } from "./cellTops";
import type { Level } from "./types";

/** A 6x6 level with a 2x2 room dug at (2..3, 2..3). */
function room(): Level {
  const l = createLevel("L", 6, 6);
  applyBrush(l, [{ x: 2, z: 2 }, { x: 3, z: 2 }, { x: 2, z: 3 }, { x: 3, z: 3 }], defaultBrush());
  return l;
}

describe("topStackAt", () => {
  it("is None everywhere in an old level (no layer value, no level default, no pack role)", () => {
    const l = room();
    for (let i = 0; i < 36; i++) expect(topStackAt(l, [], i)).toBeNull();
  });

  it("puts the cell stack over the level default", () => {
    const l = room();
    l.defaultTextures = { topTile: "base" };
    const tiles = [["moss", "crack"]];
    const i = cellIndex(l, 0, 0);
    l.cells.topTile[i] = 1;
    expect(topStackAt(l, tiles, i)).toEqual(["base", "moss", "crack"]);
    expect(topStackAt(l, tiles, cellIndex(l, 2, 2))).toEqual(["base"]);
  });

  it("an unset level default inherits the pack role; a null one is None", () => {
    const l = room();
    const i = cellIndex(l, 2, 2);
    expect(topStackAt(l, [], i, "pack")).toEqual(["pack"]);
    l.defaultTextures = { topTile: null };
    expect(topStackAt(l, [], i, "pack")).toBeNull();
    // A cell's own stack still shows over a None default.
    l.cells.topTile[i] = 1;
    expect(topStackAt(l, [["own"]], i, "pack")).toEqual(["own"]);
  });

  it("an unset or empty pack role is None", () => {
    const l = room();
    expect(topStackAt(l, [], 0, undefined)).toBeNull();
    expect(topStackAt(l, [], 0, "")).toBeNull();
  });

  it("a cell set to None (255) draws nothing whatever the defaults", () => {
    const l = room();
    l.defaultTextures = { topTile: "base" };
    const i = cellIndex(l, 1, 1);
    l.cells.topTile[i] = TOP_NONE;
    expect(topStackAt(l, [], i, "pack")).toBeNull();
  });

  it("drops names the atlas lacks", () => {
    const l = room();
    l.defaultTextures = { topTile: "gone" };
    const i = cellIndex(l, 0, 0);
    l.cells.topTile[i] = 1;
    const has = (n: string) => n !== "gone" && n !== "missing";
    expect(topStackAt(l, [["missing", "ok"]], i, "pack", has)).toEqual(["ok"]);
    expect(topStackAt(l, [["missing"]], i, "pack", has)).toBeNull();
    // A missing level default doesn't fall back to the pack role.
    expect(topStackAt(l, [], cellIndex(l, 2, 2), "pack", has)).toBeNull();
  });

  it("keeps at most 4 layers, losing the default first", () => {
    const l = room();
    l.defaultTextures = { topTile: "base" };
    const i = cellIndex(l, 0, 0);
    l.cells.topTile[i] = 1;
    expect(topStackAt(l, [["a", "b", "c", "d"]], i)).toEqual(["a", "b", "c", "d"]);
    expect(topStackAt(l, [["a", "b", "c"]], i)).toEqual(["base", "a", "b", "c"]);
  });

  it("works on a level without the layer (older shape)", () => {
    const l = room();
    (l.cells as Partial<Level["cells"]>).topTile = undefined;
    expect(topStackAt(l, [], 0, "pack")).toEqual(["pack"]);
  });
});

describe("topIndexFor", () => {
  it("maps null to None, [] to inherit and a stack to its index", () => {
    const tiles: string[][] = [];
    expect(topIndexFor(tiles, null)).toBe(TOP_NONE);
    expect(topIndexFor(tiles, [])).toBe(0);
    expect(topIndexFor(tiles, ["a"])).toBe(1);
    expect(topIndexFor(tiles, ["a"])).toBe(1);
    expect(tiles).toEqual([["a"]]);
  });

  it("never gives 255 for a real stack: an older project's 255th stack falls back to inherit", () => {
    const tiles: string[][] = Array.from({ length: 255 }, (_, i) => [`t${i}`]);
    expect(topIndexFor(tiles, ["t254"])).toBe(0);
    expect(topIndexFor(tiles, ["t253"])).toBe(254);
    const lv = createLevel("L", 2, 1);
    const brush = defaultBrush();
    brush.topTile = { enabled: true, value: ["t254"] };
    lv.cells.topTile[0] = 7;
    applyBrush(lv, [{ x: 0, z: 0 }], brush, tiles);
    expect(lv.cells.topTile[cellIndex(lv, 0, 0)]).toBe(0);
  });
});

describe("capY", () => {
  it("counts open sky as the base ceiling height, for the cell and for the rock beside it", () => {
    const l = room();
    l.cells.ceilH[cellIndex(l, 2, 2)] = -128;
    expect(capY(l, 2, 2)).toBe(CAP_CEILING_HEIGHT);
    expect(capY(l, 2, 1)).toBe(CAP_CEILING_HEIGHT);
  });

  it("puts an open cell's cap at its own ceiling (raised or lowered)", () => {
    const l = room();
    const i = cellIndex(l, 2, 2);
    expect(capY(l, 2, 2)).toBe(CAP_CEILING_HEIGHT);
    l.cells.ceilH[i] = -2; // raised
    expect(capY(l, 2, 2)).toBe(CAP_CEILING_HEIGHT + 2 * CAP_STEP);
    l.cells.ceilH[i] = 3; // lowered
    expect(capY(l, 2, 2)).toBe(CAP_CEILING_HEIGHT - 3 * CAP_STEP);
  });

  it("puts a solid cell's cap at the highest ceiling among its open neighbours", () => {
    const l = room();
    l.cells.ceilH[cellIndex(l, 2, 2)] = -2;
    l.cells.ceilH[cellIndex(l, 3, 2)] = 1;
    // (2, 1) borders (2, 2) only.
    expect(capY(l, 2, 1)).toBe(CAP_CEILING_HEIGHT + 2 * CAP_STEP);
    // (3, 1) borders (3, 2) only (lowered).
    expect(capY(l, 3, 1)).toBe(CAP_CEILING_HEIGHT - CAP_STEP);
    // A diagonal neighbour doesn't count: (1, 1) has no open N/S/W/E neighbour.
    expect(capY(l, 1, 1)).toBe(CAP_CEILING_HEIGHT);
  });

  it("puts an isolated solid cell's cap at the base ceiling", () => {
    const l = createLevel("L", 3, 3);
    expect(capY(l, 1, 1)).toBe(CAP_CEILING_HEIGHT);
    expect(capY(l, 0, 0)).toBe(CAP_CEILING_HEIGHT);
  });
});

describe("a rock top's own height", () => {
  it("wins over the ceilings beside it; 0 is the base ceiling, not automatic", () => {
    const l = room();
    l.cells.ceilH[cellIndex(l, 2, 2)] = -2;
    const i = cellIndex(l, 2, 1);
    expect(topHeightAt(l, i)).toBeNull();
    l.cells.topH[i] = topHeightByte(-5);
    expect(capY(l, 2, 1)).toBe(CAP_CEILING_HEIGHT + 5 * CAP_STEP);
    l.cells.topH[i] = topHeightByte(0);
    expect(topHeightAt(l, i)).toBe(0);
    expect(capY(l, 2, 1)).toBe(CAP_CEILING_HEIGHT);
    l.cells.topH[i] = topHeightByte(null);
    expect(capY(l, 2, 1)).toBe(CAP_CEILING_HEIGHT + 2 * CAP_STEP);
    expect(topHeightByte(-999)).toBe(64);
  });

  it("means nothing on an open cell, and shows in the hover status", () => {
    const l = room();
    l.cells.topH[cellIndex(l, 2, 2)] = topHeightByte(-5);
    l.cells.topH[cellIndex(l, 2, 1)] = topHeightByte(-5);
    expect(capY(l, 2, 2)).toBe(CAP_CEILING_HEIGHT);
    expect(topStatus(l, [], cellIndex(l, 2, 2))).toBe("");
    expect(topStatus(l, [], cellIndex(l, 2, 1))).toBe(" · top height -5");
  });
});

describe("rockCapCells", () => {
  it("lists only the solid cells whose top is None, at their cap height", () => {
    const l = room();
    l.cells.ceilH[cellIndex(l, 2, 2)] = -2;
    expect(rockCapCells(l, [])).toHaveLength(32);
    l.cells.topTile[cellIndex(l, 2, 1)] = 1;
    const caps = rockCapCells(l, [["t"]]);
    expect(caps).toHaveLength(31);
    expect(caps.some((c) => c.x === 2 && c.z === 1)).toBe(false);
    expect(caps.find((c) => c.x === 1 && c.z === 2)!.y).toBe(CAP_CEILING_HEIGHT + 2 * CAP_STEP);
    // A pack role tops every rock except cells set to None.
    l.cells.topTile[cellIndex(l, 0, 0)] = TOP_NONE;
    expect(rockCapCells(l, [["t"]], "pack")).toEqual([{ x: 0, z: 0, y: CAP_CEILING_HEIGHT }]);
  });
});

describe("topStatus", () => {
  it("describes the cell's own top", () => {
    const l = room();
    expect(topStatus(l, [], 0)).toBe("");
    l.cells.topTile[0] = TOP_NONE;
    expect(topStatus(l, [], 0)).toBe(" · top none");
    l.cells.topTile[0] = 1;
    expect(topStatus(l, [["a", "b"]], 0)).toBe(" · top a+b");
    l.cells.topTile[0] = 9; // dangling index
    expect(topStatus(l, [["a"]], 0)).toBe("");
  });
});
