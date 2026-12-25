import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { getTrapType } from "./registry";
import { detectChanceOf, detectRoll, facedBy, isHiddenTrap, isSpottable, isVisibleToParty, spotText } from "./detect";

const obj = (trapType: string, x: number, z: number, props: Record<string, unknown> = {}, extra: Partial<PlacedObject> = {}): PlacedObject =>
  ({ id: "t", kind: "trap", trapType, x, z, props, ...extra });
const st = (over: Partial<{ revealed: boolean; spent: boolean; broken: boolean }> = {}) => ({ revealed: false, spent: false, broken: false, ...over });
/** An rng returning one fixed die result, counting its calls. */
const dieRng = (roll: number) => { let calls = 0; return Object.assign(() => (calls++, (roll - 1) / 6 + 0.01), { calls: () => calls }); };

describe("isVisibleToParty", () => {
  it("hidden traps are visible only once revealed; everything else always is", () => {
    const hidden = obj("pressurePlate", 1, 1, { hidden: true });
    expect(isVisibleToParty(hidden, st())).toBe(false);
    expect(isVisibleToParty(hidden, undefined)).toBe(false);
    expect(isVisibleToParty(hidden, st({ revealed: true }))).toBe(true);
    expect(isVisibleToParty(obj("pressurePlate", 1, 1, { hidden: false }), st())).toBe(true);
    expect(isVisibleToParty({ id: "c", kind: "decoration", x: 0, z: 0, props: { hidden: true } }, st())).toBe(true);
    expect(isHiddenTrap(hidden)).toBe(true);
  });

  it("an illusory wall is never a hidden trap, even with Hidden on", () => {
    const wall = obj("illusoryWall", 1, 1, { hidden: true });
    expect(isHiddenTrap(wall)).toBe(false);
    expect(isSpottable(wall, st())).toBe(false);
  });
});

describe("isSpottable", () => {
  it("needs a hidden, unseen, unspent, unbroken trap", () => {
    const hidden = obj("pressurePlate", 1, 1, { hidden: true });
    expect(isSpottable(hidden, st())).toBe(true);
    expect(isSpottable(hidden, st({ revealed: true }))).toBe(false);
    expect(isSpottable(hidden, st({ spent: true }))).toBe(false);
    expect(isSpottable(hidden, st({ broken: true }))).toBe(false);
    expect(isSpottable(obj("pressurePlate", 1, 1, {}), st())).toBe(false);
    expect(isSpottable(obj("sea", 1, 1, { hidden: true }), st())).toBe(false);
  });
});

describe("isSpottable for tripwires", () => {
  it("a snapped tripwire (spent, or at its Max activations) can't be spotted", () => {
    const wire = obj("tripwire", 1, 1, { hidden: true, maxActivations: 2 }, { to: { x: 4, z: 1 } });
    expect(isSpottable(wire, { ...st(), activations: 1 })).toBe(true);
    expect(isSpottable(wire, { ...st(), activations: 2 })).toBe(false);
    expect(isSpottable(wire, st({ spent: true }))).toBe(false);
  });
});

describe("detectRoll", () => {
  it("chance 0 never and 6 always detect, using no rng", () => {
    const r = dieRng(1);
    expect(detectRoll(0, r)).toBe(false);
    expect(detectRoll(6, r)).toBe(true);
    expect(r.calls()).toBe(0);
  });
  it("a roll equal to the chance detects, one above doesn't", () => {
    expect(detectRoll(3, dieRng(3))).toBe(true);
    expect(detectRoll(3, dieRng(4))).toBe(false);
  });
});

describe("detectChanceOf", () => {
  it("defaults to 2 and clamps to 0-6", () => {
    expect(detectChanceOf(obj("pressurePlate", 0, 0))).toBe(2);
    expect(detectChanceOf(obj("pressurePlate", 0, 0, { detectChance: "x" }))).toBe(2);
    expect(detectChanceOf(obj("pressurePlate", 0, 0, { detectChance: 9 }))).toBe(6);
    expect(detectChanceOf(obj("pressurePlate", 0, 0, { detectChance: -3 }))).toBe(0);
    expect(detectChanceOf(obj("pressurePlate", 0, 0, { detectChance: 4 }))).toBe(4);
  });
});

describe("facedBy", () => {
  const plate = obj("pressurePlate", 5, 5);
  it("the faced cell counts; facing away or two cells off doesn't", () => {
    expect(facedBy(plate, { x: 4, z: 5 }, 1)).toBe(true);
    expect(facedBy(plate, { x: 4, z: 5 }, 3)).toBe(false);
    expect(facedBy(plate, { x: 3, z: 5 }, 1)).toBe(false);
  });
  it("an area trigger counts when any covered cell is faced", () => {
    const area = obj("areaTrigger", 9, 9, {}, { area: [{ x: 5, z: 5 }, { x: 6, z: 5 }] });
    expect(facedBy(area, { x: 6, z: 6 }, 0)).toBe(true);
    expect(facedBy(area, { x: 6, z: 7 }, 0)).toBe(false);
  });
  it("a tripwire counts for every cell along its span", () => {
    const wire = obj("tripwire", 2, 2, {}, { to: { x: 6, z: 2 } });
    expect(facedBy(wire, { x: 4, z: 3 }, 0)).toBe(true);
    expect(facedBy(wire, { x: 4, z: 4 }, 0)).toBe(false);
  });
  it("a wall trap counts from its own cell facing the wall it is mounted on (opposite its Facing) only", () => {
    const darts = obj("darts", 5, 5, {}, { facing: 1 });
    expect(facedBy(darts, { x: 5, z: 5 }, 3)).toBe(true);
    expect(facedBy(darts, { x: 5, z: 5 }, 1)).toBe(false);
    expect(facedBy(darts, { x: 4, z: 5 }, 1)).toBe(false);
  });
});

describe("spotText", () => {
  it("uses the lower-cased label with its article", () => {
    expect(spotText(obj("pressurePlate", 0, 0))).toBe("You spot a pressure plate.");
    expect(spotText(obj("areaTrigger", 0, 0))).toBe("You spot an area / room trigger.");
  });
});

describe("wiring", () => {
  it("is never spotted, whatever its Hidden and Detect chance say", () => {
    for (const type of ["broadcast", "ending", "questToken", "receiver", "sea", "timer", "tokenTrigger", "voice"]) {
      expect(getTrapType(type), type).toBeDefined();
      expect(isSpottable(obj(type, 1, 1, { hidden: true, detectChance: 6 }), st()), type).toBe(false);
    }
  });
});
