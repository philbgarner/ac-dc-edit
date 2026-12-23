import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "./registry";
import { isMagical, magicTargets, NO_MAGIC_TEXT, seeThroughText, type MagicState } from "./detectMagic";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });

const fresh = (over: Partial<MagicState> = {}): MagicState =>
  ({ enabled: true, illusionRevealed: false, revealed: false, spent: false, broken: false, disarmed: false, activations: 0, ...over });

/** Targets with every object in a fresh state (or `states[id]`), reaching every cell unless `inReach` says otherwise. */
const targets = (objs: PlacedObject[], states: Record<string, Partial<MagicState>> = {}, inReach: (x: number, z: number) => boolean = () => true) => {
  const t = magicTargets(objs, (id) => (objs.some((o) => o.id === id) ? fresh(states[id]) : undefined), inReach);
  return { walls: t.walls.map((o) => o.id), traps: t.traps.map((o) => o.id), illusions: t.illusions.map((o) => o.id) };
};

describe("isMagical", () => {
  it("a stored boolean wins", () => {
    expect(isMagical(trap("g", "glyph", 0, 0, { magical: false }))).toBe(false);
    expect(isMagical(trap("p", "pit", 0, 0, { magical: true }))).toBe(true);
  });

  it("missing or not a boolean falls back to the type default", () => {
    const bare = (trapType: string, magical?: unknown): PlacedObject => ({ id: "x", kind: "trap", trapType, x: 0, z: 0, props: magical === undefined ? {} : { magical } });
    expect(isMagical(bare("glyph"))).toBe(true);
    expect(isMagical(bare("teleport"))).toBe(true);
    expect(isMagical(bare("flash"))).toBe(true);
    expect(isMagical(bare("illusionMonster"))).toBe(true);
    expect(isMagical(bare("pit"))).toBe(false);
    expect(isMagical(bare("glyph", "no"))).toBe(true);
    expect(isMagical(bare("pit", 1))).toBe(false);
    expect(isMagical(bare("nonsense"))).toBe(false);
  });

  it("an illusory wall and a non-trap are never magical", () => {
    expect(isMagical(trap("w", "illusoryWall", 0, 0, { magical: true }))).toBe(false);
    expect(isMagical({ kind: "decoration", props: { magical: true } })).toBe(false);
  });
});

describe("magicTargets", () => {
  it("a detect magic wall that still stands is a target; touch, never, open and disabled walls are not", () => {
    const objs = [
      trap("dm", "illusoryWall", 1, 1, { dispelledBy: "detect magic" }),
      trap("barrier", "illusoryWall", 2, 1, { dispelledBy: "detect magic", startsRevealed: true }),
      trap("touch", "illusoryWall", 3, 1, { dispelledBy: "touch" }),
      trap("never", "illusoryWall", 4, 1, { dispelledBy: "never" }),
      trap("open", "illusoryWall", 5, 1, { dispelledBy: "detect magic", blocksMovement: false }),
      trap("off", "illusoryWall", 6, 1, { dispelledBy: "detect magic" }),
    ];
    const t = targets(objs, { barrier: { illusionRevealed: true }, open: { illusionRevealed: true }, off: { enabled: false } });
    expect(t.walls).toEqual(["dm", "barrier"]);
  });

  it("a hidden magical trap is a target; a visible, revealed, spent, broken or non-magical one is not", () => {
    const objs = [
      trap("g", "glyph", 1, 1, { hidden: true }),
      trap("vis", "glyph", 2, 1, { hidden: false }),
      trap("seen", "glyph", 3, 1, { hidden: true }),
      trap("spent", "glyph", 4, 1, { hidden: true }),
      trap("broken", "glyph", 5, 1, { hidden: true }),
      trap("plate", "pressurePlate", 6, 1, { hidden: true }),
      trap("off", "flash", 7, 1, { hidden: true }),
    ];
    const t = targets(objs, { seen: { revealed: true }, spent: { spent: true }, broken: { broken: true }, off: { enabled: false } });
    expect(t.traps).toEqual(["g", "off"]); // a disabled trap still counts
  });

  it("an area trigger counts when any footprint cell is in reach", () => {
    const area = { ...trap("a", "areaTrigger", 1, 1, { hidden: true, magical: true }), area: [{ x: 8, z: 8 }] };
    expect(targets([area], {}, (x, z) => x === 8 && z === 8).traps).toEqual(["a"]);
    expect(targets([area], {}, (x, z) => x === 9 && z === 9).traps).toEqual([]);
  });

  it("an Illusory monster is a target hidden or not, but not disarmed, spent or with Magical off", () => {
    const objs = [
      trap("hid", "illusionMonster", 1, 1, { hidden: true }),
      trap("vis", "illusionMonster", 2, 1, { hidden: false }),
      trap("dis", "illusionMonster", 3, 1),
      trap("spent", "illusionMonster", 4, 1),
      trap("mundane", "illusionMonster", 5, 1, { magical: false }),
    ];
    const t = targets(objs, { dis: { disarmed: true }, spent: { spent: true } });
    expect(t.illusions).toEqual(["hid", "vis"]);
    expect(t.traps).toEqual([]); // never also spotted as a plain trap
  });

  it("ignores cells out of reach and objects without state", () => {
    const objs = [trap("w", "illusoryWall", 1, 1, { dispelledBy: "detect magic" }), trap("g", "glyph", 2, 2, { hidden: true }), trap("m", "illusionMonster", 3, 3)];
    expect(targets(objs, {}, () => false)).toEqual({ walls: [], traps: [], illusions: [] });
    expect(magicTargets(objs, () => undefined, () => true)).toEqual({ walls: [], traps: [], illusions: [] });
  });

  it("keeps placement order within each list", () => {
    const objs = [
      trap("g2", "glyph", 5, 1, { hidden: true }),
      trap("w2", "illusoryWall", 4, 1, { dispelledBy: "detect magic" }),
      trap("g1", "flash", 1, 1, { hidden: true }),
      trap("w1", "illusoryWall", 2, 1, { dispelledBy: "detect magic" }),
    ];
    expect(targets(objs)).toEqual({ walls: ["w2", "w1"], traps: ["g2", "g1"], illusions: [] });
  });
});

describe("texts", () => {
  it("names the illusory monster, blank → illusory monster", () => {
    expect(seeThroughText(trap("m", "illusionMonster", 0, 0, { monster: " ogre " }))).toBe("You see through the illusory ogre.");
    expect(seeThroughText(trap("m", "illusionMonster", 0, 0, { monster: "" }))).toBe("You see through the illusory monster.");
    expect(NO_MAGIC_TEXT).toBe("You sense no magic nearby.");
  });
});
