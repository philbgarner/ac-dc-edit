import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "./registry";
import { disarmBlock, disarmCandidates, disarmChanceOf, disarmSetsOffOf, canDisarmNow, disarmText, reachCells, reachable, type DisarmState } from "./disarm";

const obj = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}, extra: Partial<PlacedObject> = {}): PlacedObject => {
  const def = getTrapType(trapType);
  return { id, kind: "trap", trapType, x, z, props: { ...(def ? defaultProps(def.params) : {}), hidden: false, ...props }, ...extra };
};
const st = (over: Partial<DisarmState> = {}): DisarmState => ({ revealed: false, enabled: true, spent: false, broken: false, disarmed: false, ...over });

describe("disarmChanceOf / disarmSetsOffOf", () => {
  it("defaults to 2 (pits 0), clamps, and falls back on bad values", () => {
    expect(disarmChanceOf(obj("a", "pressurePlate", 0, 0, { disarmChance: undefined }))).toBe(2);
    expect(disarmChanceOf(obj("a", "pit", 0, 0, { disarmChance: undefined }))).toBe(0);
    expect(disarmChanceOf(obj("a", "pressurePlate", 0, 0, { disarmChance: 9 }))).toBe(6);
    expect(disarmChanceOf(obj("a", "pressurePlate", 0, 0, { disarmChance: -1 }))).toBe(0);
    expect(disarmChanceOf(obj("a", "pressurePlate", 0, 0, { disarmChance: "x" }))).toBe(2);
    expect(disarmSetsOffOf(obj("a", "pressurePlate", 0, 0))).toBe(false);
    expect(disarmSetsOffOf(obj("a", "pressurePlate", 0, 0, { disarmSetsOff: true }))).toBe(true);
  });
});

describe("disarmBlock", () => {
  const plate = obj("p", "pressurePlate", 1, 1);
  it("a visible armed trap can be disarmed", () => {
    expect(disarmBlock(plate, st())).toBeNull();
  });
  it("hidden and unrevealed is notVisible, even when also spent or not disarmable", () => {
    const hidden = obj("p", "pressurePlate", 1, 1, { hidden: true });
    expect(disarmBlock(hidden, st())).toBe("notVisible");
    expect(disarmBlock(hidden, st({ spent: true }))).toBe("notVisible");
    expect(disarmBlock(obj("p", "pressurePlate", 1, 1, { hidden: true, disarmChance: 0 }), st())).toBe("notVisible");
    expect(disarmBlock(hidden, st({ revealed: true }))).toBeNull();
  });
  it("chance 0, or a type without the param, is notDisarmable", () => {
    expect(disarmBlock(obj("p", "pressurePlate", 1, 1, { disarmChance: 0 }), st())).toBe("notDisarmable");
    expect(disarmBlock(obj("p", "pit", 1, 1), st())).toBe("notDisarmable");
    expect(disarmBlock(obj("p", "pit", 1, 1, { disarmChance: 3 }), st())).toBeNull();
    for (const t of ["door", "lever", "timer", "receiver", "illusoryWall", "broadcast", "stairs", "wallButton"])
      expect(disarmBlock(obj("x", t, 1, 1), st()), t).toBe("notDisarmable");
    expect(disarmBlock({ id: "m", kind: "monster", x: 1, z: 1, props: {} }, st())).toBe("notDisarmable");
    expect(disarmBlock(plate, undefined)).toBe("notDisarmable");
  });
  it("disarmed, spent or broken is alreadyDisarmed; a disabled trap waiting for a link can be disarmed", () => {
    for (const over of [{ disarmed: true }, { spent: true }, { broken: true }])
      expect(disarmBlock(plate, st(over))).toBe("alreadyDisarmed");
    expect(disarmBlock(plate, st({ enabled: false }))).toBeNull();
  });
  it("a blade is only disarmable while retracted", () => {
    const axe = obj("b", "axeBlade", 1, 1);
    expect(disarmBlock(axe, st())).toBeNull();
    expect(disarmBlock(axe, st(), true)).toBe("notDisarmable");
    expect(disarmBlock(plate, st(), true)).toBeNull();
    expect(disarmBlock(axe, st({ broken: true }))).toBe("alreadyDisarmed");
  });
  it("every blade and hideable trap type has the params, with the right defaults", () => {
    for (const t of ["axeBlade", "serratedDisc", "spikes", "darts", "gas", "glyph", "tripwire", "pressurePlate"]) {
      const params = getTrapType(t)!.params;
      expect(params.find((p) => p.key === "disarmChance"), t).toMatchObject({ type: "int", min: 0, max: 6, default: 2 });
      expect(params.find((p) => p.key === "disarmSetsOff"), t).toMatchObject({ type: "bool", default: false });
    }
  });
});

describe("reachable / disarmCandidates", () => {
  const east = 1;
  const me = { x: 5, z: 5 };
  it("reachCells is the own cell plus the four orthogonal neighbours", () => {
    expect(reachCells(me)).toEqual([{ x: 5, z: 5 }, { x: 5, z: 4 }, { x: 6, z: 5 }, { x: 5, z: 6 }, { x: 4, z: 5 }]);
  });
  it("a cell trap ahead, behind, left, right or underfoot is in reach, whatever the facing", () => {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
      const plate = obj("p", "pressurePlate", me.x + dx, me.z + dz);
      for (const f of [0, 1, 2, 3] as const) expect(reachable(plate, me, f), `${dx},${dz} facing ${f}`).toBe(true);
    }
  });
  it("diagonals and cells two away are not in reach", () => {
    for (const [dx, dz] of [[1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [0, -2], [3, 0]])
      expect(reachable(obj("p", "pressurePlate", me.x + dx, me.z + dz), me, east), `${dx},${dz}`).toBe(false);
  });
  it("a tripwire is in reach when any span cell is one of the 5 cells", () => {
    for (const [a, b] of [[{ x: 2, z: 2 }, { x: 5, z: 2 }], [{ x: 5, z: 2 }, { x: 2, z: 2 }]] as const) {
      const wire = obj("w", "tripwire", a.x, a.z, {}, { to: b });
      expect(reachable(wire, { x: 1, z: 2 }, east)).toBe(true);
      expect(reachable(wire, { x: 6, z: 2 }, 3)).toBe(true);
      expect(reachable(wire, { x: 3, z: 3 }, 0)).toBe(true); // below a middle cell
      expect(reachable(wire, { x: 3, z: 3 }, 2)).toBe(true); // facing away: still beside it
      expect(reachable(wire, { x: 7, z: 2 }, east)).toBe(false);
      expect(reachable(wire, { x: 4, z: 4 }, east)).toBe(false);
    }
  });
  it("a wall trap is in reach only from the cell it is mounted in (any facing), not from a neighbour", () => {
    const darts = obj("d", "darts", 5, 5, {}, { facing: 0 }); // faces north, mounted on the south wall
    expect(reachable(darts, { x: 5, z: 5 }, 2)).toBe(true);
    expect(reachable(darts, { x: 5, z: 5 }, 0)).toBe(true);
    expect(reachable(darts, { x: 5, z: 5 }, east)).toBe(true);
    expect(reachable(darts, { x: 4, z: 5 }, east)).toBe(false); // side neighbour
    expect(reachable(darts, { x: 5, z: 6 }, 0)).toBe(false);
  });
  it("an area trap is in reach through any painted cell", () => {
    const area = obj("a", "pit", 5, 5, {}, { area: [{ x: 6, z: 5 }, { x: 7, z: 5 }] });
    expect(reachable(area, { x: 5, z: 5 }, 0)).toBe(true);
    expect(reachable(area, { x: 6, z: 4 }, 2)).toBe(true);
    expect(reachable(area, { x: 7, z: 6 }, 3)).toBe(true);
    expect(reachable(area, { x: 9, z: 5 }, 3)).toBe(false);
  });
  it("candidates: faced first, then the party's own cell, then the others by id; far ones and non-traps left out", () => {
    const objs: PlacedObject[] = [
      obj("a-side", "pressurePlate", 4, 4),
      obj("b-under", "pressurePlate", 4, 5),
      obj("a-under", "pressurePlate", 4, 5),
      obj("c-left", "pressurePlate", 4, 6),
      obj("z-ahead", "pressurePlate", 5, 5),
      obj("far", "pressurePlate", 9, 9),
      { id: "m", kind: "monster", x: 5, z: 5, props: {} },
    ];
    // Party at 4,5 facing east: 5,5 is faced; 4,4 and 4,6 are its neighbours north and south.
    expect(disarmCandidates(objs, { x: 4, z: 5 }, east).map((o) => o.id)).toEqual(["z-ahead", "a-under", "b-under", "a-side", "c-left"]);
  });
});

describe("canDisarmNow", () => {
  const ctx = { player: { x: 4, z: 5 }, facing: 1 as const };
  const plate = obj("p", "pressurePlate", 5, 5);
  it("true for a visible, armed trap in reach (including a side neighbour)", () => {
    expect(canDisarmNow(plate, st(), ctx)).toBe(true);
    expect(canDisarmNow(obj("p", "pressurePlate", 4, 4), st(), ctx)).toBe(true);
  });
  it("false when hidden and unrevealed, true once revealed", () => {
    const hidden = obj("p", "pressurePlate", 5, 5, { hidden: true });
    expect(canDisarmNow(hidden, st(), ctx)).toBe(false);
    expect(canDisarmNow(hidden, st({ revealed: true }), ctx)).toBe(true);
  });
  it("false for chance 0, disarmed, spent or broken, and no state", () => {
    expect(canDisarmNow(obj("p", "pressurePlate", 5, 5, { disarmChance: 0 }), st(), ctx)).toBe(false);
    for (const over of [{ disarmed: true }, { spent: true }, { broken: true }]) expect(canDisarmNow(plate, st(over), ctx)).toBe(false);
    expect(canDisarmNow(plate, undefined, ctx)).toBe(false);
  });
  it("false for a blade mid-swing, true when retracted", () => {
    const axe = obj("b", "axeBlade", 5, 5);
    expect(canDisarmNow(axe, st(), { ...ctx, swinging: true })).toBe(false);
    expect(canDisarmNow(axe, st(), { ...ctx, swinging: false })).toBe(true);
  });
  it("false when out of reach", () => {
    expect(canDisarmNow(obj("p", "pressurePlate", 6, 5), st(), ctx)).toBe(false);
    expect(canDisarmNow(obj("p", "pressurePlate", 5, 4), st(), ctx)).toBe(false); // diagonal
  });
});

describe("disarmText", () => {
  it("names the trap in lower case", () => {
    expect(disarmText("Tripwire")).toBe("You disarm the tripwire.");
  });
});
