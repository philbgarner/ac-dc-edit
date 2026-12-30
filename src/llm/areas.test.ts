import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { Level } from "../model/types";
import { openAreas, wallDistance } from "./areas";

/** A level from rows of text: # is rock, a digit is an open cell of that room. */
function levelOf(rows: string[]): Level {
  const l = createLevel("Test", rows[0].length, rows.length);
  rows.forEach((row, z) => [...row].forEach((ch, x) => {
    if (ch === "#") return;
    l.cells.solid[z * l.width + x] = 0;
    l.cells.roomId[z * l.width + x] = Number(ch);
  }));
  return l;
}

// Four 3x3 alcoves off a one-wide shaft, as in a crypt, with a hall along the bottom.
const CRYPT = levelOf([
  "#########",
  "#111#111#",
  "#1111111#",
  "#111#111#",
  "####1####",
  "#111#111#",
  "#1111111#",
  "#111#111#",
  "####1####",
  "#1111111#",
  "#########",
]);

describe("wallDistance", () => {
  it("counts steps to the nearest rock, diagonals too, and the level's edge as rock", () => {
    const d = wallDistance(levelOf(["11111", "11111", "11111", "11111", "11111"]));
    expect([...d.slice(10, 15)]).toEqual([1, 2, 3, 2, 1]);
    const c = wallDistance(CRYPT);
    expect([c[0], c[1 * 9 + 1], c[2 * 9 + 2], c[2 * 9 + 4]]).toEqual([0, 1, 2, 1]);
  });
});

describe("openAreas", () => {
  it("finds each alcove and leaves the passages out", () => {
    const areas = openAreas(CRYPT, 1);
    expect(areas.map((a) => a.length)).toEqual([9, 9, 9, 9]);
    expect(areas.flat().some((c) => c.x === 4 || c.z === 9)).toBe(false);
  });
  it("gives a plain room as one area, a one-wide passage as none, and only the room asked for", () => {
    const l = levelOf(["########", "#111122#", "#111122#", "#111122#", "########"]);
    const [area, ...rest] = openAreas(l, 1);
    expect(rest).toEqual([]);
    expect(area).toHaveLength(12);
    expect(openAreas(levelOf(["#####", "#111#", "#####"]), 1)).toEqual([]);
  });
  it("splits an irregular cave at its narrows, with no cell in two areas", () => {
    const l = levelOf(["##########", "#1111#####", "#11111#11#", "#111111111", "#1111##111", "#####11111", "##########"]);
    const areas = openAreas(l, 1);
    expect(areas.length).toBeGreaterThanOrEqual(2);
    const keys = areas.flat().map((c) => c.z * 10 + c.x);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
