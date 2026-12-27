import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { Facing, Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { ambushTemplates, restParamsOf, restPointToUse, restRefusal, restShare, usesLeft } from "./rest";

const rest = (id: string, x: number, z: number, props: Record<string, unknown> = {}, facing?: Facing): PlacedObject =>
  ({ id, kind: "trap", trapType: "restPoint", x, z, ...(facing !== undefined ? { facing } : {}), props: { ...defaultProps(getTrapType("restPoint")!.params), ...props } });
const monster = (id: string, dormant: string): PlacedObject => ({ id, kind: "monster", x: 1, z: 1, props: { type: "goblin", dormant } });

/** A 10×10 level with a corridor z = 5, x 1..8. */
function corridor(objects: PlacedObject[]): Level {
  const l = createLevel("T", 10, 10);
  for (let x = 1; x <= 8; x++) l.cells.solid[5 * 10 + x] = 0;
  l.objects = objects;
  return l;
}

describe("restParamsOf", () => {
  it("defaults to 6 turns, full heal, unlimited uses, 1 in 6", () => {
    expect(restParamsOf({ props: {} })).toEqual({ turns: 6, turnMs: 500, heal: "", uses: 0, ambushChance: 1 });
    expect(restParamsOf(rest("r", 1, 1))).toEqual({ turns: 6, turnMs: 500, heal: "", uses: 0, ambushChance: 1 });
  });
  it("rounds and clamps to the param ranges; bad dice heal fully", () => {
    expect(restParamsOf({ props: { turns: 99.4, turnMs: 9e9, heal: " 2d4 ", uses: -3, ambushChance: 9.6 } })).toEqual({ turns: 99, turnMs: 60000, heal: "2d4", uses: 0, ambushChance: 6 });
    expect(restParamsOf({ props: { turns: 0.2, turnMs: -5, heal: "lots", uses: 4.4, ambushChance: -1 } })).toEqual({ turns: 1, turnMs: 0, heal: "", uses: 4, ambushChance: 0 });
    expect(restParamsOf({ props: { turns: Number.NaN, turnMs: "1", heal: 5, uses: "2", ambushChance: Infinity } })).toEqual({ turns: 6, turnMs: 500, heal: "", uses: 0, ambushChance: 1 });
  });
});

describe("the turns param", () => {
  it("has no cap: any number of turns stays as authored", () => {
    for (const turns of [25, 1000, 100_000]) expect(restParamsOf({ props: { turns } }).turns).toBe(turns);
    // The number field falls back to 999 without a max of its own.
    expect(getTrapType("restPoint")!.params.find((p) => p.key === "turns")!.max).toBeGreaterThan(1e9);
  });
});

describe("usesLeft", () => {
  it("is null when unlimited, else never below 0", () => {
    expect(usesLeft(0, 5)).toBeNull();
    expect(usesLeft(3, 1)).toBe(2);
    expect(usesLeft(1, 4)).toBe(0);
  });
});

describe("restShare", () => {
  it("sums to the total over the turns, never negative", () => {
    for (const total of [0, 1, 5, 7, 13, 40]) {
      for (const turns of [1, 3, 6, 24]) {
        let sum = 0;
        for (let t = 1; t <= turns; t++) {
          const s = restShare(total, turns, t);
          expect(s).toBeGreaterThanOrEqual(0);
          sum += s;
        }
        expect(sum).toBe(total);
      }
    }
    expect([1, 2, 3, 4, 5, 6].map((t) => restShare(6, 6, t))).toEqual([1, 1, 1, 1, 1, 1]);
  });
});

describe("ambushTemplates", () => {
  it("lists the dormant monsters linked from the rest point, in link order, once each", () => {
    const l = corridor([rest("r", 2, 5), monster("a", "absent"), monster("b", "inert"), monster("awake", "no"), rest("r2", 3, 5)]);
    l.links = [
      { id: "1", from: "r", to: "b", action: "activate" },
      { id: "2", from: "r", to: "awake", action: "activate" },
      { id: "3", from: "r", to: "a", action: "activate" },
      { id: "4", from: "r", to: "b", action: "activate" },
      { id: "5", from: "r2", to: "a", action: "activate" },
      { id: "6", from: "r", to: "r2", action: "activate" },
      { id: "7", from: "r", to: "gone", action: "activate" },
    ];
    expect(ambushTemplates(l, "r").map((o) => o.id)).toEqual(["b", "a"]);
    expect(ambushTemplates(l, "r2").map((o) => o.id)).toEqual(["a"]);
    expect(ambushTemplates(l, "none")).toEqual([]);
  });
});

describe("restRefusal", () => {
  const ok = { engaged: false, hurt: false, usesLeft: null };
  it("checks engaged, hurt, then uses", () => {
    expect(restRefusal(ok)).toBeNull();
    expect(restRefusal({ ...ok, engaged: true, hurt: true, usesLeft: 0 })).toBe("combat");
    expect(restRefusal({ ...ok, hurt: true, usesLeft: 0 })).toBe("damaged");
    expect(restRefusal({ ...ok, usesLeft: 0 })).toBe("used");
    expect(restRefusal({ ...ok, usesLeft: 2 })).toBeNull();
  });
});

describe("restPointToUse", () => {
  it("a billboard answers its own cell, near or remote", () => {
    const l = corridor([rest("r", 4, 5)]);
    expect(restPointToUse({ level: l, target: { x: 4, z: 5 }, player: { x: 3, z: 5 }, remote: false, faceBusy: false })?.id).toBe("r");
    expect(restPointToUse({ level: l, target: { x: 4, z: 5 }, player: { x: 1, z: 5 }, remote: true, faceBusy: false })?.id).toBe("r");
    expect(restPointToUse({ level: l, target: { x: 5, z: 5 }, player: { x: 4, z: 5 }, remote: true, faceBusy: false })).toBeUndefined();
  });

  it("a wall one answers its mount wall from its cell, and from afar only when listed", () => {
    // Facing south (2): mounted on the north wall, cell (4, 4) is solid.
    const l = corridor([rest("r", 4, 5, { display: "wall" }, 2)]);
    const wall = { x: 4, z: 4 };
    expect(restPointToUse({ level: l, target: wall, player: { x: 4, z: 5 }, remote: false, faceBusy: false })?.id).toBe("r");
    expect(restPointToUse({ level: l, target: { x: 4, z: 5 }, player: { x: 3, z: 5 }, remote: false, faceBusy: false })?.id).toBe("r");
    expect(restPointToUse({ level: l, target: wall, player: { x: 3, z: 5 }, remote: false, faceBusy: false })).toBeUndefined();
    expect(restPointToUse({ level: l, target: wall, player: { x: 2, z: 5 }, remote: true, wallIds: ["r"], faceBusy: false })?.id).toBe("r");
    expect(restPointToUse({ level: l, target: wall, player: { x: 2, z: 5 }, remote: true, wallIds: [], faceBusy: false })).toBeUndefined();
    expect(restPointToUse({ level: l, target: wall, player: { x: 2, z: 5 }, remote: true, faceBusy: false })).toBeUndefined();
  });

  it("a wall one with no solid wall behind it falls back to a billboard", () => {
    // Facing north (0): mounted on the south wall... but make that cell open.
    const l = corridor([rest("r", 4, 5, { display: "wall" }, 0)]);
    l.cells.solid[6 * 10 + 4] = 0;
    expect(restPointToUse({ level: l, target: { x: 4, z: 6 }, player: { x: 4, z: 5 }, remote: false, faceBusy: true })).toBeUndefined();
    expect(restPointToUse({ level: l, target: { x: 4, z: 5 }, player: { x: 1, z: 5 }, remote: true, faceBusy: false })?.id).toBe("r");
  });

  it("uses one underfoot unless remote or the faced cell is busy; the last in object order wins", () => {
    const l = corridor([rest("a", 4, 5), rest("b", 4, 5)]);
    expect(restPointToUse({ level: l, target: { x: 5, z: 5 }, player: { x: 4, z: 5 }, remote: false, faceBusy: false })?.id).toBe("b");
    expect(restPointToUse({ level: l, target: { x: 5, z: 5 }, player: { x: 4, z: 5 }, remote: false, faceBusy: true })).toBeUndefined();
    expect(restPointToUse({ level: l, target: { x: 5, z: 5 }, player: { x: 4, z: 5 }, remote: true, faceBusy: false })).toBeUndefined();
    expect(restPointToUse({ level: l, target: { x: 4, z: 5 }, player: { x: 3, z: 5 }, remote: false, faceBusy: false })?.id).toBe("b");
  });
});
