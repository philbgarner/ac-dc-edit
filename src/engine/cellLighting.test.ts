/** atomic-core's light map, as placed lights use it (atomic-core has no test runner of its own). */
import { describe, expect, it } from "vitest";
import { computeCellLighting, sampleCellLighting, type CellLight, type CellLightKind } from "atomic-core";

/** `#` rock, `.` open, `n`/`e` a closed door passed north-south / east-west. */
const KINDS: Record<string, CellLightKind> = { "#": "solid", ".": "open", n: "doorNS", e: "doorEW" };
const lightAt = (x: number, z: number, over: Partial<CellLight> = {}): CellLight => ({ x, z, color: [1, 1, 1], brightness: 1, radius: 6, ...over });

function lit(rows: string[], lights: CellLight[]) {
  const w = rows[0].length, h = rows.length;
  const map = new Float32Array(w * h * 16);
  computeCellLighting(map, w, h, lights, (x, z) => KINDS[rows[z][x]]);
  /** One corner's red: k 0 NW, 1 NE, 2 SW, 3 SE. */
  const corner = (x: number, z: number, k: number) => map[((2 * z + (k >> 1)) * 2 * w + 2 * x + (k & 1)) * 4];
  return { map, w, h, corner, sum: (x: number, z: number) => [0, 1, 2, 3].reduce((n, k) => n + corner(x, z, k), 0), at: (x: number, z: number) => sampleCellLighting(map, w, h, x, z)[0] };
}

const ROOMS = [
  "#########",
  "#...#...#",
  "#...#...#",
  "#...#...#",
  "#########",
];

describe("computeCellLighting", () => {
  it("is dark without lights", () => {
    const { map } = lit(ROOMS, []);
    expect(map.every((v, i) => (i % 4 === 3 ? v === 1 : v === 0))).toBe(true);
  });

  it("a wall one cell thick keeps the far room dark", () => {
    const r = lit(ROOMS, [lightAt(3, 2)]);
    expect(r.sum(2, 2)).toBeGreaterThan(0);
    for (let z = 1; z < 4; z++) for (let x = 5; x < 8; x++) expect(r.sum(x, z)).toBe(0);
  });

  it("doesn't leak through a diagonal gap", () => {
    const r = lit(["######", "#..###", "#..###", "###..#", "###..#", "######"], [lightAt(2, 2)]);
    expect(r.sum(1, 1)).toBeGreaterThan(0);
    for (const [x, z] of [[3, 3], [4, 3], [3, 4], [4, 4]]) expect(r.sum(x, z)).toBe(0);
  });

  it("open neighbours agree on their shared corners", () => {
    const rows = ["##########", "#...#....#", "#.#...##.#", "#...#....#", "##.###.#.#", "#........#", "##########"];
    const r = lit(rows, [lightAt(1, 1), lightAt(6, 3, { radius: 3.5, brightness: 1.7 }), lightAt(4, 5)]);
    let pairs = 0;
    for (let z = 0; z < r.h; z++) for (let x = 0; x < r.w; x++) {
      if (rows[z][x] !== ".") continue;
      if (rows[z][x + 1] === ".") { pairs++; for (const k of [0, 2]) expect(r.corner(x, z, k + 1)).toBeCloseTo(r.corner(x + 1, z, k), 6); }
      if (rows[z + 1][x] === ".") { pairs++; for (const k of [0, 1]) expect(r.corner(x, z, k + 2)).toBeCloseTo(r.corner(x, z + 1, k), 6); }
    }
    expect(pairs).toBeGreaterThan(30);
  });

  it("a closed door blocks the light and an open one lets it through", () => {
    const rows = (door: string) => ["#######", `#..${door}..#`, "#######"];
    const shut = lit(rows("e"), [lightAt(2, 1)]), open = lit(rows("."), [lightAt(2, 1)]);
    expect(shut.sum(4, 1)).toBe(0);
    expect(open.sum(4, 1)).toBeGreaterThan(0);
    // The door cell itself: lit on the light's side of the pane, dark on the other.
    expect(shut.at(3.25, 1.5)).toBeGreaterThan(0);
    expect(shut.at(3.75, 1.5)).toBe(0);
  });

  it("falls steadily to 0 at the radius, and lights add up", () => {
    const rows = ["############", ...Array.from({ length: 5 }, () => "#..........#"), "############"];
    const one = lit(rows, [lightAt(1, 3, { radius: 5 })]);
    const values = [2, 3, 4, 5, 6, 7, 8].map((x) => one.at(x + 0.5, 3.5));
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeLessThanOrEqual(values[i - 1]);
    expect(values[0]).toBeGreaterThan(values[3]);
    expect(one.at(8.5, 3.5)).toBe(0);
    const two = lit(rows, [lightAt(1, 3, { radius: 5 }), lightAt(5, 3, { radius: 5 })]), other = lit(rows, [lightAt(5, 3, { radius: 5 })]);
    expect(two.at(3.5, 3.5)).toBeCloseTo(one.at(3.5, 3.5) + other.at(3.5, 3.5), 5);
  });

  it("ignores a light outside the grid, with no radius or with a bad brightness", () => {
    const { map } = lit(ROOMS, [lightAt(-1, 2), lightAt(20, 2), lightAt(2, 2, { radius: 0 }), lightAt(2, 2, { brightness: NaN })]);
    expect(map.some((v, i) => i % 4 !== 3 && v !== 0)).toBe(false);
  });
});
