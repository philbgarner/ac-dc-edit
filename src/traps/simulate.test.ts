import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import { migrateLinkEvents } from "../model/serialize";
import type { CellRef, ItemDef, Level, Link, PlacedObject } from "../model/types";
import { coinSprite } from "../model/coins";
import { gemTier } from "../model/items";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType, paramsFor } from "./registry";
import { createSimulator, footprintCells, itemFromDef, targetCells, placedFloorItems, type Combatant, type ObjState, type SimEvent, type Simulator, type TurnInput } from "./simulate";
import { createStateRng } from "../runtime/rng";
import { decode, encode } from "../runtime/snapshotCodec";
import type { SkillCheck } from "./skillcheck";

function trap(id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject {
  return { id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } };
}
const link = (from: string, to: string, action: Link["action"] = "activate"): Link => ({ id: `${from}-${to}`, from, to, action });

/**
 * A level of these objects and links, loaded as the editor and runtime load one: links without an
 * `event` get their trigger's old Event (migrateLinkEvents; a plate's link fires on enter).
 */
function levelWith(objects: PlacedObject[], links: Link[]): Level {
  const l = createLevel("T", 16, 16);
  const m = migrateLinkEvents({ objects, links });
  l.objects = m.objects;
  l.links = m.links;
  return l;
}

/** Open up cells (new levels are solid rock). */
const dig = (level: Level, cells: [number, number][]) => {
  for (const [x, z] of cells) level.cells.solid[z * level.width + x] = 0;
};

const walk = (sim: ReturnType<typeof createSimulator>, path: [number, number][], startTurn = 1) => {
  const out = [];
  for (let i = 0; i < path.length; i++) {
    const prev = path[Math.max(0, i - 1)];
    out.push(sim.step({ turn: startTurn + i, player: { x: path[i][0], z: path[i][1] }, prev: { x: prev[0], z: prev[1] } }));
  }
  return out;
};

describe("simulator", () => {
  it("plate → timer → darts chain fires after the countdown with deterministic damage", () => {
    const objs = [
      trap("plate", "pressurePlate", 5, 5),
      trap("timer", "timer", 6, 5, { delay: 2, startsEnabled: false }),
      trap("darts", "darts", 5, 7, { count: "1d6", damage: "1d4", saveVs: "none" }), // where the player ends up
    ];
    const run = () => {
      const level = levelWith(structuredClone(objs), [link("plate", "timer"), link("timer", "darts")]);
      dig(level, [[4, 5], [5, 5], [5, 6], [5, 7]]);
      const sim = createSimulator(level, makeRng(7));
      return walk(sim, [[4, 5], [5, 5], [5, 6], [5, 7]]);
    };
    const turns = run();
    expect(turns[0]).toEqual([]);
    expect(turns[1].map((e) => e.kind)).toEqual(["trigger", "trigger"]); // plate, timer started
    expect(turns[2]).toEqual([]);
    const fire = turns[3];
    expect(fire.map((e) => e.kind)).toEqual(["trigger", "damage"]);
    expect(fire[1].sourceId).toBe("darts");
    expect(fire[1].amount).toBeGreaterThan(0);
    expect(fire[1].amount).toBeLessThanOrEqual(24);
    expect(fire[1].damageType).toBe("piercing");
    // same seed → identical results
    expect(run()).toEqual(turns);
  });

  it("enter triggers only on entering, and 'once' traps don't re-fire", () => {
    const sim = createSimulator(levelWith([trap("p", "pressurePlate", 2, 2, { rearm: "once" }), trap("a", "alarm", 9, 9)], [link("p", "a")]), makeRng(1));
    const turns = walk(sim, [[1, 2], [2, 2], [2, 2], [3, 2], [2, 2]]);
    expect(turns.map((t) => t.length)).toEqual([0, 2, 0, 0, 0]);
    expect(turns[1][1].text).toContain("bell");
  });

  it("disable links stop targets; toggle re-enables", () => {
    const objs = [
      trap("lever", "lever", 1, 1),
      trap("plate", "pressurePlate", 3, 3),
      trap("spikes", "spikes", 9, 9, { saveVs: "none" }),
    ];
    const sim = createSimulator(levelWith(objs, [link("lever", "spikes", "toggle"), link("plate", "spikes")]), makeRng(3));
    // pull lever → spikes disabled
    const t1 = sim.step({ turn: 1, player: { x: 1, z: 1 }, prev: { x: 1, z: 1 }, interact: { x: 1, z: 0 } });
    expect(sim.stateOf("spikes")!.enabled).toBe(false);
    expect(t1.some((e) => e.text.includes("disabled"))).toBe(true);
    // step on plate: nothing hurts
    const t2 = sim.step({ turn: 2, player: { x: 3, z: 3 }, prev: { x: 3, z: 2 } });
    expect(t2.some((e) => e.kind === "damage")).toBe(false);
    // lever again → enabled
    sim.step({ turn: 3, player: { x: 1, z: 1 }, prev: { x: 1, z: 1 }, interact: { x: 1, z: 0 } });
    expect(sim.stateOf("spikes")!.enabled).toBe(true);
  });

  it("saves halve or negate damage and save-or-die is reported as lethal", () => {
    // saveTarget 2 → always saves (d20 >= 2 fails only on a 1); seed chosen not to roll a 1 is not needed with target 1
    const sure = trap("g", "gas", 4, 4, { gas: "poison", damage: "10", saveVs: "death", onSave: "half", saveTarget: 1 });
    const sim = createSimulator(levelWith([sure], []), makeRng(5));
    const ev = sim.gasExposure(1, (x, z) => (x === 4 && z === 4 ? { sourceId: "g", density: 1 } : null), { x: 4, z: 4 });
    expect(ev[0]).toMatchObject({ kind: "damage", amount: 5 });

    const doom = trap("n", "needle", 4, 4, { saveVs: "death", saveTarget: 21, lethal: true });
    const sim2 = createSimulator(levelWith([doom], []), makeRng(5));
    expect(sim2.fire("n", 1, { x: 4, z: 4 })[0]).toMatchObject({ kind: "damage", lethal: true });
  });

  it("unlinked effects fire when stepped on; slide reports its destination", () => {
    const dest = { levelId: "lvl2", x: 3, z: 4 };
    const sim = createSimulator(levelWith([trap("s", "slide", 5, 5, { destination: dest })], []), makeRng(2));
    const [, t2] = walk(sim, [[4, 5], [5, 5]]);
    expect(t2[0]).toMatchObject({ kind: "teleport", destination: dest });
  });

  it("re-arm reset waits the configured turns", () => {
    const sim = createSimulator(levelWith([trap("p", "pressurePlate", 2, 2, { rearm: "reset", rearmTurns: 3 })], []), makeRng(1));
    const counts = walk(sim, [[1, 2], [2, 2], [1, 2], [2, 2], [1, 2], [2, 2]]).map((t) => t.length);
    // fires on turn 2, blocked on turn 4 (armed at 5), fires again on turn 6
    expect(counts).toEqual([0, 1, 0, 0, 0, 1]);
  });

  it("link cycles are cut off instead of hanging", () => {
    const sim = createSimulator(
      levelWith([trap("a", "alarm", 1, 1, { rearm: "always" }), trap("b", "voice", 2, 2, { rearm: "always" })], [link("a", "b"), link("b", "a")]),
      makeRng(1),
    );
    const ev = sim.fire("a", 1);
    expect(ev.some((e) => e.text.includes("chain too deep"))).toBe(true);
  });
});

describe("doors", () => {
  const doorEvents = (evs: { door?: { id: string; op: string } }[]) => evs.filter((e) => e.door).map((e) => `${e.door!.id}:${e.door!.op}`);

  it("maps link actions onto door commands", () => {
    const actions: Link["action"][] = ["activate", "toggle", "open", "close", "enable", "disable", "lock", "unlock"];
    const objs = [trap("lever", "lever", 1, 1), ...actions.map((a, i) => trap(`d_${a}`, "door", 3 + i, 3))];
    const sim = createSimulator(levelWith(objs, actions.map((a) => link("lever", `d_${a}`, a))), makeRng(1));
    const evs = sim.step({ turn: 1, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });
    expect(doorEvents(evs)).toEqual([
      "d_activate:toggle", "d_toggle:toggle", "d_open:open", "d_close:close", "d_enable:unlock", "d_disable:lock", "d_lock:lock", "d_unlock:unlock",
    ]);
  });

  it("walking through an unlinked door doesn't fire it", () => {
    const sim = createSimulator(levelWith([trap("d", "door", 5, 5)], []), makeRng(1));
    expect(walk(sim, [[5, 4], [5, 5], [5, 6]]).flat().filter((e) => e.door)).toEqual([]);
  });

  it("a legacy Door lock drives the door on its cell", () => {
    const objs = [trap("lever", "lever", 1, 1), trap("lock", "doorLock", 5, 5), trap("d", "door", 5, 5)];
    const sim = createSimulator(levelWith(objs, [link("lever", "lock", "open")]), makeRng(1));
    const evs = sim.step({ turn: 1, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });
    expect(doorEvents(evs)).toEqual(["d:unlock"]);
  });

  it("lock/unlock into a legacy Door lock close/open it, and the door follows", () => {
    const objs = [trap("lever", "lever", 1, 1), trap("lock", "doorLock", 5, 5), trap("d", "door", 5, 5)];
    const pull = (action: Link["action"]) => {
      const sim = createSimulator(levelWith(objs, [link("lever", "lock", action)]), makeRng(1));
      return sim.step({ turn: 1, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });
    };
    expect(doorEvents(pull("unlock"))).toEqual(["d:unlock"]);
    expect(doorEvents(pull("lock"))).toEqual(["d:lock"]);
    expect(pull("unlock").find((e) => e.door)?.text).toBe("Door: unlocks");
  });

  it("lock/unlock into a non-door trap behave as disable/enable", () => {
    const objs = [trap("lever", "lever", 1, 1), trap("w", "flameWall", 5, 5, { duration: 0, saveVs: "none" })];
    const pull = (action: Link["action"]) => {
      const sim = createSimulator(levelWith(objs, [link("lever", "w", action)]), makeRng(1));
      return sim.step({ turn: 1, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });
    };
    expect(pull("lock")).toEqual(pull("disable"));
    expect(pull("unlock")).toEqual(pull("enable"));
  });
});

describe("illusory walls", () => {
  const illusions = (evs: { illusion?: { id: string; active: boolean } }[]) => evs.filter((e) => e.illusion).map((e) => e.illusion!.active);

  it("lever toggles add and remove the wall", () => {
    const objs = [trap("lever", "lever", 1, 1), trap("wall", "illusoryWall", 5, 5, { startsEnabled: false })];
    const sim = createSimulator(levelWith(objs, [link("lever", "wall", "toggle")]), makeRng(1));
    const pull = (turn: number) => sim.step({ turn, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });
    expect(illusions(pull(1))).toEqual([true]);
    expect(illusions(pull(2))).toEqual([false]);
  });

  it("'revealed by touch' dispels the wall when walked into, once", () => {
    const sim = createSimulator(levelWith([trap("wall", "illusoryWall", 5, 5)], []), makeRng(1));
    expect(walk(sim, [[5, 4], [5, 5], [5, 6], [5, 5]]).map(illusions)).toEqual([[], [false], [], []]);
  });

  it("'never' walls stay up when walked through", () => {
    const sim = createSimulator(levelWith([trap("wall", "illusoryWall", 5, 5, { dispelledBy: "never" })], []), makeRng(1));
    expect(walk(sim, [[5, 4], [5, 5]]).flat().filter((e) => e.illusion)).toEqual([]);
  });
});

describe("bump (walking into a blocking illusory wall)", () => {
  const bump = (props: Record<string, unknown>, cell = { x: 5, z: 5 }) => {
    const sim = createSimulator(levelWith([trap("wall", "illusoryWall", 5, 5, props)], []), makeRng(1));
    return { sim, evs: sim.bump(cell, 1) };
  };
  it("dispels an enabled blocking wall revealed by touch, once, with the illusion event", () => {
    const { sim, evs } = bump({});
    expect(evs.map((e) => e.illusion)).toEqual([{ id: "wall", active: false, look: "open" }]);
    expect(evs[0].kind).toBe("effect");
    expect(sim.stateOf("wall")?.enabled).toBe(false);
    expect(sim.bump({ x: 5, z: 5 }, 2)).toEqual([]);
  });
  it("does nothing for detect magic, never, a non-blocking wall, another cell or a disabled wall", () => {
    expect(bump({ dispelledBy: "detect magic" }).evs).toEqual([]);
    expect(bump({ dispelledBy: "never" }).evs).toEqual([]);
    expect(bump({ blocksMovement: false }).evs).toEqual([]);
    expect(bump({}, { x: 4, z: 5 }).evs).toEqual([]);
    expect(bump({ startsEnabled: false }).evs).toEqual([]);
  });
  it("a link re-enable brings the wall back, and it can be bumped away again", () => {
    const objs = [trap("lever", "lever", 1, 1), trap("wall", "illusoryWall", 5, 5)];
    const sim = createSimulator(levelWith(objs, [link("lever", "wall", "toggle")]), makeRng(1));
    expect(sim.bump({ x: 5, z: 5 }, 1).length).toBe(1);
    const evs = sim.step({ turn: 2, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });
    expect(evs.filter((e) => e.illusion).map((e) => e.illusion!.active)).toEqual([true]);
    expect(sim.bump({ x: 5, z: 5 }, 3).length).toBe(1);
  });
});

describe("illusory wall looks (Starts revealed)", () => {
  const mk = (props: Record<string, unknown>, links: Link[] = [], extra: PlacedObject[] = []) =>
    createSimulator(levelWith([trap("wall", "illusoryWall", 5, 5, props), ...extra], links), makeRng(1));
  const looks = (evs: SimEvent[]) => evs.filter((e) => e.illusion).map((e) => e.illusion!);
  const pullLever = (sim: Simulator, turn: number) => sim.step({ turn, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });

  it("starts from Starts revealed", () => {
    expect(mk({ startsRevealed: true }).stateOf("wall")!.illusionRevealed).toBe(true);
    expect(mk({}).stateOf("wall")!.illusionRevealed).toBe(false);
  });

  it("a touch bump opens an unrevealed blocking wall and a see-through barrier fully", () => {
    for (const props of [{}, { startsRevealed: true }]) {
      const sim = mk(props);
      expect(looks(sim.bump({ x: 5, z: 5 }, 1))).toEqual([{ id: "wall", active: false, look: "open" }]);
      expect(sim.stateOf("wall")).toMatchObject({ enabled: false, illusionRevealed: false });
      expect(sim.bump({ x: 5, z: 5 }, 2)).toEqual([]);
    }
  });

  it("a bump does nothing for detect magic or never walls and barriers", () => {
    for (const dispelledBy of ["detect magic", "never"])
      for (const startsRevealed of [false, true]) expect(mk({ dispelledBy, startsRevealed }).bump({ x: 5, z: 5 }, 1)).toEqual([]);
  });

  it("stepping onto a non-blocking unrevealed touch wall opens it", () => {
    const sim = mk({ blocksMovement: false });
    expect(walk(sim, [[5, 4], [5, 5]]).map((evs) => looks(evs).map((i) => i.look))).toEqual([[], ["open"]]);
  });

  it("a revealed non-blocking wall (open floor) emits nothing when walked over or bumped", () => {
    const sim = mk({ blocksMovement: false, startsRevealed: true });
    expect(walk(sim, [[5, 4], [5, 5], [5, 6]]).flat().filter((e) => e.illusion)).toEqual([]);
    expect(sim.bump({ x: 5, z: 5 }, 9)).toEqual([]);
  });

  it("an enable link re-hides a Starts revealed wall as a solid wall", () => {
    const lever = trap("lever", "lever", 1, 1);
    const sim = mk({ startsRevealed: true }, [link("lever", "wall", "enable")], [lever]);
    expect(looks(pullLever(sim, 1))).toEqual([{ id: "wall", active: true, look: "wall" }]);
    expect(sim.stateOf("wall")).toMatchObject({ enabled: true, illusionRevealed: false });
    // still blocks per Blocks movement: a touch bump now opens it
    expect(looks(sim.bump({ x: 5, z: 5 }, 2))).toEqual([{ id: "wall", active: false, look: "open" }]);
  });

  it("a disable link opens a barrier even when revealed by never", () => {
    const lever = trap("lever", "lever", 1, 1);
    const sim = mk({ startsRevealed: true, dispelledBy: "never" }, [link("lever", "wall", "disable")], [lever]);
    expect(looks(pullLever(sim, 1))).toEqual([{ id: "wall", active: false, look: "open" }]);
    expect(sim.stateOf("wall")!.enabled).toBe(false);
  });

  it("toggle re-hides an open wall and opens a barrier", () => {
    const lever = trap("lever", "lever", 1, 1);
    const open = mk({ startsRevealed: true, blocksMovement: false }, [link("lever", "wall", "toggle")], [lever]);
    expect(looks(pullLever(open, 1))).toEqual([{ id: "wall", active: true, look: "wall" }]);
    expect(looks(pullLever(open, 2))).toEqual([{ id: "wall", active: false, look: "open" }]);
    const barrier = mk({ startsRevealed: true }, [link("lever", "wall", "toggle")], [lever]);
    expect(looks(pullLever(barrier, 1))).toEqual([{ id: "wall", active: false, look: "open" }]);
    expect(looks(pullLever(barrier, 2))).toEqual([{ id: "wall", active: true, look: "wall" }]);
  });

  it("patchState({ enabled: true }) clears illusionRevealed", () => {
    const sim = mk({ startsRevealed: true });
    expect(sim.patchState("wall", { enabled: true })).toMatchObject({ enabled: true, illusionRevealed: false });
    expect(() => sim.patchState("wall", { illusionRevealed: true } as never)).toThrow(/Can't set "illusionRevealed"/);
  });

  it("is never spotted by passive detection, even with a hand-edited Hidden", () => {
    const sim = mk({ hidden: true, detectChance: 6 });
    expect(sim.look({ turn: 1, player: { x: 4, z: 5 }, facing: 1 })).toEqual([]);
  });

  it("a snapshot without illusionRevealed restores it from Starts revealed", () => {
    const sim = mk({ startsRevealed: true });
    const raw = decode(sim.snapshot()) as { state: Map<string, Record<string, unknown>> };
    delete raw.state.get("wall")!.illusionRevealed;
    const back = createSimulator(levelWith([trap("wall", "illusoryWall", 5, 5, { startsRevealed: true })], []), makeRng(1), [], { from: encode(raw) });
    expect(back.stateOf("wall")!.illusionRevealed).toBe(true);
  });
});

describe("detectMagic", () => {
  const all = () => true;
  /** An rng that counts its calls. */
  const counting = () => {
    const rng = makeRng(1);
    const c = { calls: 0, rng: () => { c.calls++; return rng(); } };
    return c;
  };

  it("opens a detect magic wall and a see-through barrier fully, and leaves a touch wall alone", () => {
    const sim = createSimulator(levelWith([
      trap("dm", "illusoryWall", 2, 2, { dispelledBy: "detect magic" }),
      trap("bar", "illusoryWall", 3, 2, { dispelledBy: "detect magic", startsRevealed: true }),
      trap("touch", "illusoryWall", 4, 2, { dispelledBy: "touch" }),
    ], []), makeRng(1));
    const evs = sim.detectMagic(all, 3, { x: 1, z: 1 });
    expect(evs.map((e) => e.illusion)).toEqual([{ id: "dm", active: false, look: "open" }, { id: "bar", active: false, look: "open" }]);
    expect(evs.every((e) => e.turn === 3)).toBe(true);
    expect(sim.stateOf("dm")).toMatchObject({ enabled: false, illusionRevealed: false });
    expect(sim.stateOf("bar")).toMatchObject({ enabled: false, illusionRevealed: false });
    expect(sim.stateOf("touch")!.enabled).toBe(true);
    expect(sim.detectMagic(all, 4, { x: 1, z: 1 })).toEqual([]); // already open
  });

  it("spots a hidden magical glyph with Detect chance 0, no rng used; it stays armed", () => {
    const c = counting();
    const sim = createSimulator(levelWith([trap("g", "glyph", 2, 2, { hidden: true, detectChance: 0 }), trap("p", "pressurePlate", 3, 2, { hidden: true, detectChance: 6 })], []), c.rng);
    const before = c.calls;
    const evs = sim.detectMagic(all, 1, { x: 1, z: 1 });
    expect(c.calls).toBe(before);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ kind: "state", sourceId: "g", text: "You spot a magical glyph.", detected: { id: "g", trapType: "glyph", x: 2, z: 2, how: "magic" } });
    expect(sim.stateOf("g")).toMatchObject({ revealed: true, enabled: true, spent: false, disarmed: false });
    expect(sim.stateOf("p")!.revealed).toBe(false);
  });

  it("sees through an Illusory monster: spotted and disarmed for good, never firing from a step or a link", () => {
    const mk = (linked: boolean) => {
      const level = levelWith([trap("m", "illusionMonster", 5, 5, { monster: "ogre" }), trap("lever", "lever", 1, 1)], linked ? [link("lever", "m")] : []);
      dig(level, [[5, 4], [5, 5], [1, 2]]);
      return createSimulator(level, makeRng(1));
    };
    const pull = (sim: Simulator, turn: number) => sim.step({ turn, player: { x: 1, z: 2 }, prev: { x: 1, z: 2 }, interact: { x: 1, z: 1 } });
    // Untouched, stepping on it (no link) or a link sets it off.
    expect(walk(mk(false), [[5, 4], [5, 5]])[1].some((e) => e.sourceId === "m")).toBe(true);
    expect(pull(mk(true), 1).some((e) => e.sourceId === "m")).toBe(true);

    const stepped = mk(false);
    const evs = stepped.detectMagic(all, 1, { x: 5, z: 4 });
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ kind: "state", sourceId: "m", text: "You see through the illusory ogre.", detected: { id: "m", how: "magic" }, disarmed: { id: "m" } });
    expect(stepped.stateOf("m")).toMatchObject({ revealed: true, disarmed: true, enabled: false, spent: true });
    expect(walk(stepped, [[5, 4], [5, 5]], 2).flat().filter((e) => e.sourceId === "m")).toEqual([]);
    expect(stepped.detectMagic(all, 6, { x: 5, z: 4 })).toEqual([]);

    const linked = mk(true);
    linked.detectMagic(all, 1, { x: 1, z: 2 });
    expect(pull(linked, 2).filter((e) => e.sourceId === "m")).toEqual([]);
  });

  it("nothing in reach returns no events", () => {
    const sim = createSimulator(levelWith([trap("g", "glyph", 2, 2, { hidden: true }), trap("w", "illusoryWall", 3, 3, { dispelledBy: "detect magic" })], []), makeRng(1));
    expect(sim.detectMagic(() => false, 1, { x: 1, z: 1 })).toEqual([]);
    expect(sim.detectMagic((x) => x === 2, 1, { x: 1, z: 1 }).map((e) => e.sourceId)).toEqual(["g"]);
  });

  it("fires no links", () => {
    const sim = createSimulator(levelWith([
      trap("w", "illusoryWall", 2, 2, { dispelledBy: "detect magic" }),
      trap("g", "glyph", 3, 2, { hidden: true }),
      trap("m", "illusionMonster", 4, 2),
      trap("al", "alarm", 8, 8),
    ], [link("w", "al"), link("g", "al"), link("m", "al")]), makeRng(1));
    const evs = sim.detectMagic(all, 1, { x: 1, z: 1 });
    expect(evs.map((e) => e.sourceId)).toEqual(["w", "g", "m"]);
    expect(sim.stateOf("al")!.activations).toBe(0);
  });
});

describe("tripwire footprint", () => {
  it("covers every cell along the wire, so crossing the middle trips it", () => {
    const wire = { ...trap("w", "tripwire", 2, 5), to: { x: 6, z: 5 } };
    expect(footprintCells(wire).map((c) => c.x)).toEqual([2, 3, 4, 5, 6]);
    const sim = createSimulator(levelWith([wire], []), makeRng(1));
    expect(walk(sim, [[4, 4], [4, 5]]).flat().some((e) => e.kind === "trigger")).toBe(true);
  });
});

describe("tripwire snapping", () => {
  const cross = (props: Record<string, unknown>) => {
    const wire = { ...trap("w", "tripwire", 2, 5, { hidden: true, ...props }), to: { x: 6, z: 5 } };
    const sim = createSimulator(levelWith([wire], []), makeRng(1));
    const evs = walk(sim, [[4, 4], [4, 5], [4, 4], [4, 5]]).flat();
    return { sim, evs };
  };
  it("a hidden once-tripwire that fires is revealed and spent", () => {
    const { sim, evs } = cross({ rearm: "once" });
    expect(evs.some((e) => e.kind === "trigger")).toBe(true);
    expect(sim.stateOf("w")).toMatchObject({ revealed: true, spent: true, activations: 1 });
  });
  it("a hidden always-tripwire that fires is revealed and not spent", () => {
    const { sim } = cross({ rearm: "always" });
    expect(sim.stateOf("w")).toMatchObject({ revealed: true, spent: false });
    expect(sim.stateOf("w")!.activations).toBeGreaterThan(1);
  });
  it("Max activations stops it firing again", () => {
    const { sim } = cross({ rearm: "always", maxActivations: 1 });
    expect(sim.stateOf("w")!.activations).toBe(1);
  });
});

describe("teleport facing", () => {
  it("teleports carry the object's facing; slides don't", () => {
    const dest = { levelId: "L", x: 1, z: 1 };
    const tp = { ...trap("tp", "teleport", 5, 5, { destination: dest }), facing: 3 as const };
    const slide = trap("sl", "slide", 6, 6, { destination: dest, saveVs: "none" });
    const sim = createSimulator(levelWith([tp, slide], []), makeRng(1));
    const evs = walk(sim, [[5, 4], [5, 5], [6, 5], [6, 6]]).flat().filter((e) => e.kind === "teleport");
    expect(evs.map((e) => [e.sourceId, e.facing])).toEqual([["tp", 3], ["sl", undefined]]);
  });
});

describe("broadcast / receiver", () => {
  it("a broadcast fires every receiver on its channel, which then fire their own links", () => {
    const objs = [
      trap("plate", "pressurePlate", 5, 5),
      trap("bc", "broadcast", 1, 1, { channel: " alarm " }),
      trap("rx1", "receiver", 2, 2, { channel: "alarm" }),
      trap("rx2", "receiver", 3, 3, { channel: "alarm" }),
      trap("rx3", "receiver", 4, 4, { channel: "other" }),
      trap("d", "door", 8, 8),
    ];
    const sim = createSimulator(levelWith(objs, [link("plate", "bc"), link("rx2", "d", "open")]), makeRng(1));
    const evs = walk(sim, [[5, 4], [5, 5]]).flat();
    expect(evs.find((e) => e.kind === "broadcast")?.channel).toBe("alarm");
    expect(evs.filter((e) => e.kind === "trigger").map((e) => e.sourceId)).toEqual(["plate", "rx1", "rx2"]);
    expect(evs.find((e) => e.door)?.door).toEqual({ id: "d", op: "open" });
  });

  it("receivers ignore the player walking over them, and feedback loops stop", () => {
    const objs = [
      trap("rx", "receiver", 5, 5, { channel: "loop" }),
      trap("bc", "broadcast", 6, 6, { channel: "loop" }),
    ];
    const sim = createSimulator(levelWith(objs, [link("rx", "bc")]), makeRng(1));
    expect(walk(sim, [[5, 4], [5, 5]]).flat().filter((e) => e.sourceId === "rx")).toEqual([]);
    const evs = sim.fire("bc", 3);
    expect(evs.some((e) => e.text.includes("chain too deep"))).toBe(true);
  });

  it("broadcast(channel) lets the host fire matching receivers (and their links) directly", () => {
    const objs = [
      trap("rx1", "receiver", 2, 2, { channel: "boss" }),
      trap("rx2", "receiver", 3, 3, { channel: "other" }),
      trap("d", "door", 8, 8),
    ];
    const sim = createSimulator(levelWith(objs, [link("rx1", "d", "open")]), makeRng(1));
    const evs = sim.broadcast(" boss ", 4);
    expect(evs.filter((e) => e.kind === "trigger").map((e) => e.sourceId)).toEqual(["rx1"]);
    expect(evs.find((e) => e.door)?.door).toEqual({ id: "d", op: "open" });
    expect(evs.every((e) => e.turn === 4)).toBe(true);
    expect(sim.broadcast("nobody", 5)).toEqual([]);
  });
});

describe("broadcast sound", () => {
  it("carries the trimmed sound setting on the event, and omits it when blank", () => {
    const objs = [trap("a", "broadcast", 1, 1, { sound: " alarm.ogg " }), trap("b", "broadcast", 2, 2)];
    const sim = createSimulator(levelWith(objs, []), makeRng(1));
    expect(sim.fire("a", 1).find((e) => e.kind === "broadcast")?.sound).toBe("alarm.ogg");
    expect(sim.fire("b", 2).find((e) => e.kind === "broadcast")).not.toHaveProperty("sound");
  });

  it("pushed furniture fires enter/leave on triggers set to 'any', but not 'player' ones", () => {
    const sim = createSimulator(levelWith([
      trap("on", "pressurePlate", 5, 5),
      trap("off", "pressurePlate", 5, 5, { event: "leave" }),
      trap("mine", "pressurePlate", 5, 5, { who: "player" }),
      trap("al", "alarm", 9, 9),
    ], [link("off", "al")]), makeRng(1));
    const at = { x: 3, z: 3 };
    const triggers = (evs: SimEvent[]) => evs.filter((e) => e.kind === "trigger").map((e) => e.sourceId);
    const onto = sim.step({ turn: 1, player: at, prev: at, movers: [{ id: "u", at: { x: 5, z: 5 }, prev: { x: 4, z: 5 } }] });
    expect(triggers(onto)).toEqual(["on"]);
    const off = sim.step({ turn: 2, player: at, prev: at, movers: [{ id: "u", at: { x: 6, z: 5 }, prev: { x: 5, z: 5 } }] });
    expect(triggers(off)).toEqual(["off"]);
  });

  it("pressure plates default to 'any', even when placed without a stored 'who'", () => {
    expect(trap("p", "pressurePlate", 0, 0).props.who).toBe("any");
    const sim = createSimulator(levelWith([{ id: "p", kind: "trap", trapType: "pressurePlate", x: 5, z: 5, props: {} }], []), makeRng(1));
    const at = { x: 3, z: 3 };
    expect(sim.step({ turn: 1, player: at, prev: at, movers: [{ id: "u", at: { x: 5, z: 5 }, prev: { x: 4, z: 5 } }] })).toHaveLength(1);
  });

  it("'furniture' triggers fire for pushed furniture only, never the player", () => {
    const sim = createSimulator(levelWith([trap("f", "pressurePlate", 5, 5, { who: "furniture" })], []), makeRng(1));
    expect(walk(sim, [[4, 5], [5, 5], [6, 5]]).flat()).toHaveLength(0);
    const at = { x: 3, z: 3 };
    const ev = sim.step({ turn: 9, player: at, prev: at, movers: [{ id: "u", at: { x: 5, z: 5 }, prev: { x: 4, z: 5 } }] });
    expect(ev.map((e) => e.sourceId)).toEqual(["f"]);
  });
});

describe("trap fx", () => {
  const fxOf = (t: PlacedObject, player = { x: 0, z: 0 }) => {
    const sim = createSimulator(levelWith([t], []), makeRng(3));
    sim.step({ turn: 1, player, prev: player });
    return sim.fire(t.id, 2).find((e) => e.fx)?.fx;
  };

  it("attaches an effect to the event each trap emits", () => {
    expect(fxOf(trap("g", "gas", 4, 4, { gas: "mist (harmless)" }))).toEqual({ preset: "gasPuff:mist", cells: [{ x: 4, z: 4 }] });
    expect(fxOf(trap("s", "spray", 2, 3))).toEqual({ preset: "spray", cells: [{ x: 2, z: 3 }] });
    expect(fxOf(trap("f", "flash", 1, 1))?.preset).toBe("flash");
    expect(fxOf(trap("b", "fallingBlock", 1, 1))?.preset).toBe("dust");
    expect(fxOf(trap("y", "glyph", 1, 1, { glyph: "sleep" }))?.preset).toBe("glyph:sleep");
    expect(fxOf({ ...trap("d", "darts", 1, 1), facing: 3 })).toEqual({ preset: "darts", cells: [{ x: 1, z: 1 }], facing: 3, to: { x: 1, z: 1 } });
    expect(fxOf(trap("v", "voice", 1, 1))).toBeUndefined();
  });

  it("carries the particle direction and speed settings only when changed", () => {
    expect(fxOf(trap("s", "spray", 2, 3, { fxDirection: "east", fxSpeed: 250 }))).toMatchObject({ direction: "east", speed: 2.5 });
    const plain = fxOf(trap("s", "spray", 2, 3));
    expect(plain).not.toHaveProperty("direction");
    expect(plain).not.toHaveProperty("speed");
  });

  it("area effects cover their whole footprint", () => {
    const t = { ...trap("w", "flameWall", 3, 3), area: [{ x: 4, z: 3 }, { x: 5, z: 3 }] };
    expect(fxOf(t)).toEqual({ preset: "flameWall", cells: [{ x: 3, z: 3 }, { x: 4, z: 3 }, { x: 5, z: 3 }], turns: 0 });
  });

  it("statue projectiles fly along their line of fire: at the player, or to the far wall", () => {
    const statue = { ...trap("st", "statueProjectile", 5, 5, { projectile: "acid spit" }), facing: 2 as const };
    const level = levelWith([statue], []);
    dig(level, [[5, 5], [5, 6], [5, 7], [5, 8], [5, 9]]); // mounted on the north wall, facing south: fires south down this corridor
    const sim = createSimulator(level, makeRng(3));
    expect(sim.fire("st", 1, { x: 5, z: 8 }).find((e) => e.fx)?.fx).toEqual({ preset: "projectile:acid", cells: [{ x: 5, z: 5 }], facing: 2, from: { x: 5, z: 5 }, to: { x: 5, z: 8 } });
    expect(sim.fire("st", 50, { x: 1, z: 1 }).find((e) => e.fx)?.fx?.to).toEqual({ x: 5, z: 9 });
  });
});

describe("wall of flame", () => {
  const flames = (props: Record<string, unknown> = {}) =>
    createSimulator(levelWith([trap("w", "flameWall", 5, 5, { damage: "4", saveVs: "none", ...props })], []), makeRng(1));

  it("keeps burning anyone inside for its duration, then dies down", () => {
    const sim = flames({ duration: 2 });
    const turns = walk(sim, [[4, 5], [5, 5], [5, 5], [5, 5], [5, 5]]);
    expect(turns[1].filter((e) => e.kind === "damage")).toHaveLength(1); // erupts
    expect(turns[2]).toMatchObject([{ kind: "damage", amount: 4 }]); // still in the flames
    expect(turns[3]).toMatchObject([{ kind: "effect", fxStop: "w" }]); // 2 turns later
    expect(turns[4]).toEqual([]);
  });

  it("doesn't hurt you once you step out", () => {
    const turns = walk(flames({ duration: 5 }), [[4, 5], [5, 5], [6, 5], [7, 5]]);
    expect(turns.slice(2).flat()).toEqual([]);
  });

  it("burns forever at duration 0, until a link disables it", () => {
    const objs = [trap("w", "flameWall", 5, 5, { duration: 0, saveVs: "none" }), trap("l", "lever", 9, 9)];
    const sim = createSimulator(levelWith(objs, [link("l", "w", "disable")]), makeRng(1));
    sim.fire("w", 1);
    const far = { x: 1, z: 1 };
    for (let t = 2; t < 40; t++) expect(sim.step({ turn: t, player: far, prev: far })).toEqual([]);
    expect(sim.fire("l", 40).find((e) => e.fxStop)).toMatchObject({ fxStop: "w" });
  });
});

describe("who gets hurt", () => {
  it("a trap fired from elsewhere only hurts the player if they're in its area", () => {
    const objs = [trap("p", "pressurePlate", 2, 2), { ...trap("g", "pit", 8, 8, { damage: "5", saveVs: "none", rearm: "always" }), area: [{ x: 9, z: 8 }] }];
    const sim = createSimulator(levelWith(objs, [link("p", "g")]), makeRng(1));
    const [, onPlate] = walk(sim, [[1, 2], [2, 2]]);
    expect(onPlate.map((e) => e.kind)).toEqual(["trigger", "effect"]); // goes off, nobody in reach
    expect(sim.fire("g", 9, { x: 9, z: 8 })).toMatchObject([{ kind: "damage", amount: 5 }]);
  });

  it("conditions (sleep, blindness, drenching, glyphs) need the player in reach too", () => {
    const far = { x: 0, z: 0 };
    const cases = [
      trap("b", "flash", 5, 5, { saveVs: "none", rearm: "always" }),
      trap("c", "spray", 5, 5, { rearm: "always" }),
      trap("d", "glyph", 5, 5, { glyph: "paralysis", saveVs: "none", rearm: "always" }),
    ];
    for (const t of cases) {
      const sim = createSimulator(levelWith([t], []), makeRng(1));
      const [away] = sim.fire(t.id, 1, far);
      expect(away.text, t.trapType).not.toMatch(/asleep|blinded|drenched|takes hold/);
      const [onIt] = sim.fire(t.id, 50, { x: 5, z: 5 });
      expect(onIt.text, t.trapType).toMatch(/asleep|blinded|drenched|takes hold/);
    }
    // Sleep gas works through its cloud (gasExposure): only a party standing in it falls asleep.
    const sleep = createSimulator(levelWith([trap("a", "gas", 5, 5, { gas: "sleep", saveVs: "none" })], []), makeRng(1));
    const gasAt = (x: number, z: number) => (x === 5 && z === 5 ? { sourceId: "a", density: 1 } : null);
    expect(sleep.gasExposure(1, gasAt, far)).toEqual([]);
    expect(sleep.gasExposure(2, gasAt, { x: 5, z: 5 })[0].text).toMatch(/asleep/);
  });

  it("statue projectiles only hit a player in their line of fire", () => {
    const statue = { ...trap("st", "statueProjectile", 5, 5, { damage: "6", saveVs: "none" }), facing: 2 as const };
    const level = levelWith([statue], []);
    dig(level, [[5, 5], [5, 6], [5, 7], [6, 7]]);
    const sim = createSimulator(level, makeRng(1));
    expect(sim.fire("st", 1, { x: 5, z: 7 })).toMatchObject([{ kind: "damage", amount: 6 }]);
    expect(sim.fire("st", 50, { x: 6, z: 7 })).toMatchObject([{ kind: "effect" }]); // round the corner
  });
});

describe("monsters", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", ...props } });

  it("roll HP from their hit dice and take damage in a trap's target area", () => {
    const darts = { ...trap("d", "darts", 2, 5, { range: 4, count: "1", damage: "3", saveVs: "none", rearm: "always" }), facing: 1 as const };
    const level = levelWith([darts, monster("g", 4, 5), monster("far", 9, 5)], []);
    dig(level, [[2, 5], [3, 5], [4, 5], [5, 5], [6, 5], [7, 5], [8, 5], [9, 5]]);
    const sim = createSimulator(level, makeRng(1));
    expect(sim.monsterState("g")).toEqual({ hp: 8, maxHp: 8, dead: false, x: 4, z: 5, behaviour: "static", hostile: true, alerted: false, engaged: false, dormant: false, poisoned: 0, charmed: false });
    const ev = sim.fire("d", 1, { x: 0, z: 0 });
    expect(ev).toMatchObject([{ kind: "monster", monster: { id: "g", amount: 3, hp: 5, dead: false } }]);
    expect(ev[0].text).toContain("goblin takes 3");
    expect(sim.monsterState("far")!.hp).toBe(8); // beyond range 4
  });

  it("die at 0 HP and stop taking damage", () => {
    const pit = { ...trap("p", "pit", 5, 5, { damage: "5", saveVs: "none", rearm: "always" }), area: [{ x: 6, z: 5 }] };
    const sim = createSimulator(levelWith([pit, monster("g", 6, 5)], []), makeRng(1));
    sim.fire("p", 1, { x: 0, z: 0 });
    const kill = sim.fire("p", 2, { x: 0, z: 0 });
    expect(kill[0]).toMatchObject({ kind: "monster", monster: { id: "g", hp: 0, dead: true } });
    expect(kill[0].text).toContain("it dies");
    expect(sim.fire("p", 3, { x: 0, z: 0 })).toMatchObject([{ kind: "effect" }]); // nobody left in reach
  });

  it("the player and monsters in the same area are both hurt", () => {
    const pit = { ...trap("g", "pit", 5, 5, { damage: "4", saveVs: "none" }), area: [{ x: 6, z: 5 }] };
    const sim = createSimulator(levelWith([pit, monster("m", 6, 5)], []), makeRng(1));
    expect(sim.fire("g", 1, { x: 5, z: 5 }).map((e) => e.kind)).toEqual(["damage", "monster"]);
  });

  it("a burning wall of flame keeps hurting monsters inside it", () => {
    const wall = trap("w", "flameWall", 5, 5, { damage: "2", saveVs: "none", duration: 3 });
    const sim = createSimulator(levelWith([wall, monster("m", 5, 5)], []), makeRng(1));
    sim.fire("w", 1, { x: 0, z: 0 });
    const far = { x: 0, z: 0 };
    expect(sim.step({ turn: 2, player: far, prev: far })).toMatchObject([{ kind: "monster", monster: { hp: 4 } }]);
    expect(sim.step({ turn: 3, player: far, prev: far })).toMatchObject([{ kind: "monster", monster: { hp: 2 } }]);
  });
});

describe("monster AI and melee", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, ...props } });
  /** A straight east–west corridor along z = 5, x = 1..12. */
  const corridor = (objects: PlacedObject[], links: Link[] = []) => {
    const level = levelWith(objects, links);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  /** Unarmoured or untouchable party members (ac 30: monsters hit on anything but a natural 1). */
  const hero = (over: Partial<Combatant> = {}): Combatant => ({ ac: 9, attackBonus: 0, damage: "1d6", down: false, ...over });
  const standStill = (sim: Simulator, at: CellRef, turns: number, extra: Partial<TurnInput> = {}, from = 1) =>
    Array.from({ length: turns }, (_, i) => sim.step({ turn: from + i, player: at, prev: at, ...extra }));
  const posOf = (sim: Simulator, id: string) => {
    const s = sim.monsterState(id)!;
    return { x: s.x, z: s.z };
  };

  it("static monsters (and monsters from older projects) never act", () => {
    const sim = createSimulator(corridor([monster("g", 4, 5, { behaviour: undefined })]), makeRng(1));
    const turns = standStill(sim, { x: 3, z: 5 }, 5);
    expect(turns.flat()).toEqual([]);
    expect(posOf(sim, "g")).toEqual({ x: 4, z: 5 });
  });

  it("a chaser spots the party, closes in without entering their cell, then attacks", () => {
    const sim = createSimulator(corridor([monster("g", 9, 5, { behaviour: "chase" })]), makeRng(3));
    const at = { x: 2, z: 5 };
    const turns = standStill(sim, at, 9, { party: hero({ ac: 30 }) });
    expect(turns[0].map((e) => e.kind)).toEqual(["alert", "move"]);
    expect(turns[0][0].text).toBe("The goblin spots you!");
    expect(turns[0][1].move).toEqual({ id: "g", from: { x: 9, z: 5 }, to: { x: 8, z: 5 } });
    expect(posOf(sim, "g")).toEqual({ x: 3, z: 5 }); // next to the party, never on top of it
    const attacks = turns.flat().filter((e) => e.combat);
    expect(attacks.length).toBeGreaterThan(0);
    expect(attacks[0].combat).toMatchObject({ by: "monster", attacker: "g", target: "party" });
    const hit = turns.flat().find((e) => e.kind === "damage");
    expect(hit).toMatchObject({ amount: 3, sourceId: "g" });
    expect(hit).not.toHaveProperty("character");
    // Alerts only once.
    expect(turns.flat().filter((e) => e.kind === "alert")).toHaveLength(1);
  });

  it("walls and opaque cells hide the party; unwalkable cells (closed doors) stop it", () => {
    const sim = createSimulator(corridor([monster("g", 9, 5, { behaviour: "chase" })]), makeRng(1));
    const at = { x: 2, z: 5 };
    // A closed door at x = 6 blocks sight: the goblin never notices.
    const shut = (x: number) => x === 6;
    expect(standStill(sim, at, 3, { opaque: (x, z) => shut(x) || z !== 5, walkable: (x) => !shut(x) }).flat()).toEqual([]);
    // Seen through an open doorway, but the door cell itself can't be entered: it stops at x = 7.
    standStill(sim, at, 6, { walkable: (x) => !shut(x) }, 4);
    expect(posOf(sim, "g")).toEqual({ x: 7, z: 5 });
  });

  it("paths round obstacles", () => {
    // Corridor x = 1..12 on z = 5 with a block at x = 6, and a bypass along z = 6.
    const level = corridor([monster("g", 9, 5, { behaviour: "chase" })]);
    dig(level, [[5, 6], [6, 6], [7, 6]]);
    level.cells.solid[5 * level.width + 6] = 1;
    const sim = createSimulator(level, makeRng(1));
    standStill(sim, { x: 2, z: 5 }, 8, { opaque: () => false });
    expect(posOf(sim, "g")).toEqual({ x: 3, z: 5 });
  });

  it("a guard never moves but attacks a party standing next to it", () => {
    const sim = createSimulator(corridor([monster("g", 6, 5, { behaviour: "guard" })]), makeRng(1));
    expect(standStill(sim, { x: 2, z: 5 }, 3).flat().filter((e) => e.kind !== "alert")).toEqual([]);
    expect(posOf(sim, "g")).toEqual({ x: 6, z: 5 });
    const close = standStill(sim, { x: 5, z: 5 }, 4, { party: hero({ ac: 30 }) }, 4).flat();
    expect(close.filter((e) => e.combat?.by === "monster").length).toBe(4);
  });

  it("attackEvery spaces its blows, and it still follows every turn", () => {
    const sim = createSimulator(corridor([monster("g", 6, 5, { behaviour: "chase", speed: 1, attackEvery: 3 })]), makeRng(1));
    const blows = (evs: SimEvent[][]) => evs.map((t) => t.filter((e) => e.combat?.by === "monster").length);
    // Turn 1 it walks up; it hits on 2, 5 and 8, and waits beside the party in between.
    expect(blows(standStill(sim, { x: 4, z: 5 }, 8, { party: hero({ ac: 30 }) }))).toEqual([0, 1, 0, 0, 1, 0, 0, 1]);
    expect(posOf(sim, "g")).toEqual({ x: 5, z: 5 });
    // The party backs off after a blow: it keeps pace at once, but holds its next blow.
    expect(blows(standStill(sim, { x: 3, z: 5 }, 3, { party: hero({ ac: 30 }) }, 9))).toEqual([0, 0, 1]);
    expect(posOf(sim, "g")).toEqual({ x: 4, z: 5 });
  });

  it("a slow mover can hit every turn, and one without attackEvery hits as often as it moves", () => {
    const run = (props: Record<string, unknown>) => {
      const sim = createSimulator(corridor([monster("g", 7, 5, { behaviour: "chase", speed: 3, ...props })]), makeRng(1));
      return standStill(sim, { x: 4, z: 5 }, 8, { party: hero({ ac: 30 }) }).map((t) => t.filter((e) => e.combat?.by === "monster").length);
    };
    // Steps on turns 1 and 4.
    expect(run({ attackEvery: 1 })).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(run({})).toEqual([0, 0, 0, 0, 1, 0, 0, 1]);
  });

  it("monsters move every `speed` turns", () => {
    const sim = createSimulator(corridor([monster("g", 10, 5, { behaviour: "chase", speed: 2 })]), makeRng(1));
    standStill(sim, { x: 2, z: 5 }, 4);
    expect(posOf(sim, "g")).toEqual({ x: 8, z: 5 }); // turns 1 and 3
  });

  it("a leashed chaser gives up beyond its leash and walks home", () => {
    const sim = createSimulator(corridor([monster("g", 9, 5, { behaviour: "chase", leash: 2 })]), makeRng(1));
    const xs: number[] = [];
    const stand = (at: CellRef, from: number, to: number) => {
      for (let t = from; t <= to; t++) {
        sim.step({ turn: t, player: at, prev: at });
        xs.push(posOf(sim, "g").x);
      }
    };
    // Home is x = 9. A party watching from outside its territory (x = 2) is spotted but not hunted.
    stand({ x: 2, z: 5 }, 1, 3);
    expect(xs).toEqual([9, 9, 9]);
    expect(sim.monsterState("g")!.alerted).toBe(true);
    // At the territory's edge (x = 6) it closes in to fight.
    stand({ x: 6, z: 5 }, 4, 6);
    expect(xs.slice(3)).toEqual([8, 7, 7]);
    // The party backs off out of its territory: it follows to where it last saw them, gives up and walks home.
    stand({ x: 2, z: 5 }, 7, 14);
    expect(Math.min(...xs)).toBe(6);
    expect(xs.slice(-3)).toEqual([9, 9, 9]);
  });

  it("a party attack hits by OSE rolls, kills, frees the cell and broadcasts the death channel", () => {
    const rx = trap("rx", "receiver", 1, 1, { channel: "beast-dead" });
    const sim = createSimulator(corridor([monster("g", 3, 5, { deathChannel: "beast-dead" }), rx]), makeRng(5));
    const at = { x: 2, z: 5 };
    const party = hero({ attackBonus: 30, damage: "8" });
    let evs: SimEvent[] = [];
    for (let t = 1; t <= 10 && sim.monsterAt({ x: 3, z: 5 }); t++) evs = sim.step({ turn: t, player: at, prev: at, attack: { x: 3, z: 5 }, party });
    expect(sim.monsterAt({ x: 3, z: 5 })).toBeUndefined();
    const kill = evs.find((e) => e.kind === "monster")!;
    expect(kill).toMatchObject({ monster: { id: "g", amount: 8, hp: 0, dead: true }, combat: { by: "party", attacker: "party", target: "g", hit: true, needed: 12, bonus: 30 } });
    expect(kill.combat).not.toHaveProperty("side");
    expect(kill.fx).toEqual({ preset: "hit", cells: [{ x: 3, z: 5 }] });
    expect(kill.text).toMatch(/^You hit the goblin for 8 \(\d+\+30 vs 12\) — it dies!$/);
    expect(evs.some((e) => (e.kind as string) === "action")).toBe(false);
    expect(evs.find((e) => e.kind === "broadcast")?.channel).toBe("beast-dead");
    expect(evs.some((e) => e.kind === "trigger" && e.sourceId === "rx")).toBe(true);
  });

  it("an attack on an empty cell rolls nothing; a down party can't attack", () => {
    const sim = createSimulator(corridor([]), makeRng(1));
    const at = { x: 2, z: 5 };
    expect(sim.step({ turn: 1, player: at, prev: at, attack: { x: 3, z: 5 } })).toEqual([]);
    expect(sim.step({ turn: 2, player: at, prev: at, attack: { x: 3, z: 5 }, party: hero({ down: true }) })).toEqual([]);
  });

  it("attacking a peaceful monster provokes it", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "guard", hostile: false })]), makeRng(2));
    const at = { x: 2, z: 5 };
    expect(standStill(sim, at, 2).flat()).toEqual([]);
    sim.step({ turn: 3, player: at, prev: at, attack: { x: 3, z: 5 }, party: hero({ attackBonus: -50 }) }); // always misses
    expect(sim.monsterState("g")!.hostile).toBe(true);
    expect(standStill(sim, at, 1, {}, 4).flat().some((e) => e.combat?.by === "monster")).toBe(true);
  });

  it("monster blows hit the party as one: damage with no character, \"hits you\", target \"party\"", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "guard" })]), makeRng(4));
    const hits = standStill(sim, { x: 2, z: 5 }, 6, { party: hero({ ac: 30 }) }).flat().filter((e) => e.kind === "damage");
    expect(hits.length).toBeGreaterThan(0);
    for (const e of hits) {
      expect(e).not.toHaveProperty("character");
      expect(e).not.toHaveProperty("shares");
      expect(e.text).toMatch(/^The goblin hits you for \d+ \(\d+ vs -?\d+\)$/);
      expect(e.combat).toMatchObject({ by: "monster", attacker: "g", target: "party" });
    }
  });

  it("a downed party isn't attacked", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "guard" })]), makeRng(4));
    const evs = standStill(sim, { x: 2, z: 5 }, 6, { party: hero({ ac: 30, down: true }) }).flat();
    expect(evs.some((e) => e.combat?.by === "monster")).toBe(false);
  });

  it("monsters walking onto who = monster triggers set them off; player-only triggers ignore them", () => {
    const plate = trap("plate", "pressurePlate", 6, 5, { who: "monster", rearm: "always" });
    const mine = trap("mine", "pressurePlate", 7, 5, { who: "player", rearm: "always" });
    const sim = createSimulator(corridor([plate, mine, monster("g", 8, 5, { behaviour: "chase" })]), makeRng(1));
    const evs = standStill(sim, { x: 2, z: 5 }, 3).flat();
    expect(evs.filter((e) => e.kind === "trigger").map((e) => e.sourceId)).toEqual(["plate"]);
  });

  it("wanderers stay within their leash and are deterministic for a seed", () => {
    const run = () => {
      const sim = createSimulator(corridor([monster("g", 6, 5, { behaviour: "wander", leash: 2, sightRange: 0 })]), makeRng(9));
      const xs: number[] = [];
      for (let t = 1; t <= 30; t++) {
        sim.step({ turn: t, player: { x: 12, z: 5 }, prev: { x: 12, z: 5 } });
        xs.push(posOf(sim, "g").x);
      }
      return xs;
    };
    const xs = run();
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(4);
    expect(Math.max(...xs)).toBeLessThanOrEqual(8);
    expect(new Set(xs).size).toBeGreaterThan(1);
    expect(run()).toEqual(xs);
  });

  it("traps reach monsters where they are now, not where they were placed", () => {
    const pit = trap("p", "pit", 7, 5, { damage: "2", saveVs: "none", rearm: "always" });
    const sim = createSimulator(corridor([pit, monster("g", 8, 5, { behaviour: "chase" })]), makeRng(1));
    standStill(sim, { x: 2, z: 5 }, 1); // steps to 7,5
    expect(sim.fire("p", 2, { x: 2, z: 5 })).toMatchObject([{ kind: "monster", monster: { id: "g", amount: 2 } }]);
  });
});

describe("engagement and initiative order", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase", ...props } });
  const corridor = (objects: PlacedObject[]) => {
    const level = levelWith(objects, []);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  const hero = (over: Partial<Combatant> = {}): Combatant => ({ ac: 30, attackBonus: 0, damage: "1d6", down: false, ...over });
  const standStill = (sim: Simulator, at: CellRef, turns: number, extra: Partial<TurnInput> = {}, from = 1) =>
    Array.from({ length: turns }, (_, i) => sim.step({ turn: from + i, player: at, prev: at, party: hero(), ...extra }));
  const engages = (evs: SimEvent[]) => evs.filter((e) => e.kind === "engage");

  it("a chaser engages when it steps up to the party, with one event on the change", () => {
    const sim = createSimulator(corridor([monster("g", 9, 5)]), makeRng(3));
    const turns = standStill(sim, { x: 2, z: 5 }, 9);
    const first = turns.findIndex((t) => engages(t).length > 0);
    expect(first).toBe(5); // moves 8, 7, 6, 5, 4, then 3 (next to the party)
    expect(turns[first].map((e) => e.kind).slice(-2)).toEqual(["move", "engage"]);
    expect(engages(turns.flat())).toEqual([expect.objectContaining({ sourceId: "g", engage: { id: "g", engaged: true }, text: "The goblin attacks!" })]);
    expect(sim.engaged()).toEqual(["g"]);
    expect(sim.monsterState("g")!.engaged).toBe(true);
  });

  it("engageRange 3 engages at three cells in sight, not through a wall or outside its territory", () => {
    const sim = createSimulator(corridor([monster("g", 9, 5, { engageRange: 3 })]), makeRng(1));
    const turns = standStill(sim, { x: 2, z: 5 }, 6);
    const first = turns.findIndex((t) => engages(t).length > 0);
    expect(first).toBe(3); // stepped to x = 5
    expect(turns[first].find((e) => e.kind === "move")!.move!.to).toEqual({ x: 5, z: 5 });

    const walled = createSimulator(corridor([monster("g", 5, 5, { engageRange: 3, behaviour: "guard" })]), makeRng(1));
    expect(engages(standStill(walled, { x: 2, z: 5 }, 3, { opaque: (x) => x === 4 }).flat())).toEqual([]);
    expect(engages(standStill(walled, { x: 2, z: 5 }, 1, {}, 4).flat())).toHaveLength(1); // wall gone

    const leashed = createSimulator(corridor([monster("g", 9, 5, { engageRange: 10, leash: 2 })]), makeRng(1));
    expect(engages(standStill(leashed, { x: 2, z: 5 }, 4).flat())).toEqual([]);
    expect(leashed.monsterState("g")!.alerted).toBe(true);
  });

  it("disengages on death", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5)]), makeRng(5));
    const at = { x: 2, z: 5 };
    standStill(sim, at, 1);
    expect(sim.engaged()).toEqual(["g"]);
    let evs: SimEvent[] = [];
    for (let t = 2; t <= 12 && sim.monsterAt({ x: 3, z: 5 }); t++) evs = sim.step({ turn: t, player: at, prev: at, attack: { x: 3, z: 5 }, party: hero({ attackBonus: 30, damage: "8" }) });
    expect(engages(evs)).toEqual([expect.objectContaining({ engage: { id: "g", engaged: false }, text: "The goblin breaks off" })]);
    expect(sim.engaged()).toEqual([]);
  });

  it("disengages when the party leaves its territory, and stays out while it walks home", () => {
    const sim = createSimulator(corridor([monster("g", 9, 5, { leash: 2 })]), makeRng(1));
    standStill(sim, { x: 6, z: 5 }, 3);
    expect(sim.engaged()).toEqual(["g"]);
    const away = standStill(sim, { x: 2, z: 5 }, 8, {}, 4).flat();
    expect(engages(away).map((e) => e.engage!.engaged)).toEqual([false]);
    expect(sim.monsterState("g")!.x).toBe(9);
    expect(sim.engaged()).toEqual([]);
  });

  it("disengages when it loses sight of the party", () => {
    const sim = createSimulator(corridor([monster("g", 9, 5, { engageRange: 3 })]), makeRng(1));
    const at = { x: 2, z: 5 };
    standStill(sim, at, 4);
    expect(sim.engaged()).toEqual(["g"]);
    // A door shuts at x = 4 between them: it can't see or reach the party and gives up.
    const shut = standStill(sim, at, 3, { opaque: (x) => x === 4, walkable: (x) => x !== 4 }, 5).flat();
    expect(engages(shut).map((e) => e.engage!.engaged)).toEqual([false]);
  });

  it("engageRange 0 never engages, though it still fights", () => {
    const sim = createSimulator(corridor([monster("g", 6, 5, { engageRange: 0 })]), makeRng(1));
    const evs = standStill(sim, { x: 2, z: 5 }, 8).flat();
    expect(engages(evs)).toEqual([]);
    expect(evs.some((e) => e.combat?.by === "monster")).toBe(true);
  });

  it("attacking a peaceful monster engages it", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "guard", hostile: false })]), makeRng(2));
    const at = { x: 2, z: 5 };
    expect(engages(standStill(sim, at, 2).flat())).toEqual([]);
    const evs = sim.step({ turn: 3, player: at, prev: at, attack: { x: 3, z: 5 }, party: hero({ attackBonus: -50 }) });
    expect(engages(evs)).toHaveLength(1);
    expect(sim.engaged()).toEqual(["g"]);
  });

  it("`order` sets who acts first and `only` restricts who acts", () => {
    const objs = [monster("a", 4, 5, { behaviour: "guard" }), monster("b", 6, 5, { behaviour: "guard" })];
    const at = { x: 5, z: 5 };
    const attackers = (evs: SimEvent[]) => evs.filter((e) => e.combat?.by === "monster").map((e) => e.combat!.attacker);
    expect(attackers(standStill(createSimulator(corridor(objs), makeRng(1)), at, 1)[0])).toEqual(["a", "b"]);
    expect(attackers(standStill(createSimulator(corridor(objs), makeRng(1)), at, 1, { order: ["b", "a"] })[0])).toEqual(["b", "a"]);
    expect(attackers(standStill(createSimulator(corridor(objs), makeRng(1)), at, 1, { only: ["b"] })[0])).toEqual(["b"]);
  });

  it("is deterministic for a seed", () => {
    const run = () => {
      const sim = createSimulator(corridor([monster("a", 9, 5), monster("b", 11, 5, { engageRange: 4 })]), makeRng(11));
      return standStill(sim, { x: 2, z: 5 }, 12, { order: ["b", "a"] });
    };
    expect(run()).toEqual(run());
  });
});

describe("party resistance (gear)", () => {
  const run = (props: Record<string, unknown>, kind = "flameWall", resists: boolean = true) => {
    const t = trap("t", kind, 5, 5, props);
    const sim = createSimulator(levelWith([t], []), makeRng(1), [], resists ? { partyResists: () => ["fire"] } : {});
    return sim.fire("t", 1, { x: 5, z: 5 }).find((e) => e.kind === "damage")!;
  };

  it("halves a resisted type and says so; other types are untouched", () => {
    const e = run({ damage: "8", saveVs: "none" });
    expect(e).toMatchObject({ amount: 4, resisted: 4, damageType: "fire" });
    expect(e.text).toMatch(/\(resisted\)$/);
    const other = run({ damage: "8", damageType: "piercing", saveVs: "none" });
    expect(other.amount).toBe(8);
    expect(other).not.toHaveProperty("resisted");
  });

  it("halves a save-for-half again; a failed save-or-die is still lethal", () => {
    expect(run({ damage: "8", saveVs: "death", saveTarget: 1, onSave: "half" }, "flameWall", false).amount).toBe(4);
    expect(run({ damage: "8", saveVs: "death", saveTarget: 1, onSave: "half" }).amount).toBe(2);
    expect(run({ lethal: true, saveVs: "death", saveTarget: 21 })).toMatchObject({ amount: 0, lethal: true });
  });
});

describe("monster resistance", () => {
  const monster = (props: Record<string, unknown> = {}): PlacedObject =>
    ({ id: "g", kind: "monster", x: 5, z: 5, props: { type: "goblin", hitDice: "50", armourClass: 7, damage: "1", sightRange: 10, leash: 0, behaviour: "static", ...props } });
  const away = { x: 1, z: 1 };
  const burn = (monsterProps: Record<string, unknown>, trapProps: Record<string, unknown> = {}) => {
    const sim = createSimulator(levelWith([trap("t", "flameWall", 5, 5, { damage: "8", saveVs: "none", ...trapProps }), monster(monsterProps)], []), makeRng(1));
    return sim.fire("t", 1, away).find((e) => e.kind === "monster")!;
  };
  const resistsFire = { damageResists: ["fire"] };

  it("halves a resisted type and says so; other types and other monsters are untouched", () => {
    const e = burn(resistsFire);
    expect(e).toMatchObject({ resisted: 4, damageType: "fire", monster: { amount: 4, lost: 4 } });
    expect(e.text).toMatch(/\(resisted\)$/);
    for (const other of [burn(resistsFire, { damageType: "piercing" }), burn({})]) {
      expect(other.monster!.amount).toBe(8);
      expect(other).not.toHaveProperty("resisted");
    }
  });

  it("halves a save-for-half again; a failed save-or-die ignores it", () => {
    expect(burn(resistsFire, { saveVs: "death", saveTarget: 1, onSave: "half" }).monster!.amount).toBe(2);
    const doom = burn(resistsFire, { lethal: true, saveVs: "death", saveTarget: 21 });
    expect(doom.monster).toMatchObject({ dead: true, hp: 0 });
    expect(doom).not.toHaveProperty("resisted");
  });

  it("applies to the party's blows; a 1-damage hit stays 1 and says nothing", () => {
    const swing = (damage: string) => {
      const sim = createSimulator(levelWith([monster({ damageResists: ["slashing"] })], []), () => 0.99);
      const party: Combatant = { ac: 9, attackBonus: 0, damage, down: false };
      return sim.step({ turn: 1, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 }, attack: { x: 5, z: 5 }, party }).find((e) => e.combat?.by === "party")!;
    };
    expect(swing("1d6")).toMatchObject({ resisted: 3, combat: { amount: 3 }, monster: { amount: 3 } });
    const small = swing("1");
    expect(small.monster!.amount).toBe(1);
    expect(small).not.toHaveProperty("resisted");
  });

  it("halves thrown poison's impact but still poisons; the ticks are not reduced", () => {
    const sim = createSimulator(levelWith([monster({ damageResists: ["poison"] })], []), () => 0.99);
    const player = { x: 4, z: 5 };
    const evs = sim.throwAt("g", "poison", 1, player);
    expect(evs.find((e) => e.kind === "monster")).toMatchObject({ resisted: 2, monster: { amount: 2 } });
    expect(sim.monsterState("g")!.poisoned).toBe(3);
    const tick = sim.step({ turn: 2, player, prev: player }).find((e) => e.poison && e.kind === "monster")!;
    expect(tick.monster!.amount).toBe(1);
    expect(tick).not.toHaveProperty("resisted");
  });

  it("ignores stale resists props", () => {
    for (const resists of [["fire"], "fire"]) expect(burn({ resists }).monster!.amount).toBe(8);
  });
});

describe("gas clouds", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "20", armourClass: 7, damage: "1", sightRange: 10, leash: 0, behaviour: "chase", ...props } });
  const crate = (id: string, x: number, z: number): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 99 } });
  /** A gas reading naming trap `id` on `cells` at `density`. */
  const cloud = (id: string, cells: [number, number][], density = 0.5) => (x: number, z: number) =>
    cells.some(([cx, cz]) => cx === x && cz === z) ? { sourceId: id, density } : null;
  /** Corridor z = 5, x = 1..12 (plus any extra cells). */
  const corridor = (objects: PlacedObject[], links: Link[] = [], extra: [number, number][] = []) => {
    const l = levelWith(objects, links);
    dig(l, [...Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]), ...extra]);
    return l;
  };
  const at = { x: 4, z: 5 };
  const gasTrap = (props: Record<string, unknown> = {}) => trap("g", "gas", 4, 5, { damage: "3", saveVs: "none", hidden: false, ...props });
  const withChecks = (objects: PlacedObject[], links: Link[] = []) => {
    const checks: SkillCheck[] = [];
    const sim = createSimulator(corridor(objects, links), makeRng(1), [], { onCheck: (c) => checks.push(c) });
    return { sim, checks };
  };
  const posOf = (sim: Simulator, id: string) => { const s = sim.monsterState(id)!; return { x: s.x, z: s.z }; };

  it("release: one effect event carrying the puff and a gasPuff fx, and no damage", () => {
    const sim = createSimulator(corridor([gasTrap()]), makeRng(1));
    const evs = sim.fire("g", 1, at);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({
      kind: "effect", sourceId: "g", text: "Gas trap: a cloud of poison gas billows out",
      gas: { x: 4, z: 5, size: 9, fadeTurns: 6, variant: "poison" }, fx: { preset: "gasPuff:poison", cells: [{ x: 4, z: 5 }] },
    });
    const mist = createSimulator(corridor([gasTrap({ gas: "mist (harmless)", cloudSize: 4, fadeTurns: 2 })]), makeRng(1)).fire("g", 1, at);
    expect(mist[0]).toMatchObject({ text: "Gas trap: a harmless mist billows out", gas: { size: 4, fadeTurns: 2, variant: "mist" }, fx: { preset: "gasPuff:mist" } });
  });

  it("exposure: the party in the trap's gas saves and takes damage; thin gas and another trap's gas do nothing", () => {
    const { sim, checks } = withChecks([gasTrap({ saveVs: "death", saveTarget: 21 })]);
    const evs = sim.gasExposure(1, cloud("g", [[4, 5]]), at);
    expect(evs.filter((e) => e.kind === "damage")).toMatchObject([{ sourceId: "g", amount: 3, damageType: "poison" }]);
    expect(evs[0].text).toContain("in the poison gas");
    expect(checks).toMatchObject([{ check: "save", actor: "party", success: false }]);
    expect(sim.gasExposure(2, cloud("g", [[4, 5]], 0.05), at)).toEqual([]);
    expect(sim.gasExposure(3, cloud("other", [[4, 5]], 1), at)).toEqual([]);
    expect(checks).toHaveLength(1);
  });

  it("rolls every turn: no once-per-release memory", () => {
    const sim = createSimulator(corridor([gasTrap()]), makeRng(1));
    for (const t of [1, 2]) expect(sim.gasExposure(t, cloud("g", [[4, 5]]), at).filter((e) => e.kind === "damage")).toHaveLength(1);
  });

  it("a disarmed or spent trap's cloud still hurts", () => {
    const sim = createSimulator(corridor([gasTrap()]), makeRng(1));
    sim.fire("g", 1, at);
    sim.patchState("g", { disarmed: true, spent: true, enabled: false });
    expect(sim.gasExposure(2, cloud("g", [[4, 5]]), at).some((e) => e.kind === "damage")).toBe(true);
  });

  it("victims: active monsters and destructible furniture in poison gas; not dormant monsters", () => {
    const sim = createSimulator(corridor([gasTrap(), monster("m", 6, 5), monster("d", 7, 5, { dormant: "absent" }), crate("c", 8, 5)]), makeRng(1));
    const evs = sim.gasExposure(1, cloud("g", [[6, 5], [7, 5], [8, 5]]), { x: 1, z: 5 });
    expect(evs.filter((e) => e.kind === "monster").map((e) => e.monster!.id)).toEqual(["m"]);
    expect(evs.filter((e) => e.kind === "furniture")).toMatchObject([{ furniture: { id: "c", amount: 3, hp: 96 } }]);
    expect(evs.some((e) => e.kind === "damage")).toBe(false);
  });

  it("sleep gas: the party only, with a save; monsters and furniture get nothing", () => {
    const { sim, checks } = withChecks([gasTrap({ gas: "sleep", saveVs: "poison", saveTarget: 21 }), monster("m", 5, 5), crate("c", 6, 5)]);
    const evs = sim.gasExposure(1, cloud("g", [[4, 5], [5, 5], [6, 5]]), at);
    expect(evs.map((e) => e.text)).toEqual(["Gas trap — the sleep gas — you fall asleep"]);
    expect(checks).toMatchObject([{ check: "save", actor: "party" }]);
    expect(sim.gasExposure(2, cloud("g", [[5, 5], [6, 5]]), at)).toEqual([]);
  });

  it("mist: no events and no rolls", () => {
    const { sim, checks } = withChecks([gasTrap({ gas: "mist (harmless)", saveVs: "death" }), monster("m", 5, 5), crate("c", 6, 5)]);
    expect(sim.gasExposure(1, cloud("g", [[4, 5], [5, 5], [6, 5]]), at)).toEqual([]);
    expect(checks).toEqual([]);
  });

  it("a lethal failed save is DEATH", () => {
    const sim = createSimulator(corridor([gasTrap({ lethal: true, saveVs: "death", saveTarget: 21 })]), makeRng(1));
    expect(sim.gasExposure(1, cloud("g", [[4, 5]]), at)).toMatchObject([{ kind: "damage", lethal: true }]);
  });

  it("a kill in gas fires the monster's death links", () => {
    const rx = trap("rx", "receiver", 1, 1, { channel: "dead" });
    const sim = createSimulator(corridor([gasTrap({ damage: "9" }), monster("m", 6, 5, { hitDice: "1", deathChannel: "dead" }), rx]), makeRng(1));
    const evs = sim.gasExposure(1, cloud("g", [[6, 5]]), { x: 1, z: 5 });
    expect(evs.find((e) => e.kind === "monster")?.monster).toMatchObject({ id: "m", dead: true });
    expect(evs.some((e) => e.kind === "broadcast" && e.channel === "dead")).toBe(true);
    expect(evs.some((e) => e.kind === "trigger" && e.sourceId === "rx")).toBe(true);
  });

  describe("monsters avoid gas", () => {
    const party = { x: 2, z: 5 };
    const run = (sim: Simulator, gasAt: ReturnType<typeof cloud>, turns: number, id = "w") => {
      const cells: CellRef[] = [];
      for (let t = 1; t <= turns; t++) { sim.step({ turn: t, player: party, prev: party, gasAt }); cells.push(posOf(sim, id)); }
      return cells;
    };

    it("a chaser routes round a gassy cell when there is another way", () => {
      const l = corridor([gasTrap(), monster("w", 9, 5)], [], [...Array.from({ length: 10 }, (_, i) => [i + 1, 4] as [number, number]), ...Array.from({ length: 10 }, (_, i) => [i + 1, 6] as [number, number])]);
      const cells = run(createSimulator(l, makeRng(1)), cloud("g", [[5, 5]]), 12);
      expect(cells.some((c) => c.x === 5 && c.z === 5)).toBe(false);
      const end = cells[cells.length - 1];
      expect(Math.abs(end.x - party.x) + Math.abs(end.z - party.z)).toBe(1);
    });

    it("it waits when gas fills the only corridor", () => {
      const cells = run(createSimulator(corridor([gasTrap(), monster("w", 9, 5)]), makeRng(1)), cloud("g", [[5, 5]]), 10);
      expect(cells.some((c) => c.x === 5)).toBe(false);
      expect(cells[cells.length - 1]).toEqual({ x: 6, z: 5 });
    });

    it("from gas of 0.8 it may step to 0.5 or clear air, never to 0.9", () => {
      const reading = (next: number) => (x: number, z: number) =>
        z !== 5 ? null : x === 5 ? { sourceId: "g", density: 0.8 } : x === 4 && next > 0 ? { sourceId: "g", density: next } : null;
      for (const [next, moves] of [[0.9, false], [0.5, true], [0, true]] as const) {
        const sim = createSimulator(corridor([gasTrap(), monster("w", 5, 5)]), makeRng(1));
        run(sim, reading(next), 1);
        expect(posOf(sim, "w").x, String(next)).toBe(moves ? 4 : 5);
      }
    });

    it("a charmed monster avoids gas", () => {
      const sim = createSimulator(corridor([gasTrap(), monster("w", 8, 5)]), makeRng(1));
      sim.patchMonster("w", { charmed: true });
      const cells = run(sim, cloud("g", [[5, 5]]), 8);
      expect(cells.some((c) => c.x === 5)).toBe(false);
      expect(cells[cells.length - 1]).toEqual({ x: 6, z: 5 });
    });

    it("an Ignores wards monster avoids gas", () => {
      const cells = run(createSimulator(corridor([gasTrap(), monster("w", 8, 5, { ignoresWards: true })]), makeRng(1)), cloud("g", [[5, 5]]), 8);
      expect(cells.some((c) => c.x === 5)).toBe(false);
    });

    it("a dormant release and an ambush spawn skip gassy cells", () => {
      const l = corridor([gasTrap(), monster("d", 6, 5, { dormant: "absent" }), trap("r", "receiver", 14, 14), monster("t", 12, 5, { dormant: "absent" })], [link("r", "d")]);
      const sim = createSimulator(l, makeRng(3));
      const gas = cloud("g", [[5, 5], [6, 5], [7, 5], [9, 5], [10, 5]]);
      sim.step({ turn: 1, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 }, gasAt: gas });
      expect(sim.fire("r", 2, { x: 2, z: 5 }).find((e) => e.released)?.released).toMatchObject({ id: "d", x: 8, z: 5 });
      // From the party at (12,5): distance 2-3 is x 10 and 9 (gassy), 4-6 is x 8 (the released goblin), 7 and 6 (gassy),
      // so the copy falls back to distance 1, x 11; with that taken there is nowhere left.
      const party = { x: 12, z: 5 };
      expect(posOf(sim, sim.spawnMonster("t", party, 3)!.id)).toEqual({ x: 11, z: 5 });
      expect(sim.spawnMonster("t", party, 4)).toBeUndefined();
    });
  });

  it("a gas trap deleted since the save is forgotten: restore doesn't throw", () => {
    const sim = createSimulator(corridor([gasTrap(), monster("m", 8, 5)]), makeRng(1));
    sim.fire("g", 1, at);
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const back = createSimulator(corridor([monster("m", 8, 5)]), makeRng(1), [], { from: snap });
    expect(back.stateOf("g")).toBeUndefined();
    expect(back.monsterState("m")).toBeDefined();
  });

  it("a deleted gas trap's delayed link still waiting in the save is dropped too: restore doesn't throw", () => {
    const target = trap("t", "needle", 9, 5, { hidden: false });
    const links: Link[] = [{ id: "l1", from: "g", to: "t", action: "activate", event: "any" }];
    const sim = createSimulator(corridor([gasTrap({ delay: 3 }), target], links), makeRng(1));
    sim.fire("g", 1, at);
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const pending = (decode(snap) as { pending: { kind: string; id: string }[] }).pending;
    expect(pending.some((p) => p.kind === "links" && p.id === "g")).toBe(true);
    const back = createSimulator(corridor([target]), makeRng(1), [], { from: snap });
    expect(back.stateOf("g")).toBeUndefined();
    expect(back.stateOf("t")).toBeDefined();
  });

  it("restores a snapshot from before gas clouds: the lingering fields are dropped", () => {
    const mk = () => corridor([gasTrap()]);
    const sim = createSimulator(mk(), makeRng(1));
    sim.fire("g", 1, at);
    const snap = decode(JSON.parse(JSON.stringify(sim.snapshot()))) as Record<string, unknown>;
    Object.assign((snap.state as Map<string, Record<string, unknown>>).get("g")!, { lingerStart: 3, lingerUntil: 6, hit: new Set(["@player", "m1"]) });
    const back = createSimulator(mk(), makeRng(1), [], { from: JSON.parse(JSON.stringify(encode(snap))) });
    const st = back.stateOf("g")!;
    for (const k of ["lingerStart", "lingerUntil", "hit"]) expect(st, k).not.toHaveProperty(k);
    expect(st.activations).toBe(1);
  });
});

describe("loot", () => {
  const loot = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "loot", x, z, props: { ...defaultProps(paramsFor("loot")), ...props } });
  const at = { x: 4, z: 5 };
  const interactWith = (sim: ReturnType<typeof createSimulator>, turn: number, cell: { x: number; z: number }, player = at) =>
    sim.step({ turn, player, prev: player, interact: cell });

  it("interacting opens it once and reports gold, gems and items", () => {
    const sim = createSimulator(levelWith([loot("c", 5, 5, { gold: "12", gems: "2", items: "Potion of healing, +1 sword" })], []), makeRng(4));
    const [ev] = interactWith(sim, 1, { x: 5, z: 5 });
    expect(ev).toMatchObject({ kind: "loot", sourceId: "c", loot: { id: "c", gold: 12, items: ["a Potion of healing", "a +1 sword"] } });
    expect(ev.loot!.gems).toHaveLength(2);
    for (const g of ev.loot!.gems) expect([10, 50, 100, 500, 1000]).toContain(g);
    expect(ev.text).toMatch(/Chest: you find 12 gp, 2 gems \(.*\), a Potion of healing, a \+1 sword/);
    expect(sim.lootState("c")).toEqual({ locked: false, opened: true });
    const again = interactWith(sim, 2, { x: 5, z: 5 });
    expect(again).toMatchObject([{ kind: "loot", text: "Chest: empty", loot: { firstOpen: false, gold: 0, gems: [], items: [], entries: [], spilled: [] } }]);
  });

  describe("spilling onto the floor", () => {
    const cell = { x: 5, z: 5 };
    const mk = () => createSimulator(levelWith([loot("c", 5, 5, { gold: "7", items: "Potion, Sword" })], []), makeRng(3));
    const item = (uid: string) => ({ uid, defId: null, name: uid, sprite: "", kind: "junk", valueTier: 0, value: 0, slots: 1 });
    const cellOf = (f: { x: number; z: number }) => ({ x: Math.floor(f.x), z: Math.floor(f.z) });

    it("opening spills every entry in front of the container, towards the player", () => {
      const sim = mk();
      const [ev] = interactWith(sim, 1, cell); // player at (4,5), west of the chest
      const { entries, spilled } = ev.loot!;
      expect(entries.map((e) => e.name)).toEqual(["7 gp", "a Potion", "a Sword"]);
      expect(spilled.map((f) => f.item)).toEqual(entries);
      for (const f of spilled) {
        expect(cellOf(f)).toEqual(cell);
        expect(f.x).toBeLessThan(5.5); // the west half, nearest the player
        expect(f.sourceId).toBe("c");
      }
      expect(sim.floorItems()).toEqual(spilled);
      expect(sim.lootState("c")).toEqual({ locked: false, opened: true });
    });

    it("a second open finds it empty and spills nothing more", () => {
      const sim = mk();
      interactWith(sim, 1, cell);
      const [ev] = interactWith(sim, 2, cell);
      expect(ev).toMatchObject({ text: "Chest: empty", loot: { firstOpen: false, entries: [], spilled: [] } });
      expect(sim.floorItems()).toHaveLength(3);
    });

    it("a locked container spills nothing", () => {
      const sim = createSimulator(levelWith([loot("c", 5, 5, { gold: "7", startsLocked: true })], []), makeRng(3));
      expect(interactWith(sim, 1, cell)).toMatchObject([{ kind: "message", text: "Chest: it's locked" }]);
      expect(sim.floorItems()).toEqual([]);
    });

    it("walk-over loot underfoot spills into the half of the player's cell they face", () => {
      const sim = createSimulator(levelWith([loot("w", 4, 5, { blocksMove: false, gold: "5" })], []), makeRng(1));
      const [ev] = interactWith(sim, 1, { x: 4, z: 4 }); // facing north
      const [f] = ev.loot!.spilled;
      expect(cellOf(f)).toEqual(at);
      expect(f.z).toBeLessThan(5.5);
    });

    it("pickUp removes the right items and ignores unknown uids", () => {
      const sim = mk();
      const [coins, potion, sword] = interactWith(sim, 1, cell)[0].loot!.entries;
      expect(sim.pickUp([sword.uid, "nope"])).toEqual([sword]);
      expect(sim.floorItems().map((f) => f.item.uid)).toEqual([coins.uid, potion.uid]);
      expect(sim.pickUp(["nope"])).toEqual([]);
    });

    it("dropItems scatters items in the half of the cell towards the given direction", () => {
      const sim = createSimulator(levelWith([], []), makeRng(1));
      const placed = sim.dropItems([item("a"), item("b")], at, { x: 1, z: 0 });
      expect(placed.map((f) => f.item.uid)).toEqual(["a", "b"]);
      for (const f of placed) {
        expect(cellOf(f)).toEqual(at);
        expect(f.x).toBeGreaterThan(4.5);
        expect(f).not.toHaveProperty("sourceId");
      }
      expect(sim.floorItems()).toEqual(placed);
    });

    it("floor items are copies (changing them doesn't move anything)", () => {
      const sim = mk();
      interactWith(sim, 1, cell);
      const list = sim.floorItems();
      list[0].x = 99;
      list[0].item.name = "changed";
      expect(sim.floorItems()[0].x).not.toBe(99);
      expect(sim.floorItems()[0].item.name).toBe("7 gp");
    });
  });

  it("only opens when you interact with its cell", () => {
    const sim = createSimulator(levelWith([loot("c", 5, 5)], []), makeRng(1));
    expect(sim.step({ turn: 1, player: at, prev: at })).toEqual([]);
    expect(interactWith(sim, 2, { x: 4, z: 4 })).toEqual([]);
  });

  it("walk-over loot opens when you interact standing on it", () => {
    const sim = createSimulator(levelWith([loot("pile", 4, 5, { type: "coin pile", blocksMove: false, gold: "5" })], []), makeRng(1));
    expect(interactWith(sim, 1, { x: 4, z: 4 })).toMatchObject([{ kind: "loot", text: "Coin pile: you find 5 gp" }]);
  });

  it("locked loot stays shut until a link unlocks it", () => {
    const objs = [loot("c", 5, 5, { startsLocked: true, gold: "3" }), trap("l", "lever", 9, 9)];
    const sim = createSimulator(levelWith(objs, [link("l", "c", "toggle")]), makeRng(1));
    expect(interactWith(sim, 1, { x: 5, z: 5 })).toMatchObject([{ kind: "message", text: "Chest: it's locked" }]);
    expect(sim.fire("l", 2).find((e) => e.sourceId === "c")).toMatchObject({ kind: "state", text: "Chest: unlocks with a click" });
    expect(interactWith(sim, 3, { x: 5, z: 5 })).toMatchObject([{ kind: "loot", loot: { gold: 3 } }]);
  });

  it("a lock link locks an unlocked container, and doesn't unlock a locked one", () => {
    const objs = [loot("c", 5, 5, { gold: "3" }), trap("l", "lever", 9, 9)];
    const sim = createSimulator(levelWith(objs, [link("l", "c", "lock")]), makeRng(1));
    expect(sim.fire("l", 1).find((e) => e.sourceId === "c")).toMatchObject({ kind: "state", text: "Chest: locks with a click" });
    expect(sim.lootState("c")!.locked).toBe(true);
    expect(sim.fire("l", 2).find((e) => e.sourceId === "c")).toBeUndefined();
    expect(sim.lootState("c")!.locked).toBe(true);
    expect(interactWith(sim, 3, { x: 5, z: 5 })).toMatchObject([{ kind: "message", text: "Chest: it's locked" }]);
  });

  it("an unlock link unlocks a locked container", () => {
    const objs = [loot("c", 5, 5, { startsLocked: true, gold: "3" }), trap("l", "lever", 9, 9)];
    const sim = createSimulator(levelWith(objs, [link("l", "c", "unlock")]), makeRng(1));
    expect(sim.fire("l", 1).find((e) => e.sourceId === "c")).toMatchObject({ kind: "state", text: "Chest: unlocks with a click" });
    expect(sim.lootState("c")!.locked).toBe(false);
    expect(interactWith(sim, 2, { x: 5, z: 5 })).toMatchObject([{ kind: "loot", loot: { gold: 3 } }]);
  });

  it("an empty container says so, and a treasure tamper on its cell still fires", () => {
    const objs = [loot("c", 5, 5, { gold: "0", name: "Old urn" }), trap("t", "treasureTamper", 5, 5)];
    const evs = interactWith(createSimulator(levelWith(objs, []), makeRng(1)), 1, { x: 5, z: 5 });
    expect(evs.map((e) => [e.kind, e.sourceId])).toEqual([["loot", "c"], ["trigger", "t"]]);
    expect(evs[0].text).toBe("Old urn: it's empty");
  });
});

describe("remote interact (Click range)", () => {
  const me = { x: 2, z: 2 };
  const loot = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "loot", x, z, props: { ...defaultProps(paramsFor("loot")), ...props } });
  it("a far click opens the far chest, not walk-over loot underfoot", () => {
    const pile = loot("pile", 2, 2, { gold: "1", blocksMove: false });
    const chest = loot("chest", 2, 5, { gold: "9" });
    const sim = createSimulator(levelWith([pile, chest], []), makeRng(1));
    const evs = sim.step({ turn: 1, player: me, prev: me, interact: { x: 2, z: 5 }, interactRemote: true });
    expect(evs.filter((e) => e.kind === "loot").map((e) => e.sourceId)).toEqual(["chest"]);
  });
  it("a far click on a lever's or button's mount wall fires it from the open side; other cells or sides don't", () => {
    for (const type of ["lever", "wallButton"]) {
      const o = { ...trap("w", type, 2, 6), facing: 0 as const }; // facing north: open side north, mounted on (2,7)
      const fire = (interact: { x: number; z: number }, player = me) =>
        createSimulator(levelWith([o], []), makeRng(1)).step({ turn: 1, player, prev: player, interact, interactRemote: true }).some((e) => e.sourceId === "w");
      expect(fire({ x: 2, z: 7 })).toBe(true);
      expect(fire({ x: 2, z: 6 })).toBe(false);
      expect(fire({ x: 2, z: 5 })).toBe(false);
      expect(fire({ x: 2, z: 7 }, { x: 2, z: 9 })).toBe(false); // behind the wall
      expect(fire({ x: 2, z: 7 }, { x: 4, z: 6 })).toBe(true); // diagonal-ish, on the open side
    }
  });
  it("interactWallIds limits which wall triggers on the clicked wall cell fire", () => {
    const a = { ...trap("a", "lever", 2, 6), facing: 0 as const };
    const b = { ...trap("b", "lever", 2, 6), facing: 0 as const };
    const fired = (ids?: string[]) => createSimulator(levelWith([a, b], []), makeRng(1))
      .step({ turn: 1, player: me, prev: me, interact: { x: 2, z: 7 }, interactRemote: true, ...(ids ? { interactWallIds: ids } : {}) })
      .map((e) => e.sourceId).filter((id) => id === "a" || id === "b");
    expect(fired(["a"])).toEqual(["a"]);
    expect(fired([])).toEqual([]);
    expect(fired().sort()).toEqual(["a", "b"]);
  });
  it("a far click doesn't read a walk-over sign underfoot, or fire a lever clicked on its own cell", () => {
    const sign: PlacedObject = { id: "s", kind: "decoration", x: 2, z: 2, props: { type: "sign", notes: "Hi", blocksMove: false, readOn: "interact" } };
    const lever = { ...trap("lv", "lever", 2, 5), facing: 0 as const };
    const sim = createSimulator(levelWith([sign, lever, loot("chest", 2, 5, { gold: "1" })], []), makeRng(1));
    const evs = sim.step({ turn: 1, player: me, prev: me, interact: { x: 2, z: 5 }, interactRemote: true });
    expect(evs.some((e) => e.sourceId === "s")).toBe(false);
    expect(evs.some((e) => e.sourceId === "lv")).toBe(false);
    expect(evs.some((e) => e.sourceId === "chest")).toBe(true);
  });
  it("a far click doesn't set off an interact trigger under the party; a faced one still does", () => {
    const tamper = trap("t", "treasureTamper", 2, 2);
    const far = createSimulator(levelWith([tamper], []), makeRng(1));
    expect(far.step({ turn: 1, player: me, prev: me, interact: { x: 2, z: 5 }, interactRemote: true }).filter((e) => e.sourceId === "t")).toEqual([]);
    const near = createSimulator(levelWith([tamper], []), makeRng(1));
    expect(near.step({ turn: 1, player: me, prev: me, interact: { x: 2, z: 3 } }).some((e) => e.sourceId === "t")).toBe(true);
  });
});

describe("placed items", () => {
  const potion: ItemDef = { id: "item_potion", name: "Potion of healing", sprite: "items/0020 bottle of poison", kind: "consumable", valueTier: 2, slots: 1, value: 25 };
  const placed = (id: string, x: number, z: number, props: Record<string, unknown>): PlacedObject =>
    ({ id, kind: "item", x, z, props: { ...defaultProps(paramsFor("item")), ...props } });

  it("lie on the floor at their cell centres, with uid placed_<id> and the def's sprite or the override", () => {
    const level = levelWith([placed("a", 2, 3, { itemId: "item_potion" }), placed("b", 4, 4, { itemId: "item_potion", sprite: "custom" })], []);
    const sim = createSimulator(level, makeRng(1), [potion]);
    expect(sim.floorItems()).toEqual([
      { item: { uid: "placed_a", defId: "item_potion", name: "a Potion of healing", baseName: "Potion of healing", article: "a", sprite: "items/0020 bottle of poison", kind: "consumable", valueTier: 2, value: 25, slots: 1 }, x: 2.5, z: 3.5, sourceId: "a" },
      { item: expect.objectContaining({ uid: "placed_b", sprite: "custom" }), x: 4.5, z: 4.5, sourceId: "b" },
    ]);
  });

  it("a blank itemId is a coin pile with the coin sprite for its gold", () => {
    const sim = createSimulator(levelWith([placed("c", 1, 1, { itemId: "", gold: 50 })], []), makeRng(1), []);
    expect(sim.floorItems()[0]!.item).toEqual({ uid: "placed_c", defId: null, name: "50 gp", sprite: coinSprite(50), kind: "coins", valueTier: 1, value: 50, amount: 50, slots: 1 });
  });

  it("an item whose catalogue entry is gone is skipped", () => {
    const level = levelWith([placed("a", 2, 3, { itemId: "item_deleted" })], []);
    expect(createSimulator(level, makeRng(1), [potion]).floorItems()).toEqual([]);
    expect(placedFloorItems(level, new Map(), makeRng(1))).toEqual([]);
  });

  it("pickUp removes them", () => {
    const sim = createSimulator(levelWith([placed("a", 2, 3, { itemId: "item_potion" })], []), makeRng(1), [potion]);
    expect(sim.pickUp(["placed_a"]).map((i) => i.uid)).toEqual(["placed_a"]);
    expect(sim.floorItems()).toEqual([]);
  });

  it("setFloorAmount shrinks a coin pile in place (same uid and spot), and refuses non-coins", () => {
    const sim = createSimulator(levelWith([placed("c", 1, 1, { gold: 700 }), placed("a", 2, 3, { itemId: "item_potion" })], []), makeRng(1), [potion]);
    const after = sim.setFloorAmount("placed_c", 40)!;
    expect(after).toMatchObject({ x: 1.5, z: 1.5, item: { uid: "placed_c", amount: 40, value: 40, name: "40 gp", sprite: coinSprite(40) } });
    expect(sim.floorItems()[0]).toEqual(after);
    expect(sim.setFloorAmount("placed_a", 3)).toBeUndefined();
    expect(sim.setFloorAmount("placed_c", 0)).toBeUndefined();
    expect(sim.setFloorAmount("nope", 3)).toBeUndefined();
  });

  it("spilled loot coins draw the coin sprite for their gold", () => {
    const chest: PlacedObject = { id: "c", kind: "loot", x: 5, z: 5, props: { ...defaultProps(paramsFor("loot")), gold: "90" } };
    const sim = createSimulator(levelWith([chest], []), makeRng(1));
    const [ev] = sim.step({ turn: 1, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 }, interact: { x: 5, z: 5 } });
    expect(ev!.loot!.entries[0]).toMatchObject({ kind: "coins", amount: 90, sprite: coinSprite(90) });
  });
});

describe("loot entries", () => {
  const loot = (id: string, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "loot", x: 5, z: 5, props: { ...defaultProps(paramsFor("loot")), gold: "0", ...props } });
  const at = { x: 4, z: 5 };
  const open = (sim: ReturnType<typeof createSimulator>, turn: number) => {
    const o = sim.step({ turn, player: at, prev: at, interact: { x: 5, z: 5 } });
    expect(o[0].kind).toBe("loot");
    return o[0].loot!;
  };
  const defs: ItemDef[] = [
    { id: "a", name: "Candlestick", sprite: "s", kind: "treasure", valueTier: 2, slots: 2 },
    { id: "b", name: "Crown", sprite: "", kind: "treasure", valueTier: 4, slots: 1, value: 750 },
    { id: "r", name: "Rags", sprite: "", kind: "junk", valueTier: 0, slots: 1 },
  ];

  it("itemIds resolve to entries in order, with unique uids, skipping unknown ids and tolerating bad props", () => {
    const sim = createSimulator(levelWith([loot("c", { itemIds: ["a", "gone", "a", "b"] })], []), makeRng(3), defs);
    const l = open(sim, 1);
    expect(l.entries.map((e) => e.defId)).toEqual(["a", "a", "b"]);
    expect(l.entries[0]).toMatchObject({ name: "a Candlestick", baseName: "Candlestick", article: "a", sprite: "s", kind: "treasure", valueTier: 2, slots: 2 });
    expect(new Set(l.entries.map((e) => e.uid)).size).toBe(3);
    expect(l.items).toEqual(["a Candlestick", "a Candlestick", "a Crown"]);
    expect(open(createSimulator(levelWith([loot("c", { itemIds: "a" })], []), makeRng(1), defs), 1).entries).toEqual([]);
    expect(open(createSimulator(levelWith([loot("c", { itemIds: undefined })], []), makeRng(1), defs), 1).entries).toEqual([]);
  });

  it("uids differ across containers", () => {
    const l = levelWith([loot("c", { itemIds: ["a"] }), { ...loot("d", { itemIds: ["a"] }), x: 6 }], []);
    const sim = createSimulator(l, makeRng(1), defs);
    const first = open(sim, 1);
    const second = sim.step({ turn: 2, player: at, prev: at, interact: { x: 6, z: 5 } })[0].loot!;
    expect(first.entries[0].uid).not.toBe(second.entries[0].uid);
  });

  it("explicit value is used verbatim; derived values stay within tier +/-25%", () => {
    for (let seed = 1; seed < 20; seed++) {
      const l = open(createSimulator(levelWith([loot("c", { itemIds: ["a", "b", "r"] })], []), makeRng(seed), defs), 1);
      expect(l.entries[0].value).toBeGreaterThanOrEqual(Math.round(25 * 0.75));
      expect(l.entries[0].value).toBeLessThanOrEqual(Math.round(25 * 1.25));
      expect(l.entries[1].value).toBe(750);
      expect([0, 1]).toContain(l.entries[2].value);
    }
  });

  it("legacy text names use the catalogue case-insensitively, else become tier 1, 1-slot treasure", () => {
    const l = open(createSimulator(levelWith([loot("c", { items: "candlestick, Mystery thing" })], []), makeRng(2), defs), 1);
    expect(l.items).toEqual(["a Candlestick", "a Mystery thing"]);
    expect(l.entries[0]).toMatchObject({ defId: "a", slots: 2 });
    expect(l.entries[1]).toMatchObject({ defId: null, name: "a Mystery thing", baseName: "Mystery thing", article: "a", kind: "treasure", valueTier: 1, slots: 1 });
  });

  it("coins and gems become entries with slots and tiers; gold/gems/items are unchanged", () => {
    const l = open(createSimulator(levelWith([loot("c", { gold: "250", gems: "3" })], []), makeRng(4)), 1);
    const [coins, ...gems] = l.entries;
    expect(coins).toMatchObject({ kind: "coins", name: "250 gp", amount: 250, value: 250, slots: 3, valueTier: 2, defId: null });
    expect(l.gold).toBe(250);
    expect(gems).toHaveLength(3);
    gems.forEach((e, i) => expect(e).toMatchObject({ name: "a gem", baseName: "gem", article: "a", value: l.gems[i], valueTier: gemTier(l.gems[i]), slots: 1 }));
    expect(l.items).toEqual([]);
  });
});

describe("item quality", () => {
  const vase: ItemDef = { id: "vase", name: "ceramic vase", sprite: "items/0030 {v} ceramic vase", kind: "treasure", valueTier: 2, slots: 1, value: 30, variableQuality: true };
  const plain: ItemDef = { id: "cup", name: "cup", sprite: "", kind: "treasure", valueTier: 2, slots: 1, value: 30 };
  /** An rng returning `r` every time that counts its draws. */
  const counting = (r: number) => { const rng = () => (rng.calls++, r); rng.calls = 0; return rng; };

  it("a variable item at depth 1 with a low draw is ordinary: base value, no word or symbol", () => {
    const rng = counting(0.5);
    const it = itemFromDef(vase, "u", rng, 1);
    expect(rng.calls).toBe(1);
    expect(it).toMatchObject({ name: "a ceramic vase", baseName: "ceramic vase", article: "a", quality: "ordinary", qualityWord: "", qualitySymbol: "", value: 30, valueTier: 2 });
  });

  it("at depth 8 a high draw is masterful: ×2 + 30, tier recomputed, only the name bracketed", () => {
    const it = itemFromDef(vase, "u", counting(0.999), 8);
    expect(it).toMatchObject({ name: "a masterful ☼ceramic vase☼", baseName: "ceramic vase", article: "a", quality: "masterful", qualityWord: "masterful", qualitySymbol: "☼", value: 90, valueTier: 3 });
  });

  it("non-variable items draw nothing extra and carry no quality fields", () => {
    const rng = counting(0.999);
    const it = itemFromDef(plain, "u", rng, 8);
    expect(rng.calls).toBe(0);
    expect(it).toEqual({ uid: "u", defId: "cup", name: "a cup", baseName: "cup", article: "a", sprite: "", kind: "treasure", valueTier: 2, value: 30, slots: 1 });
  });

  it("a tier-derived variable item draws its value first, then its quality", () => {
    const draws = [0.5, 0.999];
    const rng = () => draws.shift()!;
    const it = itemFromDef({ ...vase, value: undefined }, "u", rng, 8);
    expect(draws).toEqual([]);
    expect(it.quality).toBe("masterful");
    expect(it.value).toBe(25 * 2 + 30);
  });

  it("copies the def's look onto the instance, plain and variable quality; none when the def has none", () => {
    const look = { tint: "#ff0000", tintStrength: 0.5, effects: [{ id: "fx1", type: "glow" as const, enabled: true, params: {} }] };
    const a = itemFromDef({ ...plain, ...look }, "u", counting(0), 1);
    expect(a.tint).toBe("#ff0000");
    expect(a.tintStrength).toBe(0.5);
    expect(a.effects).toHaveLength(1);
    const b = itemFromDef({ ...vase, ...look }, "u", counting(0.5), 1);
    expect([b.tint, b.tintStrength, b.effects?.length]).toEqual(["#ff0000", 0.5, 1]);
    for (const it of [itemFromDef(plain, "u", counting(0), 1), itemFromDef(vase, "u", counting(0.5), 1)]) {
      expect(it).not.toHaveProperty("tint");
      expect(it).not.toHaveProperty("tintStrength");
      expect(it).not.toHaveProperty("effects");
    }
  });

  it("a floor item's look survives a snapshot round trip; a hand-edited one is cleaned", () => {
    const lvl = levelWith([], []);
    const base = { defId: null, name: "x", sprite: "", kind: "junk", valueTier: 0, value: 0, slots: 1 };
    const sim = createSimulator(lvl, makeRng(1));
    sim.dropItems([{ ...base, uid: "a", tint: "#ff0000", tintStrength: 0.5 }, { ...base, uid: "b" }], { x: 2, z: 2 }, { x: 0, z: 1 });
    const raw = decode(sim.snapshot()) as { floor: { item: Record<string, unknown> }[] };
    const back = createSimulator(lvl, makeRng(1), [], { from: encode(raw) });
    expect(back.floorItems().find((f) => f.item.uid === "a")!.item).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    expect(back.floorItems().find((f) => f.item.uid === "b")!.item).not.toHaveProperty("tint");
    raw.floor.find((f) => f.item.uid === "a")!.item.tint = "javascript:1";
    const cleaned = createSimulator(lvl, makeRng(1), [], { from: encode(raw) });
    expect(cleaned.floorItems().find((f) => f.item.uid === "a")!.item).not.toHaveProperty("tint");
  });

  it("a custom or empty article is used as written", () => {
    expect(itemFromDef({ ...plain, name: "gold bars", article: "" }, "u", counting(0), 1)).toMatchObject({ name: "gold bars", article: "" });
    expect(itemFromDef({ ...vase, name: "boots", article: "a pair of" }, "u", counting(0.999), 8).name).toBe("a pair of masterful ☼boots☼");
  });

  it("placed items and loot roll at the simulator's depth, once", () => {
    const placedVase: PlacedObject = { id: "p", kind: "item", x: 2, z: 2, props: { ...defaultProps(paramsFor("item")), itemId: "vase" } };
    const chest: PlacedObject = { id: "c", kind: "loot", x: 5, z: 5, props: { ...defaultProps(paramsFor("loot")), gold: "0", itemIds: ["vase"] } };
    const level = levelWith([placedVase, chest], []);
    expect(placedFloorItems(level, new Map([["vase", vase]]), () => 0.999, 8)[0]!.item.quality).toBe("masterful");
    expect(placedFloorItems(level, new Map([["vase", vase]]), () => 0.999)[0]!.item.quality).toBe("finelyCrafted");
    const sim = createSimulator(level, () => 0.999, [vase], { depth: 8 });
    expect(sim.floorItems()[0]!.item).toMatchObject({ quality: "masterful", value: 90 });
    const [ev] = sim.step({ turn: 1, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 }, interact: { x: 5, z: 5 } });
    expect(ev!.loot!.entries[0]).toMatchObject({ quality: "masterful", name: "a masterful ☼ceramic vase☼" });
    // Picking up and dropping keeps the rolled instance.
    const [held] = sim.pickUp(["placed_p"]);
    const [dropped] = sim.dropItems([held!], { x: 2, z: 2 }, { x: 1, z: 0 });
    expect(dropped!.item).toEqual(held);
  });

  it("gems are \"a gem\" and the loot line still groups them", () => {
    const chest: PlacedObject = { id: "c", kind: "loot", x: 5, z: 5, props: { ...defaultProps(paramsFor("loot")), gold: "0", gems: "2", items: "Old coin" } };
    const sim = createSimulator(levelWith([chest], []), makeRng(5));
    const [ev] = sim.step({ turn: 1, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 }, interact: { x: 5, z: 5 } });
    expect(ev!.text).toMatch(/you find 2 gems \(\d+ gp, \d+ gp\), an Old coin$/);
  });
});

describe("animated blade traps", () => {
  const always = (v: number) => () => v;
  /** Step onto the trap and stay a turn: [before, fire turn, next turn]. */
  const stepOn = (t: PlacedObject, rng: () => number) => {
    const sim = createSimulator(levelWith([t], []), rng);
    return walk(sim, [[t.x - 1, t.z], [t.x, t.z], [t.x, t.z]]);
  };
  /** The turn the attack resolves: on the fully extended frame, a turn after firing. */
  const strikeTurn = { axeBlade: 2, serratedDisc: 2, spikes: 2 } as const;

  for (const type of ["axeBlade", "serratedDisc", "spikes"] as const) {
    it(`${type}: d20 + attack bonus vs 11 hits for damage or misses`, () => {
      const at = strikeTurn[type];
      const hit = stepOn(trap("b", type, 5, 5, { damage: "1d8" }), always(0.95))[at];
      expect(hit[0]).toMatchObject({ kind: "damage", sourceId: "b", damageType: type === "spikes" ? "piercing" : "slashing" });
      expect(hit[0].amount).toBeGreaterThan(0);
      const miss = stepOn(trap("b", type, 5, 5), always(0))[at];
      expect(miss[0]).toMatchObject({ kind: "effect", sourceId: "b" });
      expect(miss[0].text).toContain("misses");
      // 1 + bonus 2 = 3 misses, but a +10 bonus makes the same roll a hit (1 + 10 = 11).
      expect(stepOn(trap("b", type, 5, 5, { attackBonus: 10 }), always(0))[at][0].kind).toBe("damage");
    });

    it(`${type}: the fire turn carries bladeSwing (starts the animation) exactly once`, () => {
      const turns = stepOn(trap("b", type, 5, 5), always(0.95));
      expect(turns.map((t) => t.filter((e) => e.bladeSwing?.id === "b").length)).toEqual([0, 1, 0]);
    });
  }

  it("the axe strikes on its fully extended frame: no damage on the fire turn, the hit lands next turn", () => {
    const [, fire, extended] = stepOn(trap("b", "axeBlade", 5, 5), always(0.95));
    expect(fire.map((e) => e.kind)).toEqual(["effect"]);
    expect(fire[0].text).toContain("swings!");
    expect(extended[0]).toMatchObject({ kind: "damage", sourceId: "b" });
  });

  for (const type of ["axeBlade", "serratedDisc", "spikes"] as const) {
    it(`${type}: a hidden blade is revealed for good once it swings`, () => {
      const sim = createSimulator(levelWith([trap("b", type, 5, 5, { hidden: true })], []), always(0.95));
      expect(sim.stateOf("b")?.revealed).toBe(false);
      walk(sim, [[4, 5]]);
      expect(sim.stateOf("b")?.revealed).toBe(false);
      walk(sim, [[4, 5], [5, 5], [4, 5], [4, 5], [4, 5]]);
      expect(sim.stateOf("b")?.revealed).toBe(true); // still seen after it retracts
    });
  }

  it("other hidden traps are revealed when they go off", () => {
    const sim = createSimulator(levelWith([trap("p", "pit", 5, 5, { hidden: true })], []), always(0.95));
    walk(sim, [[4, 5]]);
    expect(sim.stateOf("p")?.revealed).toBe(false);
    walk(sim, [[4, 5], [5, 5]], 2);
    expect(sim.stateOf("p")?.revealed).toBe(true);
  });

  for (const type of ["axeBlade", "serratedDisc", "spikes"] as const) {
    it(`${type}: hits whoever is in its cell when fully extended, not when it fired`, () => {
      const sim = createSimulator(levelWith([trap("b", type, 5, 5)], []), always(0.95));
      // Step on (fires), then step off before it's fully extended: the strike finds nobody.
      const [, fire, off] = walk(sim, [[4, 5], [5, 5], [4, 5]]);
      expect(fire.some((e) => e.kind === "damage")).toBe(false);
      expect(off[0].text).toContain("nobody in reach");
    });
  }

  describe("serrated disc spin", () => {
    const spinPath: [number, number][] = [[4, 5], [5, 5], [5, 5], [5, 5], [5, 5], [5, 5], [5, 5]];
    const run = (props: Record<string, unknown>, rng = always(0.95)) =>
      walk(createSimulator(levelWith([trap("d", "serratedDisc", 5, 5, props)], []), rng), spinPath);

    it("spinTurns defaults to 1 and is a registry param with a minimum of 1", () => {
      const p = getTrapType("serratedDisc")?.params.find((q) => q.key === "spinTurns");
      expect(p).toMatchObject({ type: "int", min: 1, default: 1 });
    });

    it("strikes once per spin turn while the party stays in contact, and carries spinTurns on the swing", () => {
      const turns = run({ spinTurns: 3 });
      expect(turns[1].find((e) => e.bladeSwing)?.bladeSwing).toEqual({ id: "d", spinTurns: 3 });
      expect(turns.map((t) => t.filter((e) => e.kind === "damage").length)).toEqual([0, 0, 1, 1, 1, 0, 0]);
    });

    it("discSpin reports the firing turn and spin turns while strikes are pending; spinTurns is capped at 99", () => {
      const sim = createSimulator(levelWith([trap("d", "serratedDisc", 5, 5, { spinTurns: 1e9 })], []), always(0.95));
      expect(sim.discSpin("d")).toBeUndefined();
      walk(sim, [[4, 5], [5, 5]]); // fires on the second step
      expect(sim.discSpin("d")).toEqual({ firedTurn: 2, spinTurns: 99 });
      const raw = decode(sim.snapshot()) as { pending: { n?: unknown }[] };
      expect(raw.pending).toHaveLength(99);
      raw.pending[0].n = "3";
      expect(() => createSimulator(levelWith([trap("d", "serratedDisc", 5, 5)], []), always(0.95), [], { from: encode(raw) })).toThrow(/bad pending entry/);
    });

    it("a missing or bad spinTurns counts as 1", () => {
      for (const spinTurns of [undefined, 0, -4, "x"]) {
        const turns = run({ spinTurns });
        expect(turns.map((t) => t.filter((e) => e.kind === "damage").length)).toEqual([0, 0, 1, 0, 0, 0, 0]);
      }
    });

    it("no damage once it stops spinning, and no log noise on later spin turns with nobody in contact", () => {
      const sim = createSimulator(levelWith([trap("d", "serratedDisc", 5, 5, { spinTurns: 3 })], []), always(0.95));
      const turns = walk(sim, [[4, 5], [5, 5], [4, 5], [4, 5], [4, 5], [4, 5]]);
      expect(turns[2][0].text).toContain("nobody in reach"); // first spin turn
      expect(turns[3]).toEqual([]);
      expect(turns[4]).toEqual([]);
    });

    it("a re-trigger mid-cycle restarts the spin instead of stacking strikes", () => {
      const sim = createSimulator(levelWith([trap("d", "serratedDisc", 5, 5, { spinTurns: 3, rearm: "always" })], []), always(0.95));
      const turns = walk(sim, [[4, 5], [5, 5], [4, 5], [5, 5], [5, 5], [5, 5], [5, 5], [5, 5]]);
      expect(turns.flat().filter((e) => e.bladeSwing).length).toBe(2);
      // fired on turns 2 and 4: strikes only on turns 5..7
      expect(turns.map((t) => t.filter((e) => e.kind === "damage").length)).toEqual([0, 0, 0, 0, 1, 1, 1, 0]);
    });

    it("a broken disc does not strike on later spin turns", () => {
      const sim = createSimulator(levelWith([trap("d", "serratedDisc", 5, 5, { spinTurns: 3 })], []), always(0.95));
      walk(sim, [[4, 5], [5, 5]]);
      sim.patchState("d", { broken: true });
      const after = walk(sim, [[5, 5], [5, 5], [5, 5]], 3);
      expect(after.flat().some((e) => e.kind === "damage")).toBe(false);
    });
  });

  it("the disc affects the cell in front of its wall, nothing elsewhere", () => {
    const sim = createSimulator(levelWith([trap("d", "serratedDisc", 5, 5)], []), always(0.95));
    const evs = walk(sim, [[3, 5], [4, 5]]);
    expect(evs[1]).toEqual([]);
  });

  it("re-arm reset blocks a second hit until rearmTurns have passed", () => {
    const sim = createSimulator(levelWith([trap("b", "axeBlade", 5, 5, { rearm: "reset", rearmTurns: 3 })], []), always(0.95));
    const swings = walk(sim, [[4, 5], [5, 5], [4, 5], [5, 5], [4, 5], [5, 5]]).map((t) => t.filter((e) => e.bladeSwing).length);
    expect(swings).toEqual([0, 1, 0, 0, 0, 1]);
  });

  it("is a billboard by default and has no scythe", () => {
    expect(getTrapType("scythe")).toBeUndefined();
    expect(getTrapType("axeBlade")?.footprint).toBe("cell");
    expect(getTrapType("serratedDisc")?.footprint).toBe("wall");
  });
});

describe("timers", () => {
  const stepAt = (sim: Simulator, turn: number) => sim.step({ turn, player: { x: 1, z: 1 }, prev: { x: 1, z: 1 } });
  const timerLevel = (timerProps: Record<string, unknown>, withPlate = false) => {
    const objs = [
      trap("timer", "timer", 3, 3, { delay: 3, ...timerProps }),
      trap("bc", "broadcast", 4, 3),
      trap("axe", "axeBlade", 4, 4),
      ...(withPlate ? [trap("plate", "pressurePlate", 5, 5)] : []),
    ];
    const level = levelWith(objs, [link("timer", "axe"), link("timer", "bc"), ...(withPlate ? [link("plate", "timer")] : [])]);
    dig(level, [[1, 1], [5, 5], [5, 4]]);
    return level;
  };
  const text = (evs: SimEvent[]) => evs.map((e) => e.text).join("|");

  it("a lone enabled Timer runs from level load and fires both links after N turns", () => {
    const sim = createSimulator(timerLevel({}), makeRng(1));
    const t1 = stepAt(sim, 1);
    expect(text(t1)).toContain("started (3 turns)");
    expect(sim.stateOf("timer")?.pendingAt).toBe(4);
    expect(stepAt(sim, 2)).toEqual([]);
    expect(stepAt(sim, 3)).toEqual([]);
    const fire = stepAt(sim, 4);
    expect(text(fire)).toContain("time's up!");
    expect(fire.some((e) => e.sourceId === "axe")).toBe(true);
    expect(fire.filter((e) => e.kind === "broadcast").length).toBe(1);
    expect(sim.stateOf("timer")?.pendingAt).toBeUndefined();
    // The axe's strike lands on its fully extended frame, the turn after it fires.
    expect(stepAt(sim, 5).every((e) => e.sourceId === "axe")).toBe(true);
    expect(stepAt(sim, 8)).toEqual([]);
  });

  it("a disabled Timer waits for a plate link, then fires after N turns", () => {
    const sim = createSimulator(timerLevel({ startsEnabled: false }, true), makeRng(1));
    for (let t = 1; t <= 5; t++) expect(stepAt(sim, t)).toEqual([]);
    const onPlate = sim.step({ turn: 6, player: { x: 5, z: 5 }, prev: { x: 5, z: 4 } });
    expect(text(onPlate)).toContain("started (3 turns)");
    expect(sim.stateOf("timer")?.enabled).toBe(true);
    const rest = (t: number) => sim.step({ turn: t, player: { x: 5, z: 5 }, prev: { x: 5, z: 5 } });
    expect(rest(7)).toEqual([]);
    expect(rest(8)).toEqual([]);
    const fire = rest(9);
    expect(text(fire)).toContain("time's up!");
    expect(fire.some((e) => e.sourceId === "axe")).toBe(true);
    expect(fire.filter((e) => e.kind === "broadcast").length).toBe(1);
  });

  it("Repeat loops", () => {
    const sim = createSimulator(timerLevel({ delay: 2, repeat: true }), makeRng(1));
    const ups: number[] = [];
    for (let t = 1; t <= 9; t++) if (text(stepAt(sim, t)).includes("time's up!")) ups.push(t);
    expect(ups).toEqual([3, 5, 7, 9]);
  });

  it("Cooldown rests after each firing before the Delay counts again", () => {
    const sim = createSimulator(timerLevel({ delay: 2, cooldown: 3, repeat: true }), makeRng(1));
    const ups: number[] = [];
    for (let t = 1; t <= 14; t++) if (text(stepAt(sim, t)).includes("time's up!")) ups.push(t);
    expect(ups).toEqual([3, 8, 13]); // first after Delay 2, then every Cooldown 3 + Delay 2
  });

  it("Cooldown does nothing without Repeat", () => {
    const sim = createSimulator(timerLevel({ delay: 2, cooldown: 3 }), makeRng(1));
    const ups: number[] = [];
    for (let t = 1; t <= 14; t++) if (text(stepAt(sim, t)).includes("time's up!")) ups.push(t);
    expect(ups).toEqual([3]);
  });

  it("an older Timer with only `turns` still uses it as its Delay", () => {
    const level = timerLevel({});
    const timer = level.objects.find((o) => o.id === "timer")!;
    timer.props = { turns: 2, startsEnabled: true };
    const sim = createSimulator(level, makeRng(1));
    expect(text(stepAt(sim, 1))).toContain("started (2 turns)");
  });

  it("a disable link cancels a running countdown, and activating again restarts it without duplicates", () => {
    const level = timerLevel({ delay: 3 }, true);
    level.links.push(link("plate", "timer", "disable"));
    // plate: activate then disable (in order) => cancelled
    level.links = level.links.filter((l) => !(l.from === "plate" && l.action === "activate"));
    const sim = createSimulator(level, makeRng(1));
    stepAt(sim, 1); // timer running
    expect(sim.stateOf("timer")?.pendingAt).toBe(4);
    sim.step({ turn: 2, player: { x: 5, z: 5 }, prev: { x: 5, z: 4 } });
    expect(sim.stateOf("timer")?.enabled).toBe(false);
    expect(sim.stateOf("timer")?.pendingAt).toBeUndefined();
    for (let t = 3; t <= 8; t++) expect(text(sim.step({ turn: t, player: { x: 5, z: 5 }, prev: { x: 5, z: 5 } }))).not.toContain("time's up!");

    const level2 = timerLevel({ delay: 3 }, true);
    const sim2 = createSimulator(level2, makeRng(1));
    stepAt(sim2, 1); // running, fires at 4
    sim2.step({ turn: 3, player: { x: 5, z: 5 }, prev: { x: 5, z: 4 } }); // plate restarts: fires at 6
    let ups = 0;
    for (let t = 4; t <= 9; t++) if (text(sim2.step({ turn: t, player: { x: 5, z: 5 }, prev: { x: 5, z: 5 } })).includes("time's up!")) ups++;
    expect(ups).toBe(1);
  });
});

describe("trap destroyer", () => {
  const boulderAt = (x: number, z: number) => (cx: number, cz: number) => (cx === x && cz === z ? "boulder" : undefined);
  const stepD = (sim: Simulator, turn: number, at: [number, number], d?: (x: number, z: number) => string | undefined) =>
    sim.step({ turn, player: { x: at[0], z: at[1] }, prev: { x: at[0] - 1, z: at[1] }, destroyerAt: d });
  const plateLevel = (type: "axeBlade" | "serratedDisc" | "spikes", props: Record<string, unknown> = {}) => {
    const level = levelWith([trap("plate", "pressurePlate", 2, 5), trap("b", type, 5, 5, props), trap("bc", "broadcast", 6, 5)], [link("plate", "b"), link("b", "bc")]);
    dig(level, [[1, 5], [2, 5], [3, 5]]);
    return level;
  };

  for (const type of ["axeBlade", "serratedDisc", "spikes"] as const) {
    it(`${type}: a destroyer in the target cell breaks it instead of swinging`, () => {
      const sim = createSimulator(plateLevel(type), () => 0.95);
      const evs = stepD(sim, 1, [2, 5], boulderAt(5, 5));
      const own = evs.filter((e) => e.sourceId === "b");
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ kind: "state", broken: { id: "b" } });
      expect(own[0].text).toContain("boulder");
      expect(evs.some((e) => e.kind === "damage" || e.kind === "broadcast")).toBe(false);
      expect(sim.stateOf("b")).toMatchObject({ broken: true, enabled: false, spent: true, activations: 0 });
    });
  }

  it("stays broken: later activations, enable links and patched flags do nothing", () => {
    const sim = createSimulator(plateLevel("axeBlade", { rearm: "reset", rearmTurns: 1 }), () => 0.95);
    stepD(sim, 1, [2, 5], boulderAt(5, 5));
    sim.patchState("b", { spent: false, enabled: true });
    expect(sim.stateOf("b")?.broken).toBe(true);
    // leave and re-enter the plate, well past any rearm
    stepD(sim, 20, [1, 5]);
    expect(stepD(sim, 30, [2, 5]).filter((e) => e.sourceId === "b")).toEqual([]);
  });

  it("an enable link can't revive a broken blade", () => {
    const level = levelWith([trap("plate", "pressurePlate", 2, 5), trap("b", "axeBlade", 5, 5)], [link("plate", "b", "enable")]);
    dig(level, [[1, 5], [2, 5]]);
    const sim = createSimulator(level, () => 0.95);
    sim.patchState("b", { broken: true });
    expect(stepD(sim, 1, [2, 5]).filter((e) => e.sourceId === "b")).toEqual([]);
    expect(sim.stateOf("b")?.broken).toBe(true);
  });

  it("no destroyer: the blade swings and stays unbroken; furniture elsewhere is ignored", () => {
    const sim = createSimulator(plateLevel("axeBlade"), () => 0.95);
    const evs = stepD(sim, 1, [2, 5], boulderAt(4, 5));
    expect(evs.some((e) => e.kind === "damage" || (e.kind === "effect" && e.sourceId === "b"))).toBe(true);
    expect(sim.stateOf("b")?.broken).toBe(false);
  });

  it("is checked at activation: a destroyer moved away before it fires doesn't break the blade", () => {
    const sim = createSimulator(plateLevel("axeBlade"), () => 0.95);
    stepD(sim, 1, [1, 5], boulderAt(5, 5));
    const evs = stepD(sim, 2, [2, 5], boulderAt(5, 6));
    expect(sim.stateOf("b")?.broken).toBe(false);
    expect(evs.some((e) => e.sourceId === "b")).toBe(true);
  });

  it("a player standing in the cell takes no damage when the blade breaks", () => {
    const level = levelWith([trap("b", "axeBlade", 5, 5)], []);
    const sim = createSimulator(level, () => 0.95);
    const evs = sim.step({ turn: 1, player: { x: 5, z: 5 }, prev: { x: 4, z: 5 }, destroyerAt: boulderAt(5, 5) });
    expect(evs.some((e) => e.kind === "damage")).toBe(false);
    expect(sim.stateOf("b")?.broken).toBe(true);
  });

  it("patchState: broken is a boolean, blade traps only", () => {
    const sim = createSimulator(levelWith([trap("b", "axeBlade", 5, 5), trap("d", "darts", 7, 5)], []), () => 0.95);
    expect(sim.patchState("b", { broken: true })).toMatchObject({ broken: true });
    expect(() => sim.patchState("b", { broken: "x" as unknown as boolean })).toThrow();
    expect(() => sim.patchState("d", { broken: true })).toThrow(/blade/);
    const evs = sim.step({ turn: 1, player: { x: 5, z: 5 }, prev: { x: 4, z: 5 } });
    expect(evs).toEqual([]);
  });
});

describe("signs", () => {
  const sign = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject => ({
    id, kind: "decoration", x, z, props: { type: "sign", notes: "Beware!", ...props },
  });
  const mk = (objs: PlacedObject[], links: Link[] = []) => createSimulator(levelWith(objs, links), makeRng(1));
  const signs = (evs: SimEvent[]) => evs.filter((e) => e.kind === "broadcast" && e.channel === "sign");
  const at = (x: number, z: number): CellRef => ({ x, z });
  const turn = (sim: Simulator, t: number, player: CellRef, prev: CellRef, interact?: CellRef) => sim.step({ turn: t, player, prev, ...(interact ? { interact } : {}) });

  it("interact mode reads the faced sign once per interact, and not without interact", () => {
    const sim = mk([sign("s", 5, 5)]);
    expect(signs(turn(sim, 1, at(4, 5), at(4, 5)))).toEqual([]);
    const evs = signs(turn(sim, 2, at(4, 5), at(4, 5), at(5, 5)));
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ sourceId: "s", channel: "sign", message: "Beware!", text: 'Sign reads: "Beware!"' });
    expect(signs(turn(sim, 3, at(4, 5), at(4, 5), at(6, 5)))).toEqual([]);
    expect(sim.signState("s")).toEqual({ reads: 1 });
    expect(sim.signState("nope")).toBeUndefined();
  });

  it("uses the sign's name in the log line, and a non-blocking sign is read from underfoot", () => {
    const sim = mk([sign("s", 5, 5, { name: "Plinth", blocksMove: false })]);
    expect(turn(sim, 1, at(5, 5), at(5, 5), at(6, 5)).map((e) => e.text)).toEqual(['Plinth reads: "Beware!"']);
  });

  it("adjacent mode reads when newly adjacent; sliding along does not, leaving and re-entering does", () => {
    const sim = mk([sign("s", 5, 5, { readOn: "adjacent" })]);
    expect(signs(turn(sim, 1, at(3, 5), at(2, 5)))).toEqual([]);
    expect(signs(turn(sim, 2, at(4, 5), at(3, 5)))).toHaveLength(1);
    expect(signs(turn(sim, 3, at(4, 5), at(4, 5)))).toEqual([]); // staying
    expect(signs(turn(sim, 4, at(5, 4), at(4, 5)))).toEqual([]); // sliding to a neighbouring cell... (4,5)->(5,4) is not 4-adjacent move, but both adjacent
    expect(signs(turn(sim, 5, at(3, 5), at(5, 4)))).toEqual([]);
    expect(signs(turn(sim, 6, at(4, 5), at(3, 5)))).toHaveLength(1);
    expect(signs(turn(sim, 7, at(4, 5), at(4, 5), at(5, 5)))).toEqual([]); // interact does nothing in adjacent mode
    expect(sim.signState("s")!.reads).toBe(2);
  });

  it("both: either rule fires, but only once per step", () => {
    const sim = mk([sign("s", 5, 5, { readOn: "both" })]);
    expect(signs(turn(sim, 1, at(4, 5), at(3, 5)))).toHaveLength(1);
    expect(signs(turn(sim, 2, at(4, 5), at(4, 5), at(5, 5)))).toHaveLength(1);
    expect(signs(turn(sim, 3, at(4, 4), at(3, 4), at(5, 4)))).toEqual([]); // not adjacent to (5,5) diagonally, not faced
    expect(signs(turn(sim, 4, at(4, 5), at(3, 5), at(5, 5)))).toHaveLength(1); // both at once: one read
    expect(sim.signState("s")!.reads).toBe(3);
  });

  it("repeat and maxReads limit the reads; defaults are interact, repeating and unlimited", () => {
    const read = (sim: Simulator, n: number) => Array.from({ length: n }, (_, i) => signs(turn(sim, i + 1, at(4, 5), at(4, 5), at(5, 5))).length);
    expect(read(mk([sign("s", 5, 5, { repeat: false })]), 3)).toEqual([1, 0, 0]);
    expect(read(mk([sign("s", 5, 5, { maxReads: 2 })]), 4)).toEqual([1, 1, 0, 0]);
    expect(read(mk([sign("s", 5, 5)]), 4)).toEqual([1, 1, 1, 1]);
    const bare: PlacedObject = { id: "s", kind: "decoration", x: 5, z: 5, props: { type: "sign", notes: "hi" } };
    expect(read(mk([bare]), 2)).toEqual([1, 1]);
  });

  it("fires links to traps on read and stops when maxReads is hit", () => {
    const sim = mk([sign("s", 5, 5, { maxReads: 2 }), trap("lv", "lever", 9, 9)], [link("s", "lv")]);
    // Each read flips the lever (on, then off); only the flip to on counts.
    const flips = Array.from({ length: 4 }, (_, i) => turn(sim, i + 1, at(4, 5), at(4, 5), at(5, 5)).filter((e) => e.sourceId === "lv" && e.kind === "trigger").map((e) => e.event));
    expect(flips).toEqual([["on"], ["off"], [], []]);
    expect(sim.stateOf("lv")!.activations).toBe(1);
  });

  it("ignores a link from a non-sign decoration", () => {
    const table: PlacedObject = { id: "t", kind: "decoration", x: 5, z: 5, props: { type: "table", notes: "x" } };
    const sim = mk([table, trap("lv", "lever", 9, 9)], [link("t", "lv")]);
    expect(turn(sim, 1, at(4, 5), at(4, 5), at(5, 5))).toEqual([]);
    expect(sim.stateOf("lv")!.activations).toBe(0);
  });

  it("fires Receivers listening on channel sign (and their links), but not other channels", () => {
    const sim = mk(
      [sign("s", 5, 5), trap("rx", "receiver", 8, 8, { channel: "sign" }), trap("other", "receiver", 8, 9, { channel: "bell" }), trap("lv", "lever", 9, 9)],
      [link("rx", "lv")],
    );
    turn(sim, 1, at(4, 5), at(4, 5), at(5, 5));
    expect(sim.stateOf("rx")!.activations).toBe(1);
    expect(sim.stateOf("lv")!.activations).toBe(1);
    expect(sim.stateOf("other")!.activations).toBe(0);
  });

  it("a Broadcast/Receiver loop started by a sign read is cut off by the chain depth limit", () => {
    const sim = mk(
      [sign("s", 5, 5), trap("rx", "receiver", 8, 8, { channel: "sign" }), trap("bc", "broadcast", 8, 9, { channel: "sign" })],
      [link("rx", "bc")],
    );
    const evs = turn(sim, 1, at(4, 5), at(4, 5), at(5, 5));
    expect(evs.some((e) => /chain too deep/.test(e.text))).toBe(true);
  });

  it("a blank Note sends no broadcast and fires no Receiver, but still counts and fires links", () => {
    const sim = mk([sign("s", 5, 5, { notes: "  " }), trap("rx", "receiver", 8, 8, { channel: "sign" }), trap("lv", "lever", 9, 9)], [link("s", "lv")]);
    const evs = turn(sim, 1, at(4, 5), at(4, 5), at(5, 5));
    expect(evs.filter((e) => e.kind === "broadcast")).toEqual([]);
    expect(evs.some((e) => e.text === "Sign: (blank)")).toBe(true);
    expect(sim.stateOf("lv")!.activations).toBe(1);
    expect(sim.stateOf("rx")!.activations).toBe(0);
    expect(sim.signState("s")!.reads).toBe(1);
  });

  it("furniture that isn't a sign never emits, whatever its Note", () => {
    const table: PlacedObject = { id: "t", kind: "decoration", x: 5, z: 5, props: { type: "table", notes: "Remember to fix", readOn: "both" } };
    const sim = mk([table]);
    expect(turn(sim, 1, at(4, 5), at(3, 5), at(5, 5))).toEqual([]);
    expect(sim.signState("t")).toBeUndefined();
  });
});

describe("quest token setter", () => {
  const tokenEvents = (evs: SimEvent[]) => evs.filter((e) => e.kind === "token");
  const sim1 = (objs: PlacedObject[], links: Link[] = []) => createSimulator(levelWith(objs, links), makeRng(1));

  it("a linked plate emits one token event with key, op, value and sourceId", () => {
    const sim = sim1([trap("plate", "pressurePlate", 5, 5), trap("q", "questToken", 1, 1, { key: " red_key ", value: "true" })], [link("plate", "q")]);
    const evs = tokenEvents(walk(sim, [[5, 4], [5, 5]]).flat());
    expect(evs).toHaveLength(1);
    expect(evs[0].sourceId).toBe("q");
    expect(evs[0].token).toEqual({ key: "red_key", op: "set", value: true });
    expect(evs[0].text).toBe("Quest token setter: red_key = true");
    // Unlinked-by-step does not apply to a linked target.
    expect(walk(sim, [[1, 0], [1, 1]], 10).flat().filter((e) => e.kind === "token")).toEqual([]);
  });

  it("emits each op with its text", () => {
    const run = (props: Record<string, unknown>) => tokenEvents(sim1([trap("q", "questToken", 1, 1, props)]).fire("q", 1))[0];
    expect(run({ op: "set", key: "stage", value: "2" })).toMatchObject({ token: { key: "stage", op: "set", value: 2 }, text: "Quest token setter: stage = 2" });
    expect(run({ op: "clear", key: "red_key" })).toMatchObject({ token: { op: "clear" }, text: "Quest token setter: clears red_key" });
    expect(run({ op: "increment", key: "gems", value: "3" })).toMatchObject({ token: { op: "increment", value: 3 }, text: "Quest token setter: gems + 3" });
    expect(run({ op: "increment", key: "gems", value: "lots" })).toMatchObject({ text: "Quest token setter: gems + 1" });
    expect(run({ op: "decrement", key: "gems", value: "1" })).toMatchObject({ token: { op: "decrement" }, text: "Quest token setter: gems − 1" });
  });

  it("an unlinked setter fires when the player steps on it, again on re-entry with always", () => {
    const sim = sim1([trap("q", "questToken", 5, 5, { key: "gems", op: "increment" })]);
    expect(tokenEvents(walk(sim, [[5, 4], [5, 5]]).flat())).toHaveLength(1);
    expect(tokenEvents(walk(sim, [[5, 4], [5, 5]], 10).flat())).toHaveLength(1);
  });

  it("once fires once; a disabled setter doesn't fire; enable links turn it on", () => {
    const once = sim1([trap("q", "questToken", 5, 5, { rearm: "once" })]);
    expect(tokenEvents(walk(once, [[5, 4], [5, 5]]).flat())).toHaveLength(1);
    expect(tokenEvents(walk(once, [[5, 4], [5, 5]], 10).flat())).toHaveLength(0);

    const off = sim1([trap("q", "questToken", 5, 5, { startsEnabled: false }), trap("lv", "lever", 9, 9)]);
    expect(tokenEvents(walk(off, [[5, 4], [5, 5]]).flat())).toHaveLength(0);
    expect(tokenEvents(off.fire("q", 20))).toHaveLength(0);

    // Linked setters are fired by their link, so the enable/disable links are checked with fire().
    const linked = sim1([trap("q", "questToken", 5, 5, { startsEnabled: false }), trap("lv", "lever", 9, 9)], [link("lv", "q", "enable")]);
    linked.fire("lv", 1);
    expect(tokenEvents(linked.fire("q", 2))).toHaveLength(1);
    const dis = sim1([trap("q", "questToken", 5, 5), trap("lv", "lever", 9, 9)], [link("lv", "q", "disable")]);
    dis.fire("lv", 1);
    expect(tokenEvents(dis.fire("q", 2))).toHaveLength(0);
  });

  it("a blank key emits an effect and no token event", () => {
    const evs = sim1([trap("q", "questToken", 1, 1, { key: "  " })]).fire("q", 1);
    expect(tokenEvents(evs)).toEqual([]);
    expect(evs.some((e) => e.kind === "effect" && e.text === "Quest token setter: no token key set")).toBe(true);
  });

  it("chains: plate -> setter -> broadcast still fires the broadcast", () => {
    const sim = sim1([trap("plate", "pressurePlate", 5, 5), trap("q", "questToken", 1, 1), trap("bc", "broadcast", 2, 2, { channel: "go" })], [link("plate", "q"), link("q", "bc")]);
    const evs = walk(sim, [[5, 4], [5, 5]]).flat();
    expect(tokenEvents(evs)).toHaveLength(1);
    expect(evs.find((e) => e.kind === "broadcast")?.channel).toBe("go");
  });
});

describe("party attack (TurnInput.attack: bump, click, interact)", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "50", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "guard", ...props } });
  /** Corridor z = 5, x = 1..12, plus the cells beside the party's (2, 5). */
  const corridor = (objects: PlacedObject[]) => {
    const level = levelWith(objects, []);
    dig(level, [...Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]), [2, 4], [2, 6]]);
    return level;
  };
  const hero = (over: Partial<Combatant> = {}): Combatant => ({ ac: 9, attackBonus: 0, damage: "1d6", down: false, ...over });
  /** Every die rolls its maximum (a d20 is 20). */
  const max = () => 0.99;
  /** Every die rolls 1 (a d20 is a natural 1). */
  const min = () => 0;
  /** Cycles through fixed rolls. */
  const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]!; };
  /** The rng value that rolls `n` on a d20. */
  const d20 = (n: number) => (n - 0.5) / 20;
  const at = { x: 2, z: 5 };
  const g = { x: 3, z: 5 };
  const play = (objs: PlacedObject[], rng: () => number = max, over: Partial<Combatant> = {}, attack: CellRef = g) => {
    const sim = createSimulator(corridor(objs), rng);
    const evs = sim.step({ turn: 1, player: at, prev: at, attack, party: hero(over) });
    return { sim, evs };
  };
  const swings = (evs: SimEvent[]) => evs.filter((e) => e.combat?.by === "party");
  const blows = (evs: SimEvent[]) => evs.filter((e) => e.combat?.by === "monster");

  it("d20 + attackBonus against 19 − AC; a natural 20 always hits and a natural 1 always misses", () => {
    // AC 7: 12 needed. A 10 + 2 hits; an 11 + 0 misses.
    expect(swings(play([monster("g", 3, 5, { behaviour: "static" })], seq(d20(10), 0), { attackBonus: 2 }).evs)[0]!.combat).toMatchObject({ roll: 10, bonus: 2, needed: 12, hit: true });
    expect(swings(play([monster("g", 3, 5, { behaviour: "static" })], seq(d20(11), 0)).evs)[0]!.combat).toMatchObject({ roll: 11, needed: 12, hit: false, amount: 0 });
    expect(swings(play([monster("g", 3, 5, { behaviour: "static" })], max, { attackBonus: -50 }).evs)[0]!.combat).toMatchObject({ roll: 20, hit: true });
    expect(swings(play([monster("g", 3, 5, { behaviour: "static" })], min, { attackBonus: 50 }).evs)[0]!.combat).toMatchObject({ roll: 1, hit: false });
    // The monster's own AC (default 7) sets the target number.
    expect(swings(play([monster("g", 3, 5, { behaviour: "static", armourClass: 2 })], max).evs)[0]!.combat!.needed).toBe(17);
  });

  it("a hit deals the damage dice, at least 1, and names the attack 'You'", () => {
    const { evs, sim } = play([monster("g", 3, 5, { behaviour: "static" })], max, { damage: "2d4+1" });
    expect(swings(evs)).toMatchObject([{ kind: "monster", monster: { id: "g", amount: 9, lost: 9, hp: 41, dead: false }, combat: { hit: true, amount: 9 }, fx: { preset: "hit", cells: [g] } }]);
    expect(swings(evs)[0]!.text).toBe("You hit the goblin for 9 (20 vs 12) (41/50 HP)");
    expect(sim.monsterState("g")!.hp).toBe(41);
    // A dice roll below 1 still deals 1.
    expect(swings(play([monster("g", 3, 5, { behaviour: "static" })], max, { damage: "1d4-10" }).evs)[0]!.monster!.amount).toBe(1);
  });

  it("a miss is a combat event with hit false and its own line", () => {
    const { evs } = play([monster("g", 3, 5, { behaviour: "static" })], seq(d20(5)));
    expect(swings(evs)).toMatchObject([{ kind: "combat", combat: { by: "party", attacker: "party", target: "g", roll: 5, bonus: 0, needed: 12, hit: false, amount: 0 } }]);
    expect(swings(evs)[0]!.text).toBe("You miss the goblin (5 vs 12)");
  });

  it("rolls the d20, then the damage on a hit only", () => {
    let calls = 0;
    const counting = (v: number) => () => { calls++; return v; };
    play([monster("g", 3, 5, { behaviour: "static" })], counting(0.99), { damage: "2d6" });
    expect(calls).toBe(3);
    calls = 0;
    play([monster("g", 3, 5, { behaviour: "static" })], counting(0), { damage: "2d6" });
    expect(calls).toBe(1);
  });

  it("a kill lands before the monsters act: no blow back", () => {
    const { evs, sim } = play([monster("g", 3, 5, { hitDice: "4" })], max, { damage: "6" });
    expect(sim.monsterState("g")).toMatchObject({ dead: true, hp: 0 });
    expect(blows(evs)).toEqual([]);
    expect(swings(evs)[0]!.text).toMatch(/it dies!$/);
  });

  it("a surviving monster strikes back the same turn, rolling against the party's AC", () => {
    const { evs } = play([monster("g", 3, 5)], max, { ac: 4 });
    expect(blows(evs)).toMatchObject([{ kind: "damage", amount: 3, combat: { by: "monster", attacker: "g", target: "party", needed: 15 } }]);
  });

  it("an attack on a peaceful monster makes it hostile and engaged", () => {
    const { sim, evs } = play([monster("g", 3, 5, { hostile: false })], min);
    expect(sim.monsterState("g")).toMatchObject({ hostile: true, engaged: true, alerted: true });
    expect(evs.some((e) => e.kind === "engage")).toBe(true);
  });

  it("breaks a charm", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5)]), max);
    sim.throwAt("g", "charm", 1, at);
    expect(sim.monsterState("g")!.charmed).toBe(true);
    sim.step({ turn: 2, player: at, prev: at, attack: g, party: hero() });
    expect(sim.monsterState("g")).toMatchObject({ charmed: false, hostile: true, engaged: true });
  });

  it("does nothing at an empty cell, a dormant monster or a dead one", () => {
    expect(play([monster("g", 3, 5)], max, {}, { x: 2, z: 4 }).evs.filter((e) => e.combat?.by === "party")).toEqual([]);
    const dormant = play([monster("g", 3, 5, { dormant: "inert" })]);
    expect(dormant.evs).toEqual([]);
    expect(dormant.sim.monsterState("g")!.hp).toBe(50);
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "static" })]), max);
    sim.patchMonster("g", { dead: true });
    expect(sim.step({ turn: 1, player: at, prev: at, attack: g, party: hero() })).toEqual([]);
  });

  it("there is no action event and no menu fields on the rolls", () => {
    const { evs } = play([monster("g", 3, 5)], max);
    expect(evs.some((e) => (e.kind as string) === "action")).toBe(false);
    for (const e of evs) {
      expect(e).not.toHaveProperty("action");
      if (e.combat) for (const k of ["side", "blocked"]) expect(e.combat).not.toHaveProperty(k);
    }
  });

  it("a seeded replay gives the same rolls", () => {
    const run = () => {
      const sim = createSimulator(corridor([monster("g", 3, 5)]), makeRng(21));
      return Array.from({ length: 12 }, (_, i) => sim.step({ turn: i + 1, player: at, prev: at, attack: g, party: hero() }));
    };
    expect(run()).toEqual(run());
  });

  it("an old snapshot with bleeding, staggered and aggro fields still restores (they are dropped)", () => {
    const level = () => corridor([monster("g", 3, 5)]);
    const sim = createSimulator(level(), max);
    sim.step({ turn: 1, player: at, prev: at, attack: g, party: hero() });
    const raw = decode(sim.snapshot()) as { monsters: Map<string, Record<string, unknown>> };
    Object.assign(raw.monsters.get("g")!, { bleeding: 2, staggered: 1, aggro: "warrior", aggroRound: 1, aggroDmg: 6, rivalDmg: 2 });
    const old = createSimulator(level(), max, [], { from: JSON.parse(JSON.stringify(encode(raw))) });
    expect(old.monsterState("g")!.hp).toBe(sim.monsterState("g")!.hp);
    expect(old.monsterState("g")).not.toHaveProperty("bleeding");
    expect(old.monsterState("g")).not.toHaveProperty("staggered");
    for (const k of ["aggro", "aggroRound", "aggroDmg", "rivalDmg"]) expect(old.monsterState("g")).not.toHaveProperty(k);
    // It plays on like the original.
    const next = { turn: 2, player: at, prev: at, attack: g, party: hero() };
    expect(old.step(next)).toEqual(sim.step(next));
  });

  it("an unarmed monster's damage defaults to 1d4", () => {
    const sim = createSimulator(corridor([{ id: "g", kind: "monster", x: 3, z: 5, props: { behaviour: "guard", hitDice: "5" } }]), max);
    expect(blows(sim.step({ turn: 1, player: at, prev: at, party: hero() }))).toMatchObject([{ kind: "damage", amount: 4 }]);
  });
});

describe("placed Items with no sprite", () => {
  it("a null sprite sets noSprite, keeps a usable sprite, and the item can still be picked up", () => {
    const o = (id: string, props: Record<string, unknown>): PlacedObject => ({ id, kind: "item", x: 2, z: 2, props });
    const level = createLevel("T", 8, 8);
    level.cells.solid.fill(0);
    level.objects = [o("c", { itemId: "", gold: 50, sprite: null }), o("d", { itemId: "", gold: 50, sprite: "" })];
    const sim = createSimulator(level, makeRng(1), []);
    const [none, blank] = sim.floorItems();
    expect(none.item.noSprite).toBe(true);
    expect(none.item.sprite).toBe(coinSprite(50));
    expect(blank.item.noSprite).toBeUndefined();
    expect(sim.pickUp(["placed_c"]).map((i) => i.uid)).toEqual(["placed_c"]);
  });
});

describe("trap detection (Simulator.look)", () => {
  /** An rng that returns the given d6 results in turn (a roll of n is (n - 1) / 6 + a hair). */
  const d6s = (...rolls: number[]) => {
    let i = 0;
    const rng = () => ((rolls[i++] ?? 1) - 1) / 6 + 0.01;
    return Object.assign(rng, { used: () => i });
  };
  const east = { turn: 1, player: { x: 4, z: 5 }, facing: 1 as const }; // faces (5, 5)
  const plate = (props: Record<string, unknown> = {}) => trap("p", "pressurePlate", 5, 5, { hidden: true, detectChance: 3, ...props });

  it("a roll at or under the chance spots the faced trap (passive); above it doesn't", () => {
    const sim = createSimulator(levelWith([plate()], []), d6s(3));
    const evs = sim.look(east);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ kind: "state", sourceId: "p", detected: { id: "p", trapType: "pressurePlate", x: 5, z: 5, how: "passive" } });
    expect(evs[0].text).toBe("You spot a pressure plate.");
    expect(sim.stateOf("p")?.revealed).toBe(true);
    const miss = createSimulator(levelWith([plate()], []), d6s(4));
    expect(miss.look(east)).toEqual([]);
    expect(miss.stateOf("p")?.revealed).toBe(false);
  });

  it("chance 0 never spots and uses no rng; chance 6 always does and uses no rng", () => {
    const rng = d6s(1, 1, 1);
    const never = createSimulator(levelWith([plate({ detectChance: 0 })], []), rng);
    for (let i = 0; i < 20; i++) expect(never.look(east)).toEqual([]);
    const always6 = createSimulator(levelWith([plate({ detectChance: 6 })], []), rng);
    expect(always6.look(east)).toHaveLength(1);
    expect(rng.used()).toBe(0);
  });

  it("every call is a fresh roll: a failed first roll can succeed on the second", () => {
    const rng = d6s(5, 2);
    const sim = createSimulator(levelWith([plate()], []), rng);
    expect(sim.look(east)).toEqual([]);
    expect(sim.look({ ...east, turn: 2 })).toHaveLength(1);
    expect(rng.used()).toBe(2);
  });

  it("only the faced footprint rolls: facing away or two cells off consumes no rng", () => {
    const rng = d6s(1);
    const sim = createSimulator(levelWith([plate()], []), rng);
    expect(sim.look({ turn: 1, player: { x: 4, z: 5 }, facing: 3 })).toEqual([]);
    expect(sim.look({ turn: 1, player: { x: 3, z: 5 }, facing: 1 })).toEqual([]);
    expect(rng.used()).toBe(0);
  });

  it("revealed, non-hidden, spent and broken traps consume no rng; a disabled hidden trap does roll", () => {
    const rng = d6s(1);
    const mk = (id: string, props: Record<string, unknown>) => trap(id, "pressurePlate", 5, 5, { hidden: true, detectChance: 3, ...props });
    const sim = createSimulator(levelWith([mk("shown", { hidden: false }), mk("spent", {}), mk("live", {})], []), rng);
    sim.patchState("spent", { spent: true });
    // Broken only applies to blades, so use one aimed at the faced cell.
    const blade = createSimulator(levelWith([trap("b", "axeBlade", 5, 5, { hidden: true, detectChance: 3 })], []), rng);
    blade.patchState("b", { broken: true });
    sim.look(east);
    blade.look(east);
    // Of the three plates only "live" rolls (the broken blade is skipped too).
    expect(rng.used()).toBe(1);
    const disabled = createSimulator(levelWith([plate({ startsEnabled: false })], []), d6s(1));
    expect(disabled.look(east)).toHaveLength(1);
    const again = createSimulator(levelWith([plate()], []), rng);
    again.look(east);
    const before = rng.used();
    again.look(east); // already revealed
    expect(rng.used()).toBe(before);
  });

  it("an area trigger (default chance 2) is spotted when its area covers the faced cell", () => {
    const area = { ...trap("a", "areaTrigger", 8, 8), area: [{ x: 5, z: 5 }, { x: 6, z: 5 }] };
    expect(area.props.detectChance).toBe(2);
    const sim = createSimulator(levelWith([area], []), d6s(2));
    expect(sim.look(east)).toHaveLength(1);
  });

  it("a wall trap is spotted from its own cell facing its wall only", () => {
    const darts = { ...trap("w", "darts", 5, 5, { hidden: true, detectChance: 6 }), facing: 2 as const };
    const sim = createSimulator(levelWith([darts], []), d6s());
    expect(sim.look({ turn: 1, player: { x: 5, z: 5 }, facing: 1 })).toEqual([]);
    expect(sim.look({ turn: 1, player: { x: 5, z: 5 }, facing: 0 })).toHaveLength(1);
  });

  it("a hidden blade rolls on entry too, and is revealed on its swing otherwise", () => {
    const sim = createSimulator(levelWith([trap("b", "axeBlade", 5, 5, { hidden: true, detectChance: 3 })], []), d6s(1));
    expect(sim.look(east)[0].detected?.how).toBe("passive");
  });

  it("setting off a hidden pressure plate reveals it with how trigger, on its first event", () => {
    const sim = createSimulator(levelWith([trap("p", "pressurePlate", 5, 5, { hidden: true, detectChance: 0 })], []), () => 0.5);
    const [, evs] = walk(sim, [[4, 5], [5, 5]]);
    const marked = evs.filter((e) => e.detected);
    expect(marked).toHaveLength(1);
    expect(marked[0].detected).toMatchObject({ id: "p", how: "trigger" });
    expect(marked[0].kind).toBe("trigger");
    expect(sim.stateOf("p")?.revealed).toBe(true);
  });

  it("a hidden trap that sets off a linked hidden trap is reported too, not overwritten", () => {
    const a = trap("a", "darts", 2, 2, { hidden: true, detectChance: 0 });
    const b = trap("b", "darts", 8, 8, { hidden: true, detectChance: 0 });
    const sim = createSimulator(levelWith([a, b], [link("a", "b")]), () => 0.5);
    const ids = sim.fire("a", 1, { x: 5, z: 5 }).filter((e) => e.detected).map((e) => e.detected!.id);
    expect(ids).toEqual(["a", "b"]);
    expect(sim.stateOf("a")?.revealed).toBe(true);
    expect(sim.stateOf("b")?.revealed).toBe(true);
  });

  it("the same seed spots on the same entry; a fresh simulator starts unrevealed", () => {
    const run = () => {
      const sim = createSimulator(levelWith([plate()], []), makeRng(11));
      for (let i = 0; i < 30; i++) if (sim.look({ ...east, turn: i + 1 }).length) return i;
      return -1;
    };
    expect(run()).toBe(run());
    expect(run()).toBeGreaterThanOrEqual(0);
    expect(createSimulator(levelWith([plate()], []), makeRng(11)).stateOf("p")?.revealed).toBe(false);
  });
});

describe("snapshots (checkpoints)", () => {
  /** Every ObjState field. Adding one (e.g. disarm's `disarmed`) must be listed here; the round trip then covers it. */
  const OBJ_STATE_KEYS = {
    enabled: true, activations: true, spent: true, armedAt: true, on: true, open: true, position: true,
    burnStart: true, burnUntil: true, pendingAt: true, broken: true, revealed: true, disarmed: true, sealed: true, pieces: true,
    illusionRevealed: true, held: true, wet: true, poured: true, tokenSeen: true,
  } satisfies Record<keyof ObjState, true>;
  /** Fields a fresh state leaves out (set only while something is running, or only on some trap types). */
  const OPTIONAL_KEYS = ["pendingAt"];

  const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };
  const objs = (): PlacedObject[] => [
    trap("plate", "pressurePlate", 3, 5),
    trap("timer", "timer", 3, 9, { delay: 12, startsEnabled: false }),
    trap("alarm", "alarm", 3, 10),
    trap("fire", "flameWall", 10, 10, { duration: 0, saveVs: "none" }),
    trap("gas", "gas", 11, 10, { saveVs: "none" }),
    trap("cp", "checkpoint", 2, 5),
    { id: "chest", kind: "loot", x: 6, z: 4, props: { ...defaultProps(paramsFor("loot")), gold: "9", items: "Potion, Sword" } },
    { id: "sign", kind: "decoration", x: 8, z: 4, props: { type: "sign", notes: "Hi", readOn: "adjacent" } },
    { id: "vial", kind: "item", x: 1, z: 5, props: { ...defaultProps(paramsFor("item")), itemId: "item_potion" } },
    { id: "gob", kind: "monster", x: 12, z: 5, props: { type: "goblin", hitDice: "2d8", armourClass: 7, damage: "1", sightRange: 10, leash: 0, behaviour: "chase" } },
  ];
  const mkLevel = (extra: PlacedObject[] = [], drop: string[] = []) => {
    const level = levelWith([...objs().filter((o) => !drop.includes(o.id)), ...extra], [link("plate", "timer"), link("timer", "alarm"), link("cp", "alarm"), link("alarm", "cp")]);
    dig(level, [...Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]), [6, 4], [8, 4], [10, 10], [11, 10]]);
    return level;
  };
  const hero: Combatant = { ac: 30, attackBonus: 5, damage: "1d6", down: false };

  /** Play some turns: walk, open the chest, pick something up, start the timer, light the fire, gas, read the sign. */
  function played() {
    const rng = createStateRng(11);
    const sim = createSimulator(mkLevel(), rng.next, [potion]);
    const path: [number, number][] = [[1, 5], [2, 5], [3, 5], [4, 5], [5, 5], [6, 5]];
    path.forEach(([x, z], i) => {
      const prev = path[Math.max(0, i - 1)]!;
      sim.step({ turn: i + 1, player: { x, z }, prev: { x: prev[0], z: prev[1] }, party: hero });
    });
    sim.pickUp(["placed_vial"]);
    sim.step({ turn: 7, player: { x: 6, z: 5 }, prev: { x: 6, z: 5 }, interact: { x: 6, z: 4 }, party: hero });
    const spilled = sim.floorItems();
    sim.pickUp([spilled[0]!.item.uid]);
    sim.fire("fire", 8, { x: 6, z: 5 });
    sim.fire("gas", 8, { x: 6, z: 5 });
    sim.step({ turn: 9, player: { x: 7, z: 5 }, prev: { x: 6, z: 5 }, party: hero });
    sim.step({ turn: 10, player: { x: 8, z: 5 }, prev: { x: 7, z: 5 }, party: hero });
    sim.disarm("plate", 11, { x: 3, z: 5 }, { result: true });
    return { sim, rng };
  }

  it("lists every ObjState key (update OBJ_STATE_KEYS when adding one)", () => {
    const sim = createSimulator(mkLevel(), makeRng(1));
    expect(Object.keys(sim.stateOf("plate")!).sort()).toEqual(Object.keys(OBJ_STATE_KEYS).filter((k) => !OPTIONAL_KEYS.includes(k)).sort());
  });

  it("round-trips through JSON: snapshot → from → snapshot is the same", () => {
    const { sim } = played();
    // the play really changed things
    expect(sim.lootState("chest")!.opened).toBe(true);
    expect(sim.stateOf("timer")!.pendingAt).toBeGreaterThan(0);
    expect(sim.stateOf("fire")!.burnUntil).toBe(Infinity);
    expect(sim.signState("sign")!.reads).toBe(1);
    expect(sim.stateOf("plate")).toMatchObject({ disarmed: true, enabled: false, spent: true });
    expect(sim.monsterState("gob")!.x).not.toBe(12);
    const snap = sim.snapshot();
    const json = JSON.parse(JSON.stringify(snap));
    const back = createSimulator(mkLevel(), makeRng(99), [potion], { from: json });
    expect(back.snapshot()).toEqual(snap);
    expect(back.stateOf("fire")!.burnUntil).toBe(Infinity);
    expect(back.stateOf("plate")!.disarmed).toBe(true);
    expect(back.floorItems()).toEqual(sim.floorItems());
  });

  it("two simulators from one snapshot, with rngs at the same state, give identical events", () => {
    const { sim, rng } = played();
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    const state = rng.getState();
    const run = () => {
      const r = createStateRng(0);
      r.setState(state);
      const s = createSimulator(mkLevel(), r.next, [potion], { from: json });
      const out: SimEvent[][] = [];
      for (let t = 11; t < 20; t++) out.push(s.step({ turn: t, player: { x: 8, z: 5 }, prev: { x: 8, z: 5 }, party: hero }));
      out.push(s.step({ turn: 20, player: { x: 7, z: 5 }, prev: { x: 7, z: 5 }, interact: { x: 6, z: 4 }, party: hero }));
      return out;
    };
    const a = run();
    expect(a.flat().length).toBeGreaterThan(0); // the timer fires, the goblin fights
    expect(run()).toEqual(a);
  });

  it("building from a snapshot uses no rng", () => {
    const { sim } = played();
    let calls = 0;
    const counting = () => { calls++; return 0.5; };
    createSimulator(mkLevel(), counting, [potion], { from: JSON.parse(JSON.stringify(sim.snapshot())) });
    expect(calls).toBe(0);
  });

  it("an object the level no longer has is forgotten; one new on the level gets fresh state", () => {
    const { sim } = played();
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    const gone = createSimulator(mkLevel([], ["gob"]), makeRng(1), [potion], { from: json });
    expect(gone.monsterState("gob")).toBeUndefined();
    expect(gone.lootState("chest")!.opened).toBe(true);
    const added = createSimulator(mkLevel([trap("new", "alarm", 13, 13)]), makeRng(1), [potion], { from: json });
    expect(added.stateOf("new")).toMatchObject({ enabled: true, activations: 0, spent: false });
    expect(added.lootState("chest")!.opened).toBe(true);
  });

  it("a value of the wrong type throws, and junk isn't a snapshot", () => {
    const { sim } = played();
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    json.turn = "ten";
    expect(() => createSimulator(mkLevel(), makeRng(1), [potion], { from: json })).toThrow(/wrong type/);
    const json2 = JSON.parse(JSON.stringify(sim.snapshot()));
    json2.state.$map[0][1].enabled = 3;
    expect(() => createSimulator(mkLevel(), makeRng(1), [potion], { from: json2 })).toThrow(/wrong type.*enabled/);
    expect(() => createSimulator(mkLevel(), makeRng(1), [potion], { from: 5 })).toThrow(/isn't a simulator snapshot/);
  });

  it("a snapshot without a newer ObjState field keeps that field's fresh value", () => {
    const { sim } = played();
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    for (const [, st] of json.state.$map) delete st.revealed;
    const back = createSimulator(mkLevel(), makeRng(1), [potion], { from: json });
    expect(back.stateOf("plate")!.revealed).toBe(false);
  });

  it("checkpoint objects get no state and their links are dropped", () => {
    const sim = createSimulator(mkLevel(), makeRng(1));
    expect(sim.stateOf("cp")).toBeUndefined();
    expect(sim.fire("cp", 1)).toEqual([]);
  });

  describe("objects deleted since the save", () => {
    type Raw = { pending: { at: unknown; kind: string; id: string }[]; state: Map<string, Record<string, unknown>> };
    const btnLevel = (withBtn: boolean, extra: PlacedObject[] = []) => levelWith(
      [...(withBtn ? [trap("b", "wallButton", 3, 3, { delay: 3 })] : []), trap("a", "alarm", 5, 5), ...extra],
      withBtn ? [link("b", "a")] : [],
    );
    const sign: PlacedObject = { id: "s", kind: "decoration", x: 8, z: 4, props: { type: "sign", notes: "Hi", readOn: "adjacent" } };
    const reEncode = (raw: Raw) => JSON.parse(JSON.stringify(encode(raw)));

    it("a deleted trap's and a deleted sign's pending entries are dropped", () => {
      const sim = createSimulator(btnLevel(true, [sign]), makeRng(1));
      sim.step({ turn: 1, player: { x: 1, z: 1 }, prev: { x: 1, z: 1 } });
      sim.fire("b", 1);
      const raw = decode(JSON.parse(JSON.stringify(sim.snapshot()))) as Raw;
      expect(raw.pending.some((p) => p.id === "b")).toBe(true);
      raw.pending.push({ at: 4, kind: "links", id: "s" }); // a sign's queued firing (hand-made)
      const back = createSimulator(btnLevel(false), makeRng(1), [], { from: reEncode(raw) });
      expect(back.stateOf("b")).toBeUndefined();
      expect((decode(back.snapshot()) as Raw).pending).toEqual([]);
      // With both still on the level, both entries stay.
      const kept = createSimulator(btnLevel(true, [sign]), makeRng(1), [], { from: reEncode(raw) });
      expect((decode(kept.snapshot()) as Raw).pending.map((p) => p.id).sort()).toEqual(["b", "s"]);
    });

    it("a malformed pending entry still throws", () => {
      const sim = createSimulator(btnLevel(true), makeRng(1));
      const raw = decode(JSON.parse(JSON.stringify(sim.snapshot()))) as Raw;
      raw.pending.push({ at: "soon", kind: "links", id: "gone" });
      expect(() => createSimulator(btnLevel(true), makeRng(1), [], { from: reEncode(raw) })).toThrow(/bad pending entry/);
    });

    it("a snapshot with ward / gas markers in a trap's state restores without them", () => {
      const sim = createSimulator(btnLevel(true), makeRng(1));
      const raw = decode(JSON.parse(JSON.stringify(sim.snapshot()))) as Raw;
      Object.assign(raw.state.get("a")!, { ward: true, gas: true });
      const back = createSimulator(btnLevel(true), makeRng(1), [], { from: reEncode(raw) });
      const st = back.stateOf("a")! as unknown as Record<string, unknown>;
      expect(st.enabled).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(st, "ward")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(st, "gas")).toBe(false);
    });
  });
});

describe("disarming (Simulator.disarm)", () => {
  /** An rng returning the given d6 results in turn (a roll of n is (n - 1) / 6 + a hair). */
  const d6s = (...rolls: number[]) => {
    let i = 0;
    const rng = () => ((rolls[i++] ?? 1) - 1) / 6 + 0.01;
    return Object.assign(rng, { used: () => i });
  };
  const at = { x: 4, z: 5 };
  const dart = (props: Record<string, unknown> = {}) => ({ ...trap("t", "darts", 5, 5, { hidden: false, damage: "1", count: "1", ...props }), facing: 0 as const });
  const plate = (props: Record<string, unknown> = {}) => trap("p", "pressurePlate", 5, 5, { hidden: false, ...props });
  const stepOn = (sim: Simulator, turn: number) => sim.step({ turn, player: { x: 5, z: 5 }, prev: { x: 4, z: 5 } });

  it("a roll at or under the chance succeeds: disarmed, disabled, spent, one event with the marker", () => {
    const sim = createSimulator(levelWith([plate({ disarmChance: 3 })], []), d6s(3));
    const r = sim.disarm("p", 1, at);
    expect(r).toMatchObject({ outcome: "success", chance: 3, rolled: 3 });
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ kind: "state", sourceId: "p", text: "You disarm the pressure plate.", disarmed: { id: "p" } });
    expect(sim.stateOf("p")).toMatchObject({ disarmed: true, enabled: false, spent: true });
  });

  it("a link can't re-enable a disarmed trap", () => {
    const sim = createSimulator(levelWith([plate({ disarmChance: 6 }), trap("lv", "lever", 1, 1)], [link("lv", "p", "toggle")]), d6s());
    sim.disarm("p", 1, at);
    sim.fire("lv", 2);
    expect(sim.stateOf("p")).toMatchObject({ disarmed: true, enabled: false });
  });

  it("a roll above the chance fails: the trap stays armed, and can be retried", () => {
    const sim = createSimulator(levelWith([plate({ disarmChance: 3 })], []), d6s(4, 3));
    const r = sim.disarm("p", 1, at);
    expect(r).toMatchObject({ outcome: "fail", rolled: 4 });
    expect(r.events.map((e) => e.text)).toEqual(["You fail to disarm it."]);
    expect(sim.stateOf("p")).toMatchObject({ disarmed: false, enabled: true, spent: false });
    expect(sim.disarm("p", 2, at).outcome).toBe("success");
  });

  it("chance 6 always succeeds and uses no rng; chance 0 is refused", () => {
    const rng = d6s(1);
    const sim = createSimulator(levelWith([plate({ disarmChance: 6 }), { ...plate({ disarmChance: 0 }), id: "z", x: 8 }], []), rng);
    expect(sim.disarm("p", 1, at).outcome).toBe("success");
    expect(rng.used()).toBe(0);
    expect(sim.disarm("z", 1, at)).toMatchObject({ outcome: "refused", block: "notDisarmable" });
    expect(sim.disarm("z", 1, at, { result: true }).outcome).toBe("refused");
  });

  it("a failed disarm does not set the trap off unless Sets off on failed disarm is on", () => {
    const quiet = createSimulator(levelWith([dart({ disarmChance: 1 })], []), d6s(6));
    expect(quiet.disarm("t", 1, { x: 5, z: 5 }).events.filter((e) => e.kind === "damage")).toEqual([]);
    expect(quiet.stateOf("t")!.activations).toBe(0);
    const level = levelWith([dart({ disarmChance: 1, disarmSetsOff: true })], []);
    dig(level, [[5, 5], [5, 6], [5, 7], [5, 8]]);
    const loud = createSimulator(level, d6s(6));
    const r = loud.disarm("t", 1, { x: 5, z: 5 });
    expect(r.outcome).toBe("setoff");
    expect(r.events[0]!.text).toBe("You fail to disarm it.");
    expect(r.events.some((e) => e.kind === "damage")).toBe(true);
    expect(loud.stateOf("t")!.activations).toBe(1);
  });

  it("a host result bypasses the roll and uses no rng", () => {
    const rng = d6s(6, 6);
    const sim = createSimulator(levelWith([plate({ disarmChance: 1 }), { ...plate({ disarmChance: 1 }), id: "q", x: 8 }], []), rng);
    expect(sim.disarm("p", 1, at, { result: true })).toMatchObject({ outcome: "success", chance: 1 });
    expect(sim.disarm("q", 1, at, { result: false }).outcome).toBe("fail");
    expect(rng.used()).toBe(0);
    expect("rolled" in sim.disarm("q", 2, at, { result: false })).toBe(false);
  });

  it("success fires no links, and later fire, step and enable/toggle links do nothing", () => {
    const level = levelWith([plate(), trap("alarm", "alarm", 9, 9), trap("src", "pressurePlate", 8, 8, { hidden: false }), trap("tog", "pressurePlate", 7, 7, { hidden: false })], [
      link("p", "alarm"), link("src", "p", "enable"), link("tog", "p", "toggle"),
    ]);
    const sim = createSimulator(level, d6s(1));
    const r = sim.disarm("p", 1, at, { result: true });
    expect(r.events.map((e) => e.kind)).toEqual(["state"]);
    expect(sim.fire("p", 2)).toEqual([]);
    expect(stepOn(sim, 3)).toEqual([]);
    sim.fire("src", 4);
    sim.fire("tog", 5);
    expect(sim.stateOf("p")).toMatchObject({ disarmed: true, enabled: false, activations: 0 });
    expect(sim.fire("p", 6)).toEqual([]);
  });

  it("a disarmed timer-style revive is refused too: activate on a disarmed trap with a Timer link", () => {
    const sim = createSimulator(levelWith([plate(), trap("tm", "timer", 9, 9, { delay: 1 })], [link("tm", "p")]), d6s(1));
    sim.disarm("p", 1, at, { result: true });
    sim.fire("tm", 2);
    sim.step({ turn: 4, player: { x: 1, z: 1 }, prev: { x: 1, z: 1 } });
    expect(sim.stateOf("p")!.activations).toBe(0);
  });

  it("a hidden unrevealed trap is refused notVisible with nothing changed and no rng; revealed succeeds", () => {
    const rng = d6s(1);
    const sim = createSimulator(levelWith([plate({ hidden: true, spent: true })], []), rng);
    expect(sim.disarm("p", 1, at, { result: true })).toMatchObject({ outcome: "refused", block: "notVisible", events: [] });
    expect(rng.used()).toBe(0);
    expect(sim.stateOf("p")).toMatchObject({ disarmed: false, enabled: true });
    const seen = createSimulator(levelWith([plate({ hidden: true })], []), d6s(1));
    seen.look({ turn: 1, player: at, facing: 1 });
    expect(seen.stateOf("p")!.revealed).toBe(true);
    expect(seen.disarm("p", 2, at).outcome).toBe("success");
  });

  it("refuses an already disarmed trap (a disabled one waiting for a link can be disarmed), and non-traps and unknown ids throw", () => {
    const sim = createSimulator(levelWith([plate(), { ...plate({ startsEnabled: false }), id: "off", x: 8 }, trap("door", "door", 9, 9)], []), d6s(1));
    sim.disarm("p", 1, at, { result: true });
    expect(sim.disarm("p", 2, at)).toMatchObject({ outcome: "refused", block: "alreadyDisarmed" });
    expect(sim.disarm("off", 2, at, { result: true })).toMatchObject({ outcome: "success" });
    expect(sim.disarm("door", 2, at)).toMatchObject({ block: "notDisarmable" });
    expect(() => sim.disarm("nope", 1, at)).toThrow(/No trap/);
  });

  for (const type of ["axeBlade", "serratedDisc", "spikes"] as const) {
    it(`${type}: disarmed while retracted it never swings; a swinging one is refused`, () => {
      const level = levelWith([trap("b", type, 5, 5, { hidden: false, attackBonus: 20, damage: "1" })], []);
      const sim = createSimulator(level, d6s(1));
      expect(sim.disarm("b", 1, at, { result: true, swinging: true })).toMatchObject({ outcome: "refused", block: "notDisarmable" });
      expect(sim.disarm("b", 1, at, { result: true }).outcome).toBe("success");
      const evs = [1, 2, 3].flatMap((t) => stepOn(sim, t + 1));
      expect(evs.some((e) => e.bladeSwing)).toBe(false);
    });
  }

  it("a broken blade is refused", () => {
    const sim = createSimulator(levelWith([trap("b", "axeBlade", 5, 5, { hidden: false })], []), d6s(1));
    sim.patchState("b", { broken: true });
    expect(sim.disarm("b", 1, at)).toMatchObject({ block: "alreadyDisarmed" });
  });

  it("patchState({ disarmed }) is validated as a boolean and undoes a disarm", () => {
    const sim = createSimulator(levelWith([plate()], []), d6s(1));
    sim.disarm("p", 1, at, { result: true });
    expect(() => sim.patchState("p", { disarmed: 1 as unknown as boolean })).toThrow(/true or false/);
    const st = sim.patchState("p", { disarmed: false, enabled: true, spent: false });
    expect((st as { disarmed: boolean }).disarmed).toBe(false);
    expect(stepOn(sim, 2).length).toBeGreaterThan(0);
  });
});

describe("falling block dropped furniture", () => {
  /** Dropped furniture props: the default Fallen block with `over`. */
  const F = (over: Record<string, unknown> = {}) => ({ ...structuredClone(DEFAULT_DROPPED_FURNITURE), ...over });
  /** Destructible dropped furniture with this HP. */
  const HP = (hp: number, over: Record<string, unknown> = {}) => F({ destructible: true, hp, ...over });
  /** A corridor along z = 5 from x = 2..8, block at (5,5). Party walks 4 -> 5 (prev = 4). New blocks drop the default Fallen block. */
  const corridor = (props: Record<string, unknown> = {}, extra: PlacedObject[] = [], links: Link[] = []) => {
    const level = levelWith([trap("blk", "fallingBlock", 5, 5, { saveVs: "none", damage: "1", hidden: false, ...props }), ...extra], links);
    dig(level, [2, 3, 4, 5, 6, 7, 8].map((x) => [x, 5] as [number, number]));
    return level;
  };
  const enter = (sim: Simulator, turn = 1, over: Partial<TurnInput> = {}) =>
    sim.step({ turn, player: { x: 5, z: 5 }, prev: { x: 4, z: 5 }, ...over });
  const sealOf = (evs: SimEvent[]) => evs.find((e) => e.seal)?.seal;
  const away = (sim: Simulator, turn: number) => sim.step({ turn, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 } });
  const monster = (id: string, x: number, z: number): PlacedObject => ({
    id, kind: "monster", x, z, props: { type: "goblin", hitDice: "1d8", armourClass: 7, damage: "1", sightRange: 10, leash: 0, behaviour: "static", hostile: false },
  });
  /** A simulator whose furniture stands where `at` says (pushed), else at its placed cell. */
  const withPositions = (level: Level, at: Map<string, CellRef>, items: ItemDef[] = []) =>
    createSimulator(level, makeRng(1), items, { furnitureAt: (id) => at.get(id) });

  it("monsters never push onto the party's push cell or the party's cell", () => {
    const sim = createSimulator(corridor({}, [monster("m", 5, 5)]), makeRng(1));
    const evs = enter(sim);
    expect(sealOf(evs)?.push).toEqual({ x: 4, z: 5 });
    expect(sim.monsterState("m")).toMatchObject({ x: 6, z: 5 }); // not (4,5): reserved for the party
  });

  it("a monster is not moved onto a standing blocking piece", () => {
    const sim = createSimulator(corridor({ rearm: "once" }, [{ ...monster("m", 6, 5), props: { ...monster("m", 6, 5).props, behaviour: "wander", leash: 5 } }]), makeRng(1));
    enter(sim);
    for (let t = 2; t < 30; t++) {
      sim.step({ turn: t, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 } });
      expect(sim.monsterState("m")).not.toMatchObject({ x: 5, z: 5 });
    }
  });

  it("a new Falling block defaults to rearm reset", () => {
    expect(defaultProps(getTrapType("fallingBlock")!.params).rearm).toBe("reset");
  });

  it("with furniture None only damage is dealt; the debugger can't put a piece in place", () => {
    for (const props of [{ furniture: null }, { furniture: undefined }]) {
      const sim = createSimulator(corridor(props), makeRng(1));
      const evs = enter(sim);
      expect(evs.some((e) => e.kind === "damage")).toBe(true);
      expect(sealOf(evs)).toBeUndefined();
      expect(evs.some((e) => e.kind === "move")).toBe(false);
      expect(sim.stateOf("blk")).toMatchObject({ sealed: false, pieces: 0 });
      expect(sim.furnitureState(PIECE)).toBeUndefined();
      expect(() => sim.patchState("blk", { sealed: true })).toThrow(/with dropped furniture/);
    }
  });

  it("damages first, then pushes the party back to where it came from and drops ~seal", () => {
    const sim = createSimulator(corridor(), makeRng(1));
    expect(sim.furnitureState(PIECE)).toBeUndefined(); // nothing before it falls
    const evs = enter(sim);
    const dmg = evs.findIndex((e) => e.kind === "damage");
    const sealAt = evs.findIndex((e) => e.seal);
    expect(dmg).toBeGreaterThanOrEqual(0);
    expect(sealAt).toBeGreaterThan(dmg);
    expect(sealOf(evs)).toEqual({ id: "blk", active: true, push: { x: 4, z: 5 }, piece: PIECE });
    expect(sim.stateOf("blk")).toMatchObject({ sealed: true, pieces: 1 });
    expect(sim.furnitureState(PIECE)).toEqual({ hp: 1, maxHp: 1, destroyed: false });
  });

  it("a pushable piece still shoves the party aside", () => {
    const sim = createSimulator(corridor({ furniture: F({ blocksMove: false }) }), makeRng(1));
    const evs = enter(sim);
    expect(sealOf(evs)?.push).toEqual({ x: 4, z: 5 });
    expect(evs.find((e) => e.seal)?.text).toMatch(/leaving the Fallen block/);
  });

  it("a failed save still happens before the push", () => {
    const sim = createSimulator(corridor({ saveVs: "petrify", saveTarget: 99, lethal: true }), makeRng(1));
    const evs = enter(sim);
    expect(evs[0]).toMatchObject({ kind: "damage", lethal: true });
    expect(sealOf(evs)?.push).toBeUndefined(); // dead party isn't pushed, the piece still drops
    expect(sim.stateOf("blk")?.sealed).toBe(true);
  });

  it("pushes to the first open neighbour when prev is not open", () => {
    const sim = createSimulator(corridor(), makeRng(1));
    const evs = enter(sim, 1, { walkable: (x) => x !== 4 });
    expect(sealOf(evs)?.push).toEqual({ x: 6, z: 5 });
  });

  it("no open cell: no piece, a message, damage still lands", () => {
    const sim = createSimulator(corridor(), makeRng(1));
    const evs = enter(sim, 1, { walkable: () => false });
    expect(evs.some((e) => e.kind === "damage")).toBe(true);
    expect(sealOf(evs)).toBeUndefined();
    expect(evs.some((e) => /nowhere to go/.test(e.text))).toBe(true);
    expect(sim.stateOf("blk")).toMatchObject({ sealed: false, pieces: 0 });
  });

  it("pushes a monster in the cell with a move event; floor items stay", () => {
    const vial: PlacedObject = { id: "vial", kind: "item", x: 5, z: 5, props: { ...defaultProps(paramsFor("item")), itemId: "x" } };
    const gob = { ...monster("gob", 5, 5), props: { ...monster("gob", 5, 5).props, hitDice: "10d10" } };
    const sim = createSimulator(corridor({}, [gob, vial]), makeRng(1));
    const before = sim.floorItems().map((f) => ({ x: f.x, z: f.z }));
    const evs = enter(sim);
    expect(evs.find((e) => e.kind === "move")?.move).toMatchObject({ id: "gob", from: { x: 5, z: 5 } });
    expect(sim.monsterState("gob")!.x === 5 && sim.monsterState("gob")!.z === 5).toBe(false);
    expect(sealOf(evs)?.active).toBe(true);
    expect(sim.floorItems().map((f) => ({ x: f.x, z: f.z }))).toEqual(before);
  });

  it("a monster with nowhere to go stops the piece dropping", () => {
    const gob = { ...monster("gob", 5, 5), props: { ...monster("gob", 5, 5).props, hitDice: "10d10" } };
    const sim = createSimulator(corridor({}, [gob]), makeRng(1));
    const evs = enter(sim, 1, { walkable: () => false });
    expect(sealOf(evs)).toBeUndefined();
    expect(sim.stateOf("blk")?.sealed).toBe(false);
  });

  const PIECE = "blk~seal";
  const PIECE2 = "blk~seal2";
  const pieceOf = (sim: Simulator, id = PIECE) => sim.furnitureState(id);
  const furn = (evs: SimEvent[]) => evs.filter((e) => e.kind === "furniture");
  /** A Needle trap on the block's cell (fired by hand) to damage the piece. */
  const needle = (damage = "1") => trap("nd", "needle", 5, 5, { damage, saveVs: "none", hidden: false, rearm: "always" });
  const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };

  it("the block's own fall doesn't damage the piece it drops", () => {
    const sim = createSimulator(corridor({ furniture: HP(2), damage: "5" }), makeRng(1));
    const evs = enter(sim);
    expect(furn(evs)).toEqual([]);
    expect(pieceOf(sim)).toEqual({ hp: 2, maxHp: 2, destroyed: false });
  });

  it("re-arm reset or always leaves the piece in place; falling again crushes it and drops ~seal2", () => {
    for (const rearm of ["reset", "always"] as const) {
      const sim = createSimulator(corridor({ rearm, rearmTurns: 3 }), makeRng(1));
      enter(sim, 1);
      for (let t = 2; t < 20; t++) expect(away(sim, t).some((e) => e.seal)).toBe(false);
      expect(sim.stateOf("blk")?.sealed).toBe(true);
      expect(pieceOf(sim)?.destroyed).toBe(false);
      const evs = sim.fire("blk", 20, { x: 2, z: 5 });
      expect(furn(evs)[0]?.furniture).toMatchObject({ id: PIECE, destroyed: true });
      expect(sealOf(evs)).toEqual({ id: "blk", active: true, piece: PIECE2 });
      expect(sim.stateOf("blk")).toMatchObject({ sealed: true, pieces: 2 });
      expect(pieceOf(sim, PIECE2)).toEqual({ hp: 1, maxHp: 1, destroyed: false });
    }
  });

  for (const action of ["enable", "disable", "toggle"] as const) {
    it(`a ${action} link leaves the piece in place`, () => {
      const plate = trap("plate", "pressurePlate", 3, 5, { hidden: false });
      const sim = createSimulator(corridor({ rearm: "once" }, [plate], [link("plate", "blk", action)]), makeRng(1));
      sim.fire("blk", 1, { x: 2, z: 5 }); // a linked block only falls when fired
      const evs = sim.step({ turn: 2, player: { x: 3, z: 5 }, prev: { x: 2, z: 5 } });
      expect(evs.some((e) => e.seal)).toBe(false);
      expect(sim.stateOf("blk")?.sealed).toBe(true);
      expect(pieceOf(sim)?.destroyed).toBe(false);
    });
  }

  it("an activate link fires the block again: the standing piece is crushed (event), then ~seal2 drops", () => {
    const plate = trap("plate", "pressurePlate", 3, 5, { hidden: false });
    const bell = trap("bell", "voice", 8, 5, { message: "crunch", hidden: false });
    const sim = createSimulator(corridor({ rearm: "always", furniture: F({ name: "Boulder" }) }, [plate, bell], [link("plate", "blk"), link(PIECE, "bell")]), makeRng(1));
    sim.fire("blk", 1, { x: 2, z: 5 });
    const evs = sim.step({ turn: 2, player: { x: 3, z: 5 }, prev: { x: 2, z: 5 } });
    const f = furn(evs);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ sourceId: "blk", furniture: { id: PIECE, destroyed: true, dropped: [] } });
    expect(f[0].text).toMatch(/Boulder is crushed/);
    const crushed = evs.indexOf(f[0]), spawned = evs.findIndex((e) => e.seal);
    expect(spawned).toBeGreaterThan(crushed);
    expect(sealOf(evs)).toEqual({ id: "blk", active: true, piece: PIECE2 });
    expect(pieceOf(sim, PIECE2)).toEqual({ hp: 1, maxHp: 1, destroyed: false });
    // Links fire only from destructible furniture: an indestructible piece's do nothing.
    expect(evs.some((e) => e.sourceId === "bell")).toBe(false);
  });

  it("a second fall with ~seal pushed away leaves it standing and drops ~seal2", () => {
    const at = new Map<string, CellRef>();
    const sim = withPositions(corridor({ rearm: "always", furniture: F({ blocksMove: false }) }), at);
    enter(sim, 1);
    at.set(PIECE, { x: 7, z: 5 }); // the party pushed it along the corridor
    const evs = sim.fire("blk", 2, { x: 2, z: 5 });
    expect(furn(evs)).toEqual([]);
    expect(sealOf(evs)?.piece).toBe(PIECE2);
    expect(pieceOf(sim)).toEqual({ hp: 1, maxHp: 1, destroyed: false });
    expect(pieceOf(sim, PIECE2)).toEqual({ hp: 1, maxHp: 1, destroyed: false });
    expect(sim.stateOf("blk")).toMatchObject({ sealed: true, pieces: 2 });
    // Pushed back onto the block's cell, it is crushed by the next fall (with the piece standing there).
    at.set(PIECE, { x: 5, z: 5 });
    const crushed = furn(sim.fire("blk", 3, { x: 2, z: 5 })).map((e) => e.furniture!.id).sort();
    expect(crushed).toEqual([PIECE, PIECE2]);
    expect(sim.stateOf("blk")?.pieces).toBe(3);
  });

  it("a placed pushable decoration on the block's cell isn't crushed: the piece shares the cell", () => {
    const crate: PlacedObject = { id: "crate", kind: "decoration", x: 5, z: 5, props: { ...defaultProps(paramsFor("decoration")), type: "crate", blocksMove: false, destructible: true, hp: 9 } };
    const sim = createSimulator(corridor({ damage: "0" }, [crate]), makeRng(1));
    const evs = sim.fire("blk", 1, { x: 2, z: 5 });
    expect(furn(evs).filter((e) => e.furniture!.destroyed)).toEqual([]);
    expect(sealOf(evs)?.piece).toBe(PIECE);
  });

  it("a blocking piece blocks at its live position; a pushable one doesn't block", () => {
    // The party is shoved to where it came from (4,5) unless that is blocked; then east (6,5).
    for (const [blocksMove, push] of [[true, { x: 6, z: 5 }], [false, { x: 4, z: 5 }]] as const) {
      const at = new Map<string, CellRef>();
      const sim = withPositions(corridor({ rearm: "always", furniture: F({ blocksMove }) }), at);
      sim.fire("blk", 1, { x: 2, z: 5 });
      at.set(PIECE, { x: 4, z: 5 });
      const evs = enter(sim, 2);
      expect(sealOf(evs)?.push).toEqual(push);
      expect(furn(evs)).toEqual([]); // not on the block's cell any more: not crushed
    }
  });

  it("a destructible piece is damaged by another trap and destroyed at 0 HP; the cell frees and a re-fall just drops", () => {
    const sim = createSimulator(corridor({ furniture: HP(3), rearm: "always" }, [needle("1")]), makeRng(1));
    sim.fire("blk", 1, { x: 2, z: 5 });
    let evs = sim.fire("nd", 2, { x: 2, z: 5 });
    expect(furn(evs)[0]?.furniture).toMatchObject({ id: PIECE, amount: 1, hp: 2, destroyed: false });
    sim.fire("nd", 3, { x: 2, z: 5 });
    evs = sim.fire("nd", 4, { x: 2, z: 5 });
    expect(furn(evs)[0]?.furniture).toMatchObject({ id: PIECE, hp: 0, destroyed: true });
    expect(sim.stateOf("blk")?.sealed).toBe(false); // the newest piece is gone
    expect(pieceOf(sim)?.destroyed).toBe(true);
    expect(furn(sim.fire("nd", 5, { x: 2, z: 5 }))).toEqual([]); // nothing left to hit
    evs = sim.fire("blk", 6, { x: 2, z: 5 });
    expect(furn(evs)).toEqual([]); // nothing to crush
    // The destroyed piece left no debris: it is forgotten as the next one drops.
    expect(sealOf(evs)).toEqual({ id: "blk", active: true, piece: PIECE2, cleared: [PIECE] });
    expect(pieceOf(sim)).toBeUndefined();
    expect(pieceOf(sim, PIECE2)).toEqual({ hp: 3, maxHp: 3, destroyed: false });
  });

  it("destroying a destructible piece rolls its drops and fires its links", () => {
    const door = trap("d", "door", 9, 9);
    const level = corridor({ furniture: HP(1, { dropItemIds: ["item_potion"] }) }, [needle("1"), door], [link(PIECE, "d", "open")]);
    const sim = createSimulator(level, makeRng(1), [potion]);
    sim.fire("blk", 1, { x: 2, z: 5 });
    const evs = sim.fire("nd", 2, { x: 2, z: 5 });
    const hit = furn(evs)[0];
    expect(hit.furniture).toMatchObject({ id: PIECE, destroyed: true });
    expect(hit.furniture!.dropped).toHaveLength(1);
    expect(hit.furniture!.dropped[0]).toMatchObject({ sourceId: PIECE });
    expect(sim.floorItems()).toHaveLength(1);
    expect(evs.findIndex((e) => e.door?.id === "d")).toBeGreaterThan(evs.indexOf(hit));
  });

  it("destroying an older piece doesn't clear sealed; destroying the newest does", () => {
    const at = new Map<string, CellRef>();
    const level = corridor({ rearm: "always", furniture: HP(1, { blocksMove: false }) }, [trap("nd", "needle", 7, 5, { damage: "1", saveVs: "none", hidden: false, rearm: "always" })]);
    const sim = withPositions(level, at);
    sim.fire("blk", 1, { x: 2, z: 5 });
    at.set(PIECE, { x: 7, z: 5 });
    sim.fire("blk", 2, { x: 2, z: 5 });
    sim.fire("nd", 3, { x: 2, z: 5 }); // hits the old piece at (7,5)
    expect(pieceOf(sim)?.destroyed).toBe(true);
    expect(sim.stateOf("blk")?.sealed).toBe(true);
    at.set(PIECE2, { x: 7, z: 5 });
    sim.fire("nd", 4, { x: 2, z: 5 });
    expect(pieceOf(sim, PIECE2)?.destroyed).toBe(true);
    expect(sim.stateOf("blk")?.sealed).toBe(false);
  });

  it("the fall's damage hits a standing destructible piece first; if that breaks it, the new one just drops", () => {
    const sim = createSimulator(corridor({ furniture: HP(2), damage: "5", rearm: "always" }), makeRng(1));
    enter(sim, 1);
    const evs = sim.fire("blk", 2, { x: 2, z: 5 });
    const f = furn(evs);
    expect(f).toHaveLength(1);
    expect(f[0].furniture).toMatchObject({ id: PIECE, amount: 5, destroyed: true });
    expect(pieceOf(sim, PIECE2)).toEqual({ hp: 2, maxHp: 2, destroyed: false });
  });

  it("an indestructible piece takes no damage", () => {
    const sim = createSimulator(corridor({}, [needle("9")]), makeRng(1));
    sim.fire("blk", 1, { x: 2, z: 5 });
    expect(furn(sim.fire("nd", 2, { x: 2, z: 5 }))).toEqual([]);
    expect(pieceOf(sim)?.destroyed).toBe(false);
  });

  it("a monster may walk onto a destroyed piece's cell, and onto a pushable piece's cell", () => {
    const wanderer = () => ({ ...monster("m", 6, 5), props: { ...monster("m", 6, 5).props, behaviour: "wander", leash: 5 } });
    for (const furniture of [HP(1), F({ blocksMove: false })]) {
      const sim = createSimulator(corridor({ rearm: "once", furniture }, [wanderer(), needle("1")]), makeRng(3));
      sim.fire("blk", 1, { x: 2, z: 5 });
      if (furniture.destructible) sim.fire("nd", 2, { x: 2, z: 5 });
      let visited = false;
      for (let t = 3; t < 200 && !visited; t++) {
        sim.step({ turn: t, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 } });
        visited = sim.monsterState("m")!.x === 5;
      }
      expect(visited).toBe(true);
    }
  });

  it("a checkpoint round trip keeps pieces and each piece's HP; an old snapshot without the newest piece's entry restores it fresh", () => {
    const level = corridor({ furniture: HP(4), rearm: "always" }, [needle("1")]);
    const sim = createSimulator(level, makeRng(1));
    sim.fire("blk", 1, { x: 2, z: 5 });
    sim.fire("nd", 2, { x: 2, z: 5 });
    sim.fire("blk", 3, { x: 2, z: 5 }); // crushes ~seal (3 HP left), drops ~seal2
    sim.fire("nd", 4, { x: 2, z: 5 });
    const again = createSimulator(level, makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())) });
    expect(again.stateOf("blk")).toMatchObject({ sealed: true, pieces: 2 });
    expect(sim.furnitureState(PIECE)).toEqual({ hp: 0, maxHp: 4, destroyed: true });
    // Destroyed with no debris: forgotten on restore (nothing of it is left to draw).
    expect(again.furnitureState(PIECE)).toBeUndefined();
    expect(again.furnitureState(PIECE2)).toEqual({ hp: 3, maxHp: 4, destroyed: false });
    const old = JSON.parse(JSON.stringify(sim.snapshot())) as { furniture: { $map: [string, unknown][] } };
    old.furniture.$map = old.furniture.$map.filter(([id]) => id !== PIECE2);
    const restored = createSimulator(level, makeRng(1), [], { from: old });
    expect(restored.stateOf("blk")?.sealed).toBe(true);
    expect(restored.furnitureState(PIECE2)).toEqual({ hp: 4, maxHp: 4, destroyed: false });
    // Dropped furniture turned to None since the save: the pieces are forgotten.
    const plain = createSimulator(corridor({ furniture: null }, [needle("1")]), makeRng(1), [], { from: sim.snapshot() });
    expect(plain.furnitureState(PIECE)).toBeUndefined();
    expect(plain.furnitureState(PIECE2)).toBeUndefined();
    expect(plain.stateOf("blk")?.sealed).toBe(false);
    // A piece past the block's saved count isn't restored.
    const extra = JSON.parse(JSON.stringify(sim.snapshot())) as { furniture: { $map: [string, unknown][] } };
    extra.furniture.$map.push(["blk~seal9", { hp: 1, maxHp: 1, destroyed: false }]);
    expect(createSimulator(level, makeRng(1), [], { from: extra }).furnitureState("blk~seal9")).toBeUndefined();
  });

  it("an old snapshot without pieces restores it as 1 when sealed, else 0", () => {
    const level = corridor({ furniture: HP(4) }, [needle("1")]);
    const sim = createSimulator(level, makeRng(1));
    sim.fire("blk", 1, { x: 2, z: 5 });
    sim.fire("nd", 2, { x: 2, z: 5 });
    const stripPieces = (snap: unknown) => {
      const s = JSON.parse(JSON.stringify(snap)) as { state: { $map: [string, Record<string, unknown>][] } };
      for (const [, st] of s.state.$map) delete st.pieces;
      return s;
    };
    const restored = createSimulator(level, makeRng(1), [], { from: stripPieces(sim.snapshot()) });
    expect(restored.stateOf("blk")).toMatchObject({ sealed: true, pieces: 1 });
    expect(restored.furnitureState(PIECE)).toEqual({ hp: 3, maxHp: 4, destroyed: false });
    const fresh = createSimulator(level, makeRng(1));
    expect(createSimulator(level, makeRng(1), [], { from: stripPieces(fresh.snapshot()) }).stateOf("blk")?.pieces).toBe(0);
  });
});

describe("destructible furniture", () => {
  const crate = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 99, ...props } });
  const always = (v: number) => () => v;
  const furn = (evs: SimEvent[]) => evs.filter((e) => e.kind === "furniture");
  /** A level with `t` and a crate on its first target cell (an open 16-wide strip around row 5). */
  function withCrateInReach(t: PlacedObject, crateProps: Record<string, unknown> = {}, links: Link[] = [], rng: () => number = makeRng(1)) {
    const level = levelWith([t], links);
    dig(level, Array.from({ length: 48 }, (_, i) => [i % 16, 4 + Math.floor(i / 16)] as [number, number]));
    const cell = targetCells(level, t).find((c) => c.x !== t.x || c.z !== t.z) ?? targetCells(level, t)[0];
    level.objects.push(crate("c", cell.x, cell.z, crateProps), crate("plain", cell.x, cell.z, { destructible: false }));
    return { level, sim: createSimulator(level, rng), cell };
  }

  const sources: [string, PlacedObject, number?][] = [
    ["darts", { ...trap("t", "darts", 5, 4, { count: "2", damage: "3", saveVs: "none" }), facing: 2 }],
    ["pit", { ...trap("t", "pit", 5, 5, { damage: "4", depth: 1, saveVs: "none" }), area: [{ x: 6, z: 5 }] }],
    ["flameWall", { ...trap("t", "flameWall", 5, 5, { damage: "4", saveVs: "none" }), area: [{ x: 6, z: 5 }] }],
    ["fallingBlock", trap("t", "fallingBlock", 5, 5, { damage: "4", saveVs: "none" })],
    ["glyph fireball", trap("t", "glyph", 5, 5, { glyph: "fireball", damage: "4", saveVs: "none" })],
    ["needle (default damage branch)", trap("t", "needle", 5, 5, { damage: "4", saveVs: "none" })],
  ];
  for (const [name, t] of sources) {
    it(`${name} damages destructible furniture in reach (raw, unsaved) and leaves other furniture alone`, () => {
      const { sim } = withCrateInReach(t);
      const evs = furn(sim.fire("t", 1));
      expect(evs, name).toHaveLength(1);
      expect(evs[0]).toMatchObject({ sourceId: "t", furniture: { id: "c", destroyed: false, dropped: [] } });
      expect(evs[0].furniture!.amount).toBeGreaterThan(0);
      expect(evs[0].text).toMatch(/the crate takes \d+ damage \(\d+\/99 HP\)/);
      expect(sim.furnitureState("c")).toEqual({ hp: 99 - evs[0].furniture!.amount, maxHp: 99, destroyed: false });
      expect(sim.furnitureState("plain")).toBeUndefined(); // not destructible: no state, untouched
    });
  }

  it("a saving throw doesn't apply: furniture takes the full raw roll", () => {
    const { sim } = withCrateInReach(trap("t", "needle", 5, 5, { damage: "6", saveVs: "poison", saveTarget: 1, onSave: "negate", lethal: true }));
    expect(furn(sim.fire("t", 1))[0].furniture).toMatchObject({ amount: 6, hp: 93 });
  });

  it("an axe blade strike damages it on its extended frame", () => {
    const { sim } = withCrateInReach(trap("t", "axeBlade", 5, 5, { damage: "5" }), {}, [], always(0.95));
    expect(furn(sim.fire("t", 1))).toEqual([]);
    const far = { x: 0, z: 4 };
    expect(furn(sim.step({ turn: 2, player: far, prev: far }))[0].furniture).toMatchObject({ id: "c", amount: 5 });
  });

  it("a burning wall of flame keeps damaging it each turn", () => {
    const { sim } = withCrateInReach({ ...trap("t", "flameWall", 5, 5, { damage: "4", saveVs: "none", duration: 3 }), area: [{ x: 6, z: 5 }] });
    expect(furn(sim.fire("t", 1))).toHaveLength(1);
    const far = { x: 0, z: 4 };
    expect(furn(sim.step({ turn: 2, player: far, prev: far }))[0].furniture).toMatchObject({ amount: 4, hp: 91 });
  });

  it("gasExposure hurts a crate in the cloud each turn (raw, unsaved), at its live cell", () => {
    const t = trap("t", "gas", 5, 5, { gas: "poison", damage: "4", saveVs: "poison", saveTarget: 1 });
    const level = levelWith([t, crate("in", 6, 5), crate("out", 8, 5)], []);
    dig(level, Array.from({ length: 16 }, (_, i) => [i, 5] as [number, number]));
    const at = new Map<string, CellRef>();
    const sim = createSimulator(level, makeRng(1), [], { furnitureAt: (id) => at.get(id) });
    const gasAt = (x: number, z: number) => (z === 5 && (x === 5 || x === 6) ? { sourceId: "t", density: 0.3 } : null);
    const far = { x: 0, z: 5 };
    expect(furn(sim.gasExposure(1, gasAt, far))).toMatchObject([{ sourceId: "t", furniture: { id: "in", amount: 4, hp: 95 } }]);
    expect(furn(sim.gasExposure(2, gasAt, far))).toMatchObject([{ furniture: { id: "in", hp: 91 } }]);
    at.set("out", { x: 5, z: 5 }); // pushed into the cloud
    expect(furn(sim.gasExposure(3, gasAt, far)).map((e) => e.furniture!.id)).toEqual(["in", "out"]);
  });

  it("uses the live (pushed) cell from furnitureAt, not the placed one", () => {
    const t = trap("t", "needle", 5, 5, { damage: "4", saveVs: "none" });
    const level = levelWith([t, crate("c", 7, 7)], []);
    const at = new Map<string, CellRef>([["c", { x: 5, z: 5 }]]);
    const sim = createSimulator(level, makeRng(1), [], { furnitureAt: (id) => at.get(id) });
    expect(furn(sim.fire("t", 1))).toHaveLength(1);
    at.set("c", { x: 7, z: 7 });
    expect(furn(sim.fire("t", 2))).toEqual([]);
  });

  it("sleep gas, mist and a flash do nothing to it", () => {
    for (const t of [
      trap("t", "gas", 5, 5, { gas: "sleep", saveVs: "none" }),
      trap("t", "gas", 5, 5, { gas: "mist" }),
      trap("t", "flash", 5, 5, { saveVs: "none" }),
    ]) {
      const { sim, cell } = withCrateInReach(t);
      const evs = t.trapType === "gas" ? sim.gasExposure(1, (x, z) => (x === cell.x && z === cell.z ? { sourceId: "t", density: 1 } : null)) : sim.fire("t", 1);
      expect(furn(evs), String(t.props.gas ?? t.trapType)).toEqual([]);
      expect(sim.furnitureState("c")).toMatchObject({ hp: 99, destroyed: false });
    }
  });

  const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };
  it("at 0 HP it is destroyed: drops its items on the floor in its cell (unique uids) and fires its links", () => {
    const t = trap("t", "needle", 5, 5, { damage: "4", saveVs: "none", rearm: "always" });
    const door = trap("d", "door", 9, 9);
    const level = levelWith([t, door, crate("c", 5, 5, { hp: 6, dropItemIds: ["item_potion", "item_potion", "gone"] })], [link("c", "d", "open")]);
    dig(level, [[4, 5], [5, 5], [6, 5]]);
    const sim = createSimulator(level, makeRng(1), [potion]);
    const first = sim.fire("t", 1, { x: 4, z: 5 });
    expect(furn(first)[0].furniture).toMatchObject({ hp: 2, destroyed: false });
    expect(first.some((e) => e.door)).toBe(false);
    const second = sim.fire("t", 2, { x: 4, z: 5 });
    const hit = furn(second)[0];
    expect(hit.furniture).toMatchObject({ id: "c", hp: 0, destroyed: true });
    expect(hit.text).toContain("it is destroyed!");
    const dropped = hit.furniture!.dropped;
    expect(dropped).toHaveLength(2); // the deleted id is skipped
    expect(new Set(dropped.map((f) => f.item.uid)).size).toBe(2);
    for (const f of dropped) expect([Math.floor(f.x), Math.floor(f.z), f.sourceId]).toEqual([5, 5, "c"]);
    expect(sim.floorItems().map((f) => f.item.uid)).toEqual(dropped.map((f) => f.item.uid));
    // Its links fire after the hit that destroyed it.
    expect(second.findIndex((e) => e.door?.id === "d")).toBeGreaterThan(second.indexOf(hit));
    // Destroyed once: later hits don't touch it.
    expect(furn(sim.fire("t", 3))).toEqual([]);
  });

  it("is damaged by a linked trap and by a broadcast receiver chain", () => {
    const plate = trap("p", "pressurePlate", 2, 5);
    const needle = trap("t", "needle", 5, 5, { damage: "1", saveVs: "none", rearm: "always" });
    const rx = trap("rx", "receiver", 9, 9, { channel: "boom" });
    const level = levelWith([plate, needle, rx, crate("c", 5, 5, { hp: 5 })], [link("p", "t"), link("rx", "t")]);
    dig(level, [[1, 5], [2, 5]]);
    const sim = createSimulator(level, makeRng(1));
    walk(sim, [[1, 5], [2, 5]]);
    expect(sim.furnitureState("c")!.hp).toBe(4);
    sim.broadcast("boom", 5);
    expect(sim.furnitureState("c")!.hp).toBe(3);
  });

  it("a link into furniture does nothing; a link out of non-destructible furniture is ignored", () => {
    const lever = trap("l", "lever", 2, 2);
    const door = trap("d", "door", 9, 9);
    const level = levelWith([lever, door, crate("c", 5, 5, { hp: 1 }), crate("solid", 6, 6, { destructible: false })], [link("l", "c"), link("solid", "d")]);
    const sim = createSimulator(level, makeRng(1));
    expect(furn(sim.fire("l", 1))).toEqual([]);
    expect(sim.furnitureState("c")).toEqual({ hp: 1, maxHp: 1, destroyed: false });
  });

  it("seeds destructible decorations only (hp clamped 1..999, default 1) and snapshots round-trip hp and destroyed", () => {
    const level = levelWith([crate("a", 1, 1, { hp: 5 }), crate("b", 2, 1, { hp: 5000 }), crate("d", 4, 1, { hp: undefined }), crate("n", 3, 1, { destructible: false })], []);
    const sim = createSimulator(level, makeRng(1));
    expect(sim.furnitureState("b")).toEqual({ hp: 999, maxHp: 999, destroyed: false });
    expect(sim.furnitureState("d")).toEqual({ hp: 1, maxHp: 1, destroyed: false });
    expect(sim.furnitureState("n")).toBeUndefined();
    sim.patchState("a", { hp: 2 });
    sim.patchState("b", { destroyed: true });
    const back = createSimulator(level, makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())) });
    expect(back.furnitureState("a")).toEqual({ hp: 2, maxHp: 5, destroyed: false });
    expect(back.furnitureState("b")).toEqual({ hp: 0, maxHp: 999, destroyed: true });
  });

  it("an older snapshot with no furniture restores every piece intact; a bad furniture state throws", () => {
    const level = levelWith([crate("a", 1, 1, { hp: 5 })], []);
    const snap = JSON.parse(JSON.stringify(createSimulator(level, makeRng(1)).snapshot())) as Record<string, unknown>;
    const old = { ...snap };
    delete old.furniture;
    expect(createSimulator(level, makeRng(1), [], { from: old }).furnitureState("a")).toEqual({ hp: 5, maxHp: 5, destroyed: false });
    const bad = JSON.parse(JSON.stringify(snap).replace('"hp":5', '"hp":2.5'));
    expect(() => createSimulator(level, makeRng(1), [], { from: bad })).toThrow(/bad state for furniture a/);
  });

  it("a checkpoint still loads after decorations are deleted or made non-destructible, and takes maxHp from the current props", () => {
    const level = levelWith([crate("a", 1, 1, { hp: 5 }), crate("b", 2, 1, { hp: 5 }), crate("c", 3, 1, { hp: 5 }), crate("plant", 4, 1, { destructible: false })], []);
    const sim = createSimulator(level, makeRng(1));
    sim.patchState("a", { hp: 4 });
    sim.patchState("c", { destroyed: true });
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const edited = structuredClone(level);
    edited.objects = edited.objects.filter((o) => o.id !== "plant" && o.id !== "b");
    edited.objects.find((o) => o.id === "a")!.props.hp = 2; // HP lowered since the save
    edited.objects.find((o) => o.id === "c")!.props.destructible = false;
    edited.objects.push(crate("new", 5, 1, { hp: 3 }));
    const back = createSimulator(edited, makeRng(1), [], { from: snap });
    expect(back.furnitureState("a")).toEqual({ hp: 2, maxHp: 2, destroyed: false });
    expect(back.furnitureState("c")).toBeUndefined();
    expect(back.furnitureState("new")).toEqual({ hp: 3, maxHp: 3, destroyed: false });
  });

  it("a destroyed piece's links fire one step down the chain, so MAX_CHAIN_DEPTH still bounds a loop", () => {
    // Two needles each destroying a crate whose link re-fires the other needle: a loop through furniture.
    const n1 = trap("n1", "needle", 5, 5, { damage: "9", saveVs: "none", rearm: "always" });
    const n2 = trap("n2", "needle", 6, 5, { damage: "9", saveVs: "none", rearm: "always" });
    const level = levelWith([n1, n2, crate("c1", 6, 5, { hp: 1 }), crate("c2", 5, 5, { hp: 1 })], [link("c1", "n1"), link("c2", "n2")]);
    const sim = createSimulator(level, makeRng(1));
    const evs = sim.fire("n2", 1);
    expect(furn(evs).map((e) => e.furniture!.id)).toEqual(["c1", "c2"]); // each destroyed once, then it stops
  });

  it("patchState refuses a decoration that isn't destructible", () => {
    const level = levelWith([crate("plant", 1, 1, { destructible: false })], []);
    expect(() => createSimulator(level, makeRng(1)).patchState("plant", { hp: 1 })).toThrow(/isn't destructible/);
  });

  it("patchState validates furniture patches; destroying is silent and reviving gives at least 1 HP", () => {
    const level = levelWith([crate("a", 1, 1, { hp: 5, dropItemIds: ["item_potion"] })], []);
    const sim = createSimulator(level, makeRng(1), [potion]);
    expect(() => sim.patchState("a", { open: true } as never)).toThrow(/Can't set "open" on furniture/);
    expect(() => sim.patchState("a", { hp: "3" } as never)).toThrow(/hp must be a number/);
    expect(() => sim.patchState("a", { destroyed: 1 } as never)).toThrow(/destroyed must be true or false/);
    expect(() => sim.patchState("a", null as never)).toThrow(/must be an object/);
    expect(sim.patchState("a", { hp: 50 })).toEqual({ hp: 5, maxHp: 5, destroyed: false });
    expect(sim.patchState("a", { hp: 0 })).toEqual({ hp: 0, maxHp: 5, destroyed: true });
    expect(sim.floorItems()).toEqual([]); // no drops
    expect(sim.patchState("a", { destroyed: false })).toEqual({ hp: 1, maxHp: 5, destroyed: false });
    expect(sim.patchState("a", { destroyed: true, hp: 3 })).toEqual({ hp: 0, maxHp: 5, destroyed: true });
    expect(() => sim.patchState("nope", { hp: 1 })).toThrow(/No trap, loot or furniture/);
  });

  it("a destroyed sign can't be read", () => {
    const sign = crate("s", 5, 5, { type: "sign", notes: "Hi", readOn: "adjacent" });
    const level = levelWith([sign], []);
    dig(level, [[3, 5], [4, 5]]);
    const sim = createSimulator(level, makeRng(1));
    sim.patchState("s", { destroyed: true });
    expect(walk(sim, [[3, 5], [4, 5]]).flat()).toEqual([]);
  });
});

describe("pit fall marker", () => {
  const pitAt = (props: Record<string, unknown> = {}) => ({ ...trap("p", "pit", 5, 5, { damage: "3", depth: 1, saveVs: "none", rearm: "always", ...props }), area: [{ x: 6, z: 5 }] });
  const crate = (id: string, x: number, z: number): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 99 } });
  const monster = (id: string, x: number, z: number): PlacedObject => ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8" } });

  it("tags the party's damage when it steps in (next level: no levelId)", () => {
    const lv = levelWith([pitAt()], []);
    dig(lv, [[4, 5], [5, 5], [6, 5]]);
    const sim = createSimulator(lv, makeRng(1));
    const [, onPit] = walk(sim, [[4, 5], [5, 5]]);
    const dmg = onPit.filter((e) => e.kind === "damage");
    expect(dmg).toHaveLength(1);
    expect(dmg[0]).toMatchObject({ amount: 3, fall: {} });
  });

  it("doesn't tag monster or furniture hits, nor a pit that misses the party", () => {
    const sim = createSimulator(levelWith([pitAt(), monster("g", 6, 5), crate("c", 5, 5)], []), makeRng(1));
    const evs = sim.fire("p", 1, { x: 0, z: 0 });
    expect(evs.map((e) => e.kind).sort()).toEqual(["furniture", "monster"]);
    expect(evs.some((e) => e.fall)).toBe(false);
  });

  it("isn't set when a save negates the damage (the party caught the edge)", () => {
    const sim = createSimulator(levelWith([pitAt({ saveVs: "breath", saveTarget: 1, onSave: "negate" })], []), makeRng(1));
    const dmg = sim.fire("p", 1, { x: 5, z: 5 }).find((e) => e.kind === "damage");
    expect(dmg).toMatchObject({ amount: 0 });
    expect(dmg!.fall).toBeUndefined();
  });

  it("other damage never carries it", () => {
    const sim = createSimulator(levelWith([trap("n", "needle", 5, 5, { damage: "2", saveVs: "none" })], []), makeRng(1));
    expect(sim.fire("n", 1, { x: 5, z: 5 }).find((e) => e.kind === "damage")!.fall).toBeUndefined();
  });
});

describe("host damage (Simulator.damageFurniture)", () => {
  const crate = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 5, ...props } });
  const potion: ItemDef = { id: "item_potion", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 };
  const furn = (evs: SimEvent[]) => evs.filter((e) => e.kind === "furniture");
  const here = { x: 2, z: 5 };
  const level = (objects: PlacedObject[], links: Link[] = []) => {
    const l = levelWith(objects, links);
    dig(l, Array.from({ length: 10 }, (_, i) => [i + 1, 5] as [number, number]));
    return l;
  };

  it("subtracts HP and emits a furniture event with no sourceId", () => {
    const sim = createSimulator(level([crate("c", 5, 5)]), makeRng(1));
    const evs = sim.damageFurniture("c", 3, 1, here);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ kind: "furniture", turn: 1, furniture: { id: "c", amount: 3, hp: 2, maxHp: 5, destroyed: false, dropped: [] } });
    expect("sourceId" in evs[0]).toBe(false);
    expect(evs[0].text).toBe("The crate takes 3 damage (2/5 HP)");
    expect(sim.furnitureState("c")).toEqual({ hp: 2, maxHp: 5, destroyed: false });
  });

  it("the killing hit destroys it, drops its items and fires its links; a delayed link lands through processPending", () => {
    const bc = trap("bc", "broadcast", 9, 9, { channel: "x", delay: 1 });
    const l = level(
      [crate("c", 5, 5, { name: "Old crate", dropItemIds: ["item_potion"] }), crate("c2", 7, 5), trap("d", "door", 8, 8), trap("d2", "door", 9, 8), bc],
      [link("c", "d", "open"), link("c", "bc"), link("bc", "d2", "open")],
    );
    const sim = createSimulator(l, makeRng(1), [potion]);
    const evs = sim.damageFurniture("c", 9, 1, here);
    const hit = furn(evs)[0];
    expect(hit.text).toBe("The Old crate takes 9 damage — it is destroyed!");
    expect(hit.furniture).toMatchObject({ id: "c", amount: 9, hp: 0, destroyed: true });
    expect(hit.furniture!.dropped).toHaveLength(1);
    expect(sim.floorItems()).toHaveLength(1);
    expect(evs.findIndex((e) => e.door?.id === "d")).toBeGreaterThan(evs.indexOf(hit));
    expect(evs.some((e) => e.door?.id === "d2")).toBe(false); // the broadcast's links wait a turn
    expect(sim.damageFurniture("c2", 1, 2, here).some((e) => e.door?.id === "d2")).toBe(true);
  });

  it("throws on an unknown id and on a non-destructible decoration", () => {
    const sim = createSimulator(level([crate("c", 5, 5), crate("t", 6, 5, { type: "table", destructible: false })]), makeRng(1));
    expect(() => sim.damageFurniture("nope", 1, 1, here)).toThrow('No destructible furniture "nope" on this level');
    expect(() => sim.damageFurniture("t", 1, 1, here)).toThrow('No destructible furniture "t" on this level');
  });

  it("returns no events on a destroyed piece", () => {
    const sim = createSimulator(level([crate("c", 5, 5, { hp: 1 })]), makeRng(1));
    sim.damageFurniture("c", 1, 1, here);
    expect(sim.damageFurniture("c", 1, 2, here)).toEqual([]);
  });

  it("works on a falling block's piece id", () => {
    const l = levelWith([trap("blk", "fallingBlock", 5, 5, { saveVs: "none", damage: "1", hidden: false, furniture: { ...structuredClone(DEFAULT_DROPPED_FURNITURE), destructible: true, hp: 3 } })], []);
    dig(l, [2, 3, 4, 5, 6, 7, 8].map((x) => [x, 5] as [number, number]));
    const sim = createSimulator(l, makeRng(1));
    expect(() => sim.damageFurniture("blk~seal", 1, 1, here)).toThrow(/No destructible furniture/); // not dropped yet
    sim.fire("blk", 1, here);
    const evs = sim.damageFurniture("blk~seal", 2, 2, here);
    expect(furn(evs)[0].furniture).toMatchObject({ id: "blk~seal", hp: 1, destroyed: false });
    expect(sim.damageFurniture("blk~seal", 1, 3, here)[0].furniture).toMatchObject({ destroyed: true });
    expect(sim.stateOf("blk")?.sealed).toBe(false);
  });
});

describe("monsters smashing furniture (Smashes furniture)", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase", smashesFurniture: true, ...props } });
  const crate = (props: Record<string, unknown> = {}): PlacedObject =>
    ({ id: "c", kind: "decoration", x: 6, z: 5, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 5, ...props } });
  /** Corridor z = 5, x = 1..12, no way round; the party waits at (2,5) and the crate at (6,5) blocks while it stands. */
  const setup = (m: PlacedObject, c: PlacedObject = crate()) => {
    const level = levelWith([m, c], []);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    const sim = createSimulator(level, makeRng(1));
    const walkable = (x: number, z: number) => !level.cells.solid[z * level.width + x] && !(x === 6 && z === 5 && !sim.furnitureState("c")?.destroyed);
    const turn = (t: number) => sim.step({ turn: t, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 }, walkable });
    return { sim, turn };
  };
  const pos = (sim: Simulator) => { const s = sim.monsterState("g")!; return { x: s.x, z: s.z }; };

  it("a chaser hits the crate in its way for its damage dice, stays put, then walks through once it breaks", () => {
    const { sim, turn } = setup(monster("g", 9, 5));
    turn(1);
    turn(2);
    expect(pos(sim)).toEqual({ x: 7, z: 5 });
    const hit = turn(3).filter((e) => e.kind === "furniture");
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ sourceId: "g", furniture: { id: "c", amount: 3, hp: 2, destroyed: false } });
    expect(hit[0].text).toBe("The goblin smashes it: the crate takes 3 damage (2/5 HP)");
    expect(pos(sim)).toEqual({ x: 7, z: 5 });
    const kill = turn(4).find((e) => e.kind === "furniture")!;
    expect(kill).toMatchObject({ sourceId: "g", furniture: { id: "c", destroyed: true } }); // feeds furnituredestroyed's sourceId
    expect(pos(sim)).toEqual({ x: 7, z: 5 });
    turn(5);
    expect(pos(sim)).toEqual({ x: 6, z: 5 });
  });

  it("without the toggle it gets stuck as before", () => {
    const { sim, turn } = setup(monster("g", 9, 5, { smashesFurniture: undefined }));
    for (let t = 1; t <= 8; t++) expect(turn(t).some((e) => e.kind === "furniture")).toBe(false);
    expect(pos(sim)).toEqual({ x: 7, z: 5 });
    expect(sim.furnitureState("c")).toEqual({ hp: 5, maxHp: 5, destroyed: false });
  });

  it("a wanderer never smashes", () => {
    const { sim, turn } = setup(monster("g", 8, 5, { behaviour: "wander", sightRange: 0, leash: 3 }));
    for (let t = 1; t <= 60; t++) turn(t);
    expect(sim.furnitureState("c")).toEqual({ hp: 5, maxHp: 5, destroyed: false });
  });

  it("pushable and indestructible furniture aren't smashed", () => {
    for (const c of [crate({ blocksMove: false }), crate({ destructible: false })]) {
      const { sim, turn } = setup(monster("g", 9, 5), c);
      for (let t = 1; t <= 8; t++) expect(turn(t).some((e) => e.kind === "furniture")).toBe(false);
      expect(pos(sim)).toEqual({ x: 7, z: 5 });
    }
  });
});

describe("dormant monsters (released by links)", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase", ...props } });
  const crate = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "egg", destructible: true, hp: 1, ...props } });
  /** Corridor z = 5, x = 1..12. */
  const corridor = (objects: PlacedObject[], links: Link[] = []) => {
    const level = levelWith(objects, links);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  const hero: Combatant = { ac: 30, attackBonus: 30, damage: "4", down: false };
  const at = { x: 2, z: 5 };
  const wait = (sim: Simulator, from: number, n: number, player: CellRef = at, extra: Partial<TurnInput> = {}) =>
    Array.from({ length: n }, (_, i) => sim.step({ turn: from + i, player, prev: player, party: hero, ...extra })).flat();
  const pos = (sim: Simulator, id: string) => { const s = sim.monsterState(id)!; return { x: s.x, z: s.z }; };
  const released = (evs: SimEvent[]) => evs.filter((e) => e.released);

  it("an absent dormant monster doesn't act, block, take trap damage, engage or show in monsterAt", () => {
    const gas = { ...trap("gas", "gas", 6, 5, { damage: "4", saveVs: "none", rearm: "always", hidden: false }) };
    const level = corridor([monster("g", 6, 5, { dormant: "absent" }), monster("w", 9, 5), gas]);
    const sim = createSimulator(level, makeRng(1));
    expect(sim.monsterState("g")!.dormant).toBe(true);
    expect(sim.monsterAt({ x: 6, z: 5 })).toBeUndefined();
    expect(sim.fire("gas", 1, { x: 12, z: 5 }).some((e) => e.monster?.id === "g")).toBe(false);
    const evs = wait(sim, 2, 10);
    expect(evs.some((e) => e.sourceId === "g")).toBe(false);
    expect(pos(sim, "g")).toEqual({ x: 6, z: 5 });
    expect(sim.monsterState("g")).toMatchObject({ hp: 8, alerted: false, engaged: false, dormant: true });
    // The awake goblin walked straight through its cell to the party.
    expect(pos(sim, "w")).toEqual({ x: 3, z: 5 });
    expect(sim.engaged()).toEqual(["w"]);
  });

  it("a link from a trigger releases it: released event, normal behaviour after, not alerted by the release", () => {
    for (const sightRange of [0, 10]) {
      const level = corridor([monster("g", 8, 5, { dormant: "absent", sightRange }), trap("p", "pressurePlate", 3, 5, { hidden: false })], [link("p", "g")]);
      const sim = createSimulator(level, makeRng(1));
      wait(sim, 1, 3);
      const evs = sim.step({ turn: 4, player: { x: 3, z: 5 }, prev: at, party: hero });
      const r = released(evs);
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ kind: "state", sourceId: "p", text: "The goblin is released!", released: { id: "g", x: 8, z: 5, from: "absent" } });
      expect(sim.monsterState("g")!.dormant).toBe(false);
      // Released, not alerted: any spotting comes after, from its own sight.
      expect(evs.slice(0, evs.indexOf(r[0]!)).some((e) => e.kind === "alert")).toBe(false);
      wait(sim, 5, 4, { x: 3, z: 5 });
      if (sightRange === 0) {
        // Can't see the party from there: it stays home, never alerted.
        expect(pos(sim, "g")).toEqual({ x: 8, z: 5 });
        expect(sim.monsterState("g")!.alerted).toBe(false);
      } else {
        expect(sim.monsterState("g")!.alerted).toBe(true);
        expect(pos(sim, "g").x).toBeLessThan(8);
      }
    }
  });

  it("an inert one blocks other monsters but can't be hurt or targeted until released", () => {
    const gas = trap("gas", "gas", 5, 5, { damage: "4", saveVs: "none", rearm: "always", hidden: false });
    const level = corridor([monster("g", 5, 5, { dormant: "inert" }), monster("w", 9, 5), gas, trap("r", "receiver", 12, 12, { channel: "wake" })], [link("r", "g")]);
    const sim = createSimulator(level, makeRng(1));
    wait(sim, 1, 8, { x: 2, z: 5 });
    expect(pos(sim, "w")).toEqual({ x: 6, z: 5 }); // stuck behind it
    expect(sim.fire("gas", 9, { x: 12, z: 5 }).some((e) => e.monster?.id === "g")).toBe(false);
    expect(sim.monsterAt({ x: 5, z: 5 })).toBeUndefined();
    const miss = sim.step({ turn: 10, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 }, party: hero, attack: { x: 5, z: 5 } });
    expect(miss.some((e) => e.combat?.by === "party")).toBe(false);
    expect(sim.monsterState("g")!.hp).toBe(8);
    const evs = sim.fire("r", 11, { x: 4, z: 5 });
    expect(released(evs)[0]!.released).toEqual({ id: "g", x: 5, z: 5, from: "inert" });
    expect(sim.monsterAt({ x: 5, z: 5 })).toBe("g");
    const hit = sim.step({ turn: 12, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 }, party: hero, attack: { x: 5, z: 5 } });
    expect(hit.some((e) => e.monster?.id === "g")).toBe(true);
  });

  it("destroying a destructible egg linked to it releases it into the egg's now-open cell", () => {
    const level = corridor([crate("egg", 6, 5), monster("g", 6, 5, { dormant: "absent" })], [link("egg", "g")]);
    const sim = createSimulator(level, makeRng(1));
    const evs = sim.damageFurniture("egg", 5, 1, at);
    const destroyed = evs.findIndex((e) => e.furniture?.destroyed);
    const rel = evs.findIndex((e) => e.released);
    expect(destroyed).toBeGreaterThanOrEqual(0);
    expect(rel).toBeGreaterThan(destroyed);
    expect(evs[rel]).toMatchObject({ sourceId: "egg", released: { id: "g", x: 6, z: 5, from: "absent" } });
  });

  it("an occupied placed cell picks the nearest free one (N, E, S, W)", () => {
    const level = corridor([monster("s", 6, 5, { behaviour: "static" }), monster("g", 6, 5, { dormant: "absent" }), trap("r", "receiver", 12, 12)], [link("r", "g")]);
    const sim = createSimulator(level, makeRng(1));
    expect(released(sim.fire("r", 1, at))[0]!.released).toEqual({ id: "g", x: 7, z: 5, from: "absent" });
  });

  it("occupantAt counts an inert dormant monster (it blocks) but not an absent one; monsterAt counts neither", () => {
    const level = corridor([monster("a", 6, 5, { dormant: "absent" }), monster("i", 8, 5, { dormant: "inert" }), monster("w", 10, 5, { behaviour: "static" })]);
    const sim = createSimulator(level, makeRng(1));
    expect(sim.occupantAt({ x: 6, z: 5 })).toBeUndefined();
    expect(sim.occupantAt({ x: 8, z: 5 })).toBe("i");
    expect(sim.monsterAt({ x: 8, z: 5 })).toBeUndefined();
    expect(sim.occupantAt({ x: 10, z: 5 })).toBe("w");
  });

  it("released next to the party, it can't attack on the turn it appears", () => {
    // The plate at (3,5) releases an inert goblin standing right beside it.
    const level = corridor([monster("g", 4, 5, { dormant: "inert" }), trap("p", "pressurePlate", 3, 5, { hidden: false })], [link("p", "g")]);
    const sim = createSimulator(level, makeRng(1));
    const evs = sim.step({ turn: 1, player: { x: 3, z: 5 }, prev: at, party: hero });
    expect(released(evs)).toHaveLength(1);
    expect(evs.some((e) => e.sourceId === "g")).toBe(false);
    // Next turn it acts normally.
    const next = sim.step({ turn: 2, player: { x: 3, z: 5 }, prev: { x: 3, z: 5 }, party: hero });
    expect(next.some((e) => e.sourceId === "g")).toBe(true);
  });

  it("released on a neighbouring cell, that cell becomes its home (it doesn't walk back)", () => {
    const level = corridor([
      monster("s", 6, 5, { behaviour: "static" }), monster("g", 6, 5, { dormant: "absent", behaviour: "guard" }), trap("r", "receiver", 12, 12),
    ], [link("r", "g")]);
    const sim = createSimulator(level, makeRng(1));
    sim.fire("r", 1, { x: 12, z: 12 });
    expect(pos(sim, "g")).toEqual({ x: 7, z: 5 });
    const raw = decode(sim.snapshot()) as { brains: Map<string, { home: CellRef }> };
    expect(raw.brains.get("g")!.home).toEqual({ x: 7, z: 5 });
  });

  it("with no room it stays dormant and a later link retries; once out, another link does nothing", () => {
    // A one-cell pocket at (6,7) held by a static goblin; the needle kills it.
    const level = levelWith([
      monster("s", 6, 7, { behaviour: "static", hitDice: "1" }), monster("g", 6, 7, { dormant: "absent" }),
      trap("gas", "needle", 6, 7, { damage: "9", saveVs: "none", lethal: false, hidden: false }), trap("r", "receiver", 12, 12),
    ], [link("r", "g")]);
    dig(level, [[6, 7], [2, 5]]);
    const sim = createSimulator(level, makeRng(1));
    const first = sim.fire("r", 1, at);
    expect(released(first)).toEqual([]);
    expect(first.find((e) => e.kind === "message")!.text).toBe("The goblin stirs but has no room to come out");
    expect(sim.monsterState("g")!.dormant).toBe(true);
    sim.fire("gas", 2, at);
    expect(sim.monsterState("s")!.dead).toBe(true);
    expect(released(sim.fire("r", 3, at))[0]!.released).toEqual({ id: "g", x: 6, z: 7, from: "absent" });
    expect(sim.fire("r", 4, at).some((e) => e.kind === "message" || e.released)).toBe(false);
  });

  it("dormant survives a snapshot round trip; an older snapshot without it uses the authored value", () => {
    const mk = () => corridor([monster("a", 6, 5, { dormant: "absent" }), monster("b", 8, 5, { dormant: "inert" }), trap("r", "receiver", 12, 12)], [link("r", "a")]);
    const sim = createSimulator(mk(), makeRng(1));
    sim.fire("r", 1, at);
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    const back = createSimulator(mk(), makeRng(2), [], { from: json });
    expect(back.monsterState("a")!.dormant).toBe(false);
    expect(back.monsterState("b")!.dormant).toBe(true);
    const raw = decode(sim.snapshot()) as { monsters: Map<string, Record<string, unknown>> };
    for (const m of raw.monsters.values()) delete m.dormant;
    const old = createSimulator(mk(), makeRng(2), [], { from: JSON.parse(JSON.stringify(encode(raw))) });
    expect(old.monsterState("a")!.dormant).toBe(true);
    expect(old.monsterState("b")!.dormant).toBe(true);
    raw.monsters.get("a")!.dormant = "yes";
    expect(() => createSimulator(mk(), makeRng(2), [], { from: JSON.parse(JSON.stringify(encode(raw))) })).toThrow(/wrong type|dormant/);
  });

  it("a snapshot holding a removed trap's state restores, with or without ignoreIds", () => {
    const base = [monster("a", 6, 5, { dormant: "absent" })];
    const timer = trap("old", "timer", 12, 12, { delay: 5 });
    const sim = createSimulator(corridor([...base, timer]), makeRng(1));
    sim.step({ turn: 1, player: at, prev: at });
    const raw = decode(sim.snapshot()) as { pending: { id: string }[] };
    expect(raw.pending.some((p) => p.id === "old")).toBe(true);
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    const plain = createSimulator(corridor(base), makeRng(1), [], { from: json });
    expect(plain.stateOf("old")).toBeUndefined();
    expect(plain.monsterState("a")!.dormant).toBe(true);
    const back = createSimulator(corridor(base), makeRng(1), [], { from: json, ignoreIds: new Set(["old"]) });
    expect(back.stateOf("old")).toBeUndefined();
    expect(back.monsterState("a")!.dormant).toBe(true);
  });
});

describe("thrown potions (poison and charm)", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "20", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase", ...props } });
  /** A straight east–west corridor along z = 5, x = 1..14. */
  const corridor = (objects: PlacedObject[], links: Link[] = []) => {
    const level = levelWith(objects, links);
    dig(level, Array.from({ length: 14 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  const hero: Combatant = { ac: 30, attackBonus: 30, damage: "4", down: false };
  const at = { x: 2, z: 5 };
  const stay = (sim: Simulator, from: number, turns: number, player: CellRef = at, extra: Partial<TurnInput> = {}) =>
    Array.from({ length: turns }, (_, i) => sim.step({ turn: from + i, player, prev: player, party: hero, ...extra }));
  const pos = (sim: Simulator, id: string) => ({ x: sim.monsterState(id)!.x, z: sim.monsterState(id)!.z });

  it("poison: 1d4 on impact (sim rng), then poisoned 3; the monster turns hostile and engages", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { hostile: false })]), makeRng(4));
    const evs = sim.throwAt("g", "poison", 1, at);
    const hit = evs.find((e) => e.kind === "monster")!;
    expect(hit.monster!.amount).toBeGreaterThanOrEqual(1);
    expect(hit.monster!.amount).toBeLessThanOrEqual(4);
    expect(hit.fx).toEqual({ preset: "poison", cells: [{ x: 3, z: 5 }] });
    expect(hit.text).toMatch(/^The goblin is splashed with poison for \d \(\d+\/20 HP\)$/);
    expect(evs.find((e) => e.poison)).toMatchObject({ kind: "effect", poison: { id: "g", turns: 3 }, text: "The goblin is poisoned!" });
    expect(evs.find((e) => e.kind === "engage")).toMatchObject({ engage: { id: "g", engaged: true } });
    expect(sim.monsterState("g")).toMatchObject({ poisoned: 3, hostile: true, engaged: true });
    expect(evs.some((e) => e.combat)).toBe(false); // no to-hit roll
  });

  it("each tick costs 1 HP on 3 of its own turns, then stops; a slow monster still ticks every step", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { speed: 2, behaviour: "static" })]), makeRng(1));
    sim.throwAt("g", "poison", 1, at);
    const hp0 = sim.monsterState("g")!.hp;
    const ticks = stay(sim, 2, 5).map((t) => t.filter((e) => e.poison && e.kind === "monster"));
    expect(ticks.map((t) => t.length)).toEqual([1, 1, 1, 0, 0]);
    expect(ticks[0]![0]).toMatchObject({ monster: { id: "g", amount: 1, hp: hp0 - 1 }, poison: { id: "g", turns: 2 }, fx: { preset: "poison" } });
    expect(ticks[0]![0]!.text).toMatch(/^The goblin suffers the poison for 1/);
    expect(sim.monsterState("g")).toMatchObject({ hp: hp0 - 3, poisoned: 0 });
  });

  it("a rethrow resets the count to 3 and doesn't stack", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "static" })]), makeRng(1));
    sim.throwAt("g", "poison", 1, at);
    stay(sim, 2, 2);
    expect(sim.monsterState("g")!.poisoned).toBe(1);
    const evs = sim.throwAt("g", "poison", 4, at);
    expect(evs.find((e) => e.poison)!.text).toBe("The goblin is poisoned afresh!");
    expect(sim.monsterState("g")!.poisoned).toBe(3);
  });

  it("a kill by impact or by tick goes through death (deathChannel) and clears the status", () => {
    const rx = trap("rx", "receiver", 1, 1, { channel: "dead" });
    const sim = createSimulator(corridor([monster("g", 3, 5, { hitDice: "1", deathChannel: "dead" }), rx]), makeRng(1));
    const evs = sim.throwAt("g", "poison", 1, at);
    expect(evs.find((e) => e.kind === "monster")!.monster!.dead).toBe(true);
    expect(evs.find((e) => e.kind === "broadcast")?.channel).toBe("dead");
    expect(evs.some((e) => e.poison)).toBe(false);
    expect(sim.monsterState("g")).toMatchObject({ dead: true, poisoned: 0 });

    const sim2 = createSimulator(corridor([monster("g", 3, 5, { behaviour: "static", deathChannel: "dead" }), rx]), makeRng(1));
    sim2.throwAt("g", "poison", 1, at);
    sim2.patchMonster("g", { hp: 1 });
    const tick = sim2.step({ turn: 2, player: at, prev: at });
    expect(tick.find((e) => e.kind === "monster")!.monster!.dead).toBe(true);
    expect(tick.find((e) => e.kind === "broadcast")?.channel).toBe("dead");
    expect(sim2.monsterState("g")).toMatchObject({ dead: true, poisoned: 0 });
  });

  it("ignores stale Weak to and Resists props", () => {
    const roll = (props: Record<string, unknown>) => {
      const sim = createSimulator(corridor([monster("g", 3, 5, props)]), makeRng(8));
      return sim.throwAt("g", "poison", 1, at).find((e) => e.kind === "monster")!.monster!.amount;
    };
    const plain = roll({});
    expect(roll({ weakTo: "poison" })).toBe(plain);
    expect(roll({ resists: "poison" })).toBe(plain);
  });

  it("charm: not hostile, disengaged (an engage false event), never attacks when adjacent", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5)]), makeRng(2));
    stay(sim, 1, 1);
    expect(sim.monsterState("g")!.engaged).toBe(true);
    const evs = sim.throwAt("g", "charm", 2, at);
    expect(evs.find((e) => e.kind === "engage")).toMatchObject({ engage: { id: "g", engaged: false } });
    expect(evs.find((e) => e.charm)).toMatchObject({ kind: "effect", charm: { id: "g" }, fx: { preset: "charm", cells: [{ x: 3, z: 5 }] }, text: "The goblin falls in love with you!" });
    expect(sim.monsterState("g")).toMatchObject({ charmed: true, hostile: false, engaged: false });
    const later = stay(sim, 3, 6).flat();
    expect(later.some((e) => e.combat || e.kind === "damage" || e.kind === "engage" || e.kind === "alert")).toBe(false);
    expect(pos(sim, "g")).toEqual({ x: 3, z: 5 });
  });

  it("charmed: follows the party past its leash and stops beside it, whatever its behaviour; a static one stays put", () => {
    for (const behaviour of ["chase", "guard", "wander"]) {
      const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour, leash: 1 })]), makeRng(3));
      sim.throwAt("g", "charm", 1, at);
      const far = { x: 12, z: 5 };
      stay(sim, 2, 15, far);
      expect(pos(sim, "g"), behaviour).toEqual({ x: 11, z: 5 });
    }
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "static" })]), makeRng(3));
    sim.throwAt("g", "charm", 1, at);
    stay(sim, 2, 5, { x: 9, z: 5 });
    expect(pos(sim, "g")).toEqual({ x: 3, z: 5 });
  });

  it("charmed: no furniture smashing on the way (an uncharmed smasher would)", () => {
    const run = (charm: boolean) => {
      const crate: PlacedObject = { id: "crate", kind: "decoration", x: 6, z: 5, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 1 } };
      const level = corridor([monster("g", 9, 5, { smashesFurniture: true }), crate]);
      const sim = createSimulator(level, makeRng(3));
      const walkable = (x: number, z: number) => !level.cells.solid[z * level.width + x] && !(x === 6 && z === 5 && !sim.furnitureState("crate")?.destroyed);
      if (charm) sim.throwAt("g", "charm", 1, { x: 10, z: 5 });
      const evs = stay(sim, 2, 6, at, { walkable }).flat();
      return { evs, sim };
    };
    expect(run(false).sim.furnitureState("crate")!.destroyed).toBe(true);
    const { evs, sim } = run(true);
    expect(evs.some((e) => e.furniture)).toBe(false);
    expect(sim.furnitureState("crate")!.destroyed).toBe(false);
    expect(pos(sim, "g")).toEqual({ x: 7, z: 5 });
  });

  it("a party attack breaks the charm: hostile and engaged again", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5)]), makeRng(2));
    sim.throwAt("g", "charm", 1, at);
    sim.step({ turn: 2, player: at, prev: at, party: hero, attack: { x: 3, z: 5 } });
    expect(sim.monsterState("g")).toMatchObject({ charmed: false, hostile: true, engaged: true });
  });

  it("poison on a charmed monster hurts it but leaves the charm", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5)]), makeRng(2));
    sim.throwAt("g", "charm", 1, at);
    const evs = sim.throwAt("g", "poison", 2, at);
    expect(evs.some((e) => e.kind === "engage")).toBe(false);
    expect(sim.monsterState("g")).toMatchObject({ charmed: true, hostile: false, engaged: false, poisoned: 3 });
    stay(sim, 3, 3);
    expect(sim.monsterState("g")).toMatchObject({ charmed: true, poisoned: 0 });
  });

  it("dormant or dead monsters are refused", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { dormant: "inert" }), monster("d", 5, 5)]), makeRng(2));
    expect(() => sim.throwAt("g", "charm", 1, at)).toThrow(/dormant/);
    sim.patchMonster("d", { dead: true });
    expect(() => sim.throwAt("d", "poison", 1, at)).toThrow(/dead/);
    expect(() => sim.throwAt("nobody", "poison", 1, at)).toThrow(/No monster/);
  });

  it("swapWithParty moves a charmed monster to the party's cell and sets off a who: monster plate there", () => {
    const plate = trap("plate", "pressurePlate", 2, 5, { who: "monster", rearm: "always" });
    const sim = createSimulator(corridor([monster("g", 3, 5), plate]), makeRng(2));
    expect(() => sim.swapWithParty("g", at, 1)).toThrow(/isn't charmed/);
    sim.throwAt("g", "charm", 1, at);
    const evs = sim.swapWithParty("g", at, 1);
    expect(evs[0]).toMatchObject({ kind: "move", move: { id: "g", from: { x: 3, z: 5 }, to: { x: 2, z: 5 } } });
    expect(evs.some((e) => e.kind === "trigger" && e.sourceId === "plate")).toBe(true);
    expect(pos(sim, "g")).toEqual({ x: 2, z: 5 });
    // The party now stands on the monster's old cell; it stays beside them.
    stay(sim, 2, 2, { x: 3, z: 5 });
    expect(pos(sim, "g")).toEqual({ x: 2, z: 5 });
  });

  it("a snapshot round trip keeps poisoned and charmed; an older one without them restores 0 / false", () => {
    const level = () => corridor([monster("g", 3, 5, { behaviour: "static" })]);
    const sim = createSimulator(level(), makeRng(2));
    sim.throwAt("g", "charm", 1, at);
    sim.throwAt("g", "poison", 1, at);
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    expect(createSimulator(level(), makeRng(2), [], { from: json }).monsterState("g")).toMatchObject({ charmed: true, poisoned: 3 });
    const raw = decode(sim.snapshot()) as { monsters: Map<string, Record<string, unknown>> };
    delete raw.monsters.get("g")!.charmed;
    delete raw.monsters.get("g")!.poisoned;
    const old = createSimulator(level(), makeRng(2), [], { from: JSON.parse(JSON.stringify(encode(raw))) });
    expect(old.monsterState("g")).toMatchObject({ charmed: false, poisoned: 0 });
    raw.monsters.get("g")!.charmed = "yes";
    expect(() => createSimulator(level(), makeRng(2), [], { from: JSON.parse(JSON.stringify(encode(raw))) })).toThrow();
  });

  it("patchMonster sets charmed (peaceful, disengaged) and poisoned; engaged on a charmed monster is refused", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5)]), makeRng(2));
    stay(sim, 1, 1);
    expect(sim.patchMonster("g", { charmed: true })).toMatchObject({ charmed: true, hostile: false, engaged: false });
    expect(() => sim.patchMonster("g", { engaged: true })).toThrow(/charmed/);
    expect(() => sim.patchMonster("g", { charmed: true, hostile: true })).toThrow(/charmed/);
    expect(() => sim.patchMonster("g", { charmed: "yes" as never })).toThrow(/charmed/);
    expect(sim.patchMonster("g", { poisoned: 2 })).toMatchObject({ poisoned: 2 });
    expect(() => sim.patchMonster("g", { poisoned: -1 })).toThrow(/poisoned/);
    expect(sim.patchMonster("g", { hostile: true })).toMatchObject({ charmed: false, hostile: true });
    expect(sim.patchMonster("g", { charmed: true, dead: true })).toMatchObject({ charmed: false, poisoned: 0, dead: true });
  });

  it("same seed, same rolls", () => {
    const run = () => {
      const sim = createSimulator(corridor([monster("g", 3, 5)]), makeRng(11));
      const out = [sim.throwAt("g", "poison", 1, at)];
      out.push(...stay(sim, 2, 4));
      return out;
    };
    expect(run()).toEqual(run());
  });
});

describe("per-link trigger events", () => {
  let n = 0;
  /** A link carrying an explicit event (levelWith leaves it as it is). */
  const on = (from: string, to: string, event: Link["event"], action: Link["action"] = "activate"): Link => ({ id: `pl${n++}`, from, to, action, event });
  const doorOps = (evs: SimEvent[]) => evs.filter((e) => e.door).map((e) => e.door!.op);
  const triggerEvents = (evs: SimEvent[], id: string) => evs.filter((e) => e.kind === "trigger" && e.sourceId === id).map((e) => e.event);
  /** Party walks on to the plate at (5, 5) and off again, `visits` times (two turns each, from turn 1). */
  const visits = (sim: Simulator, count: number) => {
    const out: SimEvent[][] = [];
    for (let i = 0; i < count; i++) out.push(...walk(sim, [[4, 5], [5, 5], [6, 5]], 1 + 3 * i));
    return out;
  };
  const plateLevel = (plate: Record<string, unknown>, links: Link[], extra: PlacedObject[] = []) =>
    levelWith([trap("p", "pressurePlate", 5, 5, plate), trap("door", "door", 9, 9), ...extra], links);

  describe("plate wiring", () => {
    it("enter: open plus leave: close opens on stepping on and closes on stepping off", () => {
      const sim = createSimulator(plateLevel({}, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]), makeRng(1));
      const turns = visits(sim, 1);
      expect(turns.map(doorOps)).toEqual([[], ["open"], ["close"]]);
      expect(triggerEvents(turns[1]!, "p")).toEqual(["enter"]);
      expect(triggerEvents(turns[2]!, "p")).toEqual(["leave"]);
      expect(turns[2]!.find((e) => e.kind === "trigger")!.text).toContain("(released)");
      expect(sim.stateOf("p")!.activations).toBe(1);
    });
    it("any: toggle toggles on both", () => {
      const sim = createSimulator(plateLevel({}, [on("p", "door", "any", "toggle")]), makeRng(1));
      expect(visits(sim, 1).map(doorOps)).toEqual([[], ["toggle"], ["toggle"]]);
    });
    it("a migrated enter-only plate does nothing on leave", () => {
      const sim = createSimulator(plateLevel({}, [link("p", "door", "open")]), makeRng(1));
      const turns = visits(sim, 1);
      expect(turns.map(doorOps)).toEqual([[], ["open"], []]);
      expect(triggerEvents(turns[2]!, "p")).toEqual([]);
      expect(sim.stateOf("p")!.activations).toBe(1);
    });
    it("a leave-only plate with Fire once fires on the first leave only", () => {
      const sim = createSimulator(plateLevel({ rearm: "once" }, [on("p", "door", "leave", "close")]), makeRng(1));
      const turns = visits(sim, 2);
      expect(turns.map(doorOps)).toEqual([[], [], ["close"], [], [], []]);
      expect(turns.map((t) => triggerEvents(t, "p"))).toEqual([[], [], ["leave"], [], [], []]);
    });
  });

  describe("counting and release", () => {
    it("a Fire once plate with enter and leave links: enter, leave, then nothing on the next visit", () => {
      const sim = createSimulator(plateLevel({ rearm: "once" }, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]), makeRng(1));
      expect(visits(sim, 2).map(doorOps)).toEqual([[], ["open"], ["close"], [], [], []]);
    });
    it("Max activations 1 blocks the second enter, and that visit's leave doesn't fire (not held)", () => {
      const sim = createSimulator(plateLevel({ maxActivations: 1 }, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]), makeRng(1));
      expect(visits(sim, 2).map(doorOps)).toEqual([[], ["open"], ["close"], [], [], []]);
      expect(sim.stateOf("p")).toMatchObject({ activations: 1, held: false });
    });
    it("a link that disables the plate on enter doesn't stop its leave; disarming does", () => {
      const sim = createSimulator(plateLevel({}, [on("p", "door", "enter", "open"), on("p", "p", "enter", "disable"), on("p", "door", "leave", "close")]), makeRng(1));
      const turns = visits(sim, 1);
      expect(sim.stateOf("p")!.enabled).toBe(false);
      expect(turns.map(doorOps)).toEqual([[], ["open"], ["close"]]);
      const armed = createSimulator(plateLevel({}, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]), makeRng(1));
      const [, onto] = walk(armed, [[4, 5], [5, 5]]);
      expect(doorOps(onto!)).toEqual(["open"]);
      armed.patchState("p", { disarmed: true });
      expect(doorOps(armed.step({ turn: 3, player: { x: 6, z: 5 }, prev: { x: 5, z: 5 } }))).toEqual([]);
    });
    it("a hidden plate is revealed by its enter only", () => {
      const sim = createSimulator(plateLevel({ hidden: true }, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]), makeRng(1));
      const turns = visits(sim, 1);
      expect(turns[1]!.some((e) => e.detected?.id === "p")).toBe(true);
      expect(turns[2]!.some((e) => e.detected)).toBe(false);
      expect(sim.stateOf("p")!.revealed).toBe(true);
    });
  });

  describe("order and occupants", () => {
    it("the party leaves as pushed furniture lands: leave, then enter, and the plate ends held", () => {
      const sim = createSimulator(plateLevel({ who: "any" }, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]), makeRng(1));
      walk(sim, [[4, 5], [5, 5]]);
      const evs = sim.step({ turn: 3, player: { x: 6, z: 5 }, prev: { x: 5, z: 5 }, movers: [{ id: "crate", at: { x: 5, z: 5 }, prev: { x: 5, z: 4 } }] });
      expect(triggerEvents(evs, "p")).toEqual(["leave", "enter"]);
      expect(doorOps(evs)).toEqual(["close", "open"]);
      expect(sim.stateOf("p")!.held).toBe(true);
    });
    it("monsters (who = monster) fire enter and leave links", () => {
      const level = levelWith([
        trap("p", "pressurePlate", 6, 5, { who: "monster" }), trap("door", "door", 9, 9),
        { id: "g", kind: "monster", x: 8, z: 5, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase" } },
      ], [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]);
      dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
      const sim = createSimulator(level, makeRng(1));
      const ops = Array.from({ length: 4 }, (_, i) => doorOps(sim.step({ turn: i + 1, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 } }))).flat();
      expect(ops).toEqual(["open", "close"]);
    });
  });

  it("Delay queues both the enter and the leave firing, each with its event", () => {
    const sim = createSimulator(plateLevel({ delay: 2 }, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]), makeRng(1));
    const turns = [...visits(sim, 1), ...walk(sim, [[6, 5], [6, 5]], 4)];
    expect(turns.map(doorOps)).toEqual([[], [], [], ["open"], ["close"]]);
  });

  describe("levers", () => {
    /** Pull the lever at (1, 1) on turn t (the party stands on its cell). */
    const pull = (sim: Simulator, t: number) => sim.step({ turn: t, player: { x: 1, z: 1 }, prev: { x: 1, z: 1 }, interact: { x: 1, z: 0 } });
    const leverLevel = (props: Record<string, unknown>, links: Link[]) => levelWith([trap("lv", "lever", 1, 1, props), trap("door", "door", 9, 9)], links);
    it("on: open plus off: close", () => {
      const sim = createSimulator(leverLevel({}, [on("lv", "door", "on", "open"), on("lv", "door", "off", "close")]), makeRng(1));
      const turns = [1, 2, 3].map((t) => pull(sim, t));
      expect(turns.map(doorOps)).toEqual([["open"], ["close"], ["open"]]);
      expect(turns.map((t) => triggerEvents(t, "lv"))).toEqual([["on"], ["off"], ["on"]]);
    });
    it("a migrated lever (any links) fires on every flip", () => {
      const sim = createSimulator(leverLevel({}, [link("lv", "door", "toggle")]), makeRng(1));
      expect([1, 2, 3].map((t) => doorOps(pull(sim, t)))).toEqual([["toggle"], ["toggle"], ["toggle"]]);
    });
    it("a lever that starts on: the first flip is off and fires", () => {
      const sim = createSimulator(leverLevel({ startsOn: true }, [on("lv", "door", "on", "open"), on("lv", "door", "off", "close")]), makeRng(1));
      expect([1, 2].map((t) => doorOps(pull(sim, t)))).toEqual([["close"], ["open"]]);
      expect(sim.stateOf("lv")!.on).toBe(true);
    });
    it("an off-only lever counts its off flips: with Max activations 1 it flips on freely, off once, then stays on", () => {
      const sim = createSimulator(leverLevel({ maxActivations: 1 }, [on("lv", "door", "off", "close")]), makeRng(1));
      const turns = [1, 2, 3, 4].map((t) => pull(sim, t));
      expect(turns.map((t) => triggerEvents(t, "lv"))).toEqual([["on"], ["off"], ["on"], []]);
      expect(turns.map(doorOps)).toEqual([[], ["close"], [], []]);
      expect(sim.stateOf("lv")).toMatchObject({ on: true, activations: 1 });
    });
    it("an activate link into a lever flips it and reports on / off", () => {
      const level = levelWith([trap("btn", "wallButton", 3, 3), trap("lv", "lever", 1, 1), trap("door", "door", 9, 9)],
        [on("btn", "lv", "any"), on("lv", "door", "on", "open"), on("lv", "door", "off", "close")]);
      const sim = createSimulator(level, makeRng(1));
      const press = (t: number) => sim.step({ turn: t, player: { x: 3, z: 3 }, prev: { x: 3, z: 3 }, interact: { x: 3, z: 2 } });
      const turns = [1, 2].map(press);
      expect(turns.map((t) => triggerEvents(t, "lv"))).toEqual([["on"], ["off"]]);
      expect(turns.map(doorOps)).toEqual([["open"], ["close"]]);
    });
  });

  it("a plate with a legacy interact link fires it on interact, not on enter", () => {
    const sim = createSimulator(plateLevel({ rearm: "once" }, [on("p", "door", "interact", "open")]), makeRng(1));
    const [, onto] = walk(sim, [[4, 5], [5, 5]]);
    expect(doorOps(onto!)).toEqual([]);
    expect(sim.stateOf("p")!.spent).toBe(false); // the unlistened enter doesn't spend it
    const evs = sim.step({ turn: 3, player: { x: 5, z: 5 }, prev: { x: 5, z: 5 }, interact: { x: 5, z: 4 } });
    expect(doorOps(evs)).toEqual(["open"]);
    expect(triggerEvents(evs, "p")).toEqual(["interact"]);
  });

  it("a migrated leave tripwire: enter doesn't spend it, leave fires", () => {
    const level = levelWith([trap("w", "tripwire", 5, 5, { event: "leave" }), trap("door", "door", 9, 9)], [link("w", "door", "open")]);
    expect(level.links[0]!.event).toBe("leave");
    const sim = createSimulator(level, makeRng(1));
    expect(walk(sim, [[4, 5], [5, 5], [6, 5]]).map(doorOps)).toEqual([[], [], ["open"]]);
  });

  describe("snapshots", () => {
    const delayed = () => {
      const level = plateLevel({ delay: 2 }, [on("p", "door", "enter", "open"), on("p", "door", "leave", "close")]);
      dig(level, [[4, 5], [5, 5], [6, 5]]);
      return level;
    };
    it("a queued firing keeps its event through a snapshot", () => {
      const sim = createSimulator(delayed(), makeRng(1));
      walk(sim, [[4, 5], [5, 5], [6, 5]]);
      const raw = decode(sim.snapshot()) as { pending: { event?: string }[] };
      expect(raw.pending.map((p) => p.event)).toEqual(["enter", "leave"]);
      const back = createSimulator(delayed(), makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())) });
      expect(doorOps(back.step({ turn: 4, player: { x: 6, z: 5 }, prev: { x: 6, z: 5 } }))).toEqual(["open"]);
      expect(doorOps(back.step({ turn: 5, player: { x: 6, z: 5 }, prev: { x: 6, z: 5 } }))).toEqual(["close"]);
    });
    it("an old queued firing without an event fires as its source's main event", () => {
      const sim = createSimulator(delayed(), makeRng(1));
      walk(sim, [[4, 5], [5, 5]]);
      const raw = decode(sim.snapshot()) as { pending: { event?: string }[] };
      for (const p of raw.pending) delete p.event;
      const back = createSimulator(delayed(), makeRng(1), [], { from: JSON.parse(JSON.stringify(encode(raw))) });
      expect(doorOps(back.step({ turn: 4, player: { x: 5, z: 5 }, prev: { x: 5, z: 5 } }))).toEqual(["open"]);
    });
    it("a pending event that isn't one throws a bad pending entry", () => {
      const sim = createSimulator(delayed(), makeRng(1));
      walk(sim, [[4, 5], [5, 5]]);
      const raw = decode(sim.snapshot()) as { pending: { event?: string }[] };
      raw.pending[0]!.event = "jump";
      expect(() => createSimulator(delayed(), makeRng(1), [], { from: encode(raw) })).toThrow(/bad pending entry/);
      raw.pending[0]!.event = "any";
      expect(() => createSimulator(delayed(), makeRng(1), [], { from: encode(raw) })).toThrow(/bad pending entry/);
    });
    it("held round-trips; an older snapshot without it loads held: false", () => {
      const sim = createSimulator(delayed(), makeRng(1));
      walk(sim, [[4, 5], [5, 5]]);
      expect(sim.stateOf("p")!.held).toBe(true);
      expect(createSimulator(delayed(), makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())) }).stateOf("p")!.held).toBe(true);
      const raw = decode(sim.snapshot()) as { state: Map<string, Record<string, unknown>> };
      delete raw.state.get("p")!.held;
      const old = createSimulator(delayed(), makeRng(1), [], { from: JSON.parse(JSON.stringify(encode(raw))) });
      expect(old.stateOf("p")!.held).toBe(false);
      // So stepping off fires no leave link (only the queued enter, two turns after it went off).
      const after = [old.step({ turn: 3, player: { x: 6, z: 5 }, prev: { x: 5, z: 5 } }), ...[4, 5, 6].map((t) => old.step({ turn: t, player: { x: 6, z: 5 }, prev: { x: 6, z: 5 } }))];
      expect(after.map(doorOps)).toEqual([[], ["open"], [], []]);
    });
  });
});

describe("logic gates", () => {
  let n = 0;
  /** A link carrying an explicit event (levelWith leaves it as it is). */
  const ln = (from: string, to: string, event: Link["event"] = "any", action: Link["action"] = "activate"): Link => ({ id: `gl${n++}`, from, to, action, event });
  /** A gate's output links into door "door": on opens, off closes. */
  const toDoor = (gate: string) => [ln(gate, "door", "on", "open"), ln(gate, "door", "off", "close")];
  const doorOps = (evs: SimEvent[]) => evs.filter((e) => e.door).map((e) => e.door!.op);
  const gateEvents = (evs: SimEvent[], id = "g") => evs.filter((e) => e.kind === "trigger" && e.sourceId === id).map((e) => e.event);
  const door = () => trap("door", "door", 9, 9);
  const at = (x: number, z: number) => ({ x, z });
  const stay = (sim: Simulator, turn: number, cell = at(1, 1)) => sim.step({ turn, player: cell, prev: cell });
  const crate = (turn: number, sim: Simulator, from: CellRef, to: CellRef, player = at(1, 1)) =>
    sim.step({ turn, player, prev: player, movers: [{ id: "crate", at: to, prev: from }] });

  it("AND of two plates: on only while both are held, off when either is left; links carry on/off", () => {
    const level = levelWith([trap("a", "pressurePlate", 5, 5), trap("b", "pressurePlate", 7, 5), trap("g", "gateAnd", 0, 0), door()],
      [ln("a", "g"), ln("b", "g"), ...toDoor("g")]);
    const sim = createSimulator(level, makeRng(1));
    const t1 = sim.step({ turn: 1, player: at(5, 5), prev: at(4, 5) }); // party onto A
    expect(gateEvents(t1)).toEqual([]);
    const t2 = crate(2, sim, at(8, 5), at(7, 5), at(5, 5)); // crate onto B
    expect(gateEvents(t2)).toEqual(["on"]);
    expect(doorOps(t2)).toEqual(["open"]);
    expect(sim.stateOf("g")!.on).toBe(true);
    const t3 = sim.step({ turn: 3, player: at(4, 5), prev: at(5, 5) }); // party off A
    expect(gateEvents(t3)).toEqual(["off"]);
    expect(doorOps(t3)).toEqual(["close"]);
    expect(sim.stateOf("g")!.on).toBe(false);
  });

  it("settles after all of a step's changes: no in-between flicker", () => {
    const build = (type: string) => {
      const level = levelWith([trap("a", "pressurePlate", 5, 5), trap("b", "pressurePlate", 7, 5), trap("g", type, 0, 0), door()],
        [ln("a", "g"), ln("b", "g"), ...toDoor("g")]);
      const sim = createSimulator(level, makeRng(1));
      sim.step({ turn: 1, player: at(5, 5), prev: at(4, 5) }); // A held
      // One step: the party leaves A while a crate enters B.
      return { sim, evs: sim.step({ turn: 2, player: at(4, 5), prev: at(5, 5), movers: [{ id: "crate", at: at(7, 5), prev: at(8, 5) }] }) };
    };
    const and = build("gateAnd");
    expect(gateEvents(and.evs)).toEqual([]);
    expect(and.sim.stateOf("g")!.on).toBe(false);
    const or = build("gateOr");
    expect(gateEvents(or.evs)).toEqual([]);
    expect(or.sim.stateOf("g")!.on).toBe(true);
    expect(or.sim.gateState("g")!.inputs).toEqual([{ from: "a", on: false }, { from: "b", on: true }]);
  });

  it("lever on AND NOT party on plate: gate into gate, one change per input change", () => {
    const level = levelWith([trap("lv", "lever", 1, 0), trap("p", "pressurePlate", 5, 5), trap("n", "gateNot", 0, 0), trap("g", "gateAnd", 0, 1), door()],
      [ln("lv", "g"), ln("p", "n"), ln("n", "g"), ...toDoor("g")]);
    const sim = createSimulator(level, makeRng(1));
    const t1 = stay(sim, 1);
    expect(gateEvents(t1, "n")).toEqual(["on"]); // NOT of an empty plate: on at the first step
    expect(gateEvents(t1)).toEqual([]); // the lever is off
    const t2 = sim.fire("lv", 2);
    expect(gateEvents(t2)).toEqual(["on"]);
    expect(doorOps(t2)).toEqual(["open"]);
    const t3 = sim.step({ turn: 3, player: at(5, 5), prev: at(4, 5) });
    expect(gateEvents(t3, "n")).toEqual(["off"]);
    expect(gateEvents(t3)).toEqual(["off"]);
    expect(doorOps(t3)).toEqual(["close"]);
    const t4 = sim.step({ turn: 4, player: at(4, 5), prev: at(5, 5) });
    expect([gateEvents(t4, "n"), gateEvents(t4)]).toEqual([["on"], ["on"]]);
  });

  it("a gate true at the start fires on at the first step, once per simulator (again after a restart)", () => {
    const level = levelWith([trap("p", "pressurePlate", 5, 5), trap("g", "gateNot", 0, 0), door()], [ln("p", "g"), ...toDoor("g")]);
    const sim = createSimulator(level, makeRng(1));
    const t1 = stay(sim, 1);
    expect(gateEvents(t1)).toEqual(["on"]);
    expect(doorOps(t1)).toEqual(["open"]);
    expect(gateEvents(stay(sim, 2))).toEqual([]); // a revisit reuses the simulator: no repeat
    expect(gateEvents(stay(createSimulator(level, makeRng(1)), 1))).toEqual(["on"]); // restart
  });

  it("OR with a Starts on lever fires on at the first step; a false gate fires nothing", () => {
    const or = createSimulator(levelWith([trap("lv", "lever", 1, 0, { startsOn: true }), trap("g", "gateOr", 0, 0), door()], [ln("lv", "g"), ...toDoor("g")]), makeRng(1));
    expect(gateEvents(stay(or, 1))).toEqual(["on"]);
    const off = createSimulator(levelWith([trap("lv", "lever", 1, 0), trap("g", "gateOr", 0, 0), door()], [ln("lv", "g"), ...toDoor("g")]), makeRng(1));
    expect(gateEvents(stay(off, 1))).toEqual([]);
  });

  it("AND and OR with no inputs never fire; a NOT with none stays inert", () => {
    for (const type of ["gateAnd", "gateOr", "gateNot"]) {
      const sim = createSimulator(levelWith([trap("g", type, 0, 0), door()], toDoor("g")), makeRng(1));
      expect([1, 2, 3].flatMap((t) => gateEvents(stay(sim, t))), type).toEqual([]);
    }
  });

  describe("pulse inputs", () => {
    /** AND of plate "p" (held by the party from turn 1) and wall button "btn", pressed at turn 2. */
    const pressed = (pulseTurns: number) => {
      const level = levelWith([trap("p", "pressurePlate", 5, 5), trap("btn", "wallButton", 3, 3), trap("g", "gateAnd", 0, 0, { pulseTurns }), door()],
        [ln("p", "g"), ln("btn", "g"), ...toDoor("g")]);
      const sim = createSimulator(level, makeRng(1));
      sim.step({ turn: 1, player: at(5, 5), prev: at(4, 5) });
      stay(sim, 2, at(5, 5));
      const press = sim.fire("btn", 2, at(5, 5));
      const later = [3, 4, 5, 6].map((t) => gateEvents(stay(sim, t, at(5, 5))));
      return { sim, press, later };
    };
    it("Pulse turns 1: on for the turn it fires, off the next", () => {
      const { press, later } = pressed(1);
      expect(gateEvents(press)).toEqual(["on"]);
      expect(later).toEqual([["off"], [], [], []]);
    });
    it("Pulse turns 3: off three turns later; the input shows until", () => {
      const { sim, press, later } = pressed(3);
      expect(gateEvents(press)).toEqual(["on"]);
      expect(later).toEqual([[], [], ["off"], []]);
      expect(sim.gateState("g")!.inputs).toEqual([{ from: "p", on: true }, { from: "btn", on: false }]);
    });
    it("Pulse turns 0: latched on for good", () => {
      const { sim, press, later } = pressed(0);
      expect(gateEvents(press)).toEqual(["on"]);
      expect(later).toEqual([[], [], [], []]);
      expect(sim.gateState("g")!.inputs[1]).toEqual({ from: "btn", on: true });
    });
    it("a pulse in progress reports until", () => {
      const level = levelWith([trap("btn", "wallButton", 3, 3), trap("g", "gateOr", 0, 0, { pulseTurns: 3 }), door()], [ln("btn", "g"), ...toDoor("g")]);
      const sim = createSimulator(level, makeRng(1));
      stay(sim, 1);
      sim.fire("btn", 1);
      expect(sim.gateState("g")).toEqual({ op: "or", inputs: [{ from: "btn", on: true, until: 3 }] });
    });

    it("a timer, a receiver (broadcast) and a monster's death channel pulse", () => {
      const timer = createSimulator(levelWith([trap("t", "timer", 3, 3, { delay: 2 }), trap("g", "gateOr", 0, 0), door()], [ln("t", "g"), ...toDoor("g")]), makeRng(1));
      expect([1, 2, 3, 4, 5].map((t) => gateEvents(stay(timer, t)))).toEqual([[], [], ["on"], ["off"], []]);

      const rxLevel = levelWith([trap("rx", "receiver", 3, 3, { channel: "go" }), trap("g", "gateOr", 0, 0), door(),
        { id: "m", kind: "monster", x: 6, z: 6, props: { type: "goblin", hitDice: "1", deathChannel: "go" } }], [ln("rx", "g"), ...toDoor("g")]);
      const rx = createSimulator(rxLevel, makeRng(1));
      stay(rx, 1);
      expect(gateEvents(rx.broadcast("go", 1))).toEqual(["on"]);
      expect(gateEvents(stay(rx, 2))).toEqual(["off"]);
      const killed = rx.throwAt("m", "poison", 3);
      expect(rx.monsterState("m")!.dead).toBe(true);
      expect(gateEvents(killed)).toEqual(["on"]);
    });
  });

  it("destroyed furniture stays on", () => {
    const urn: PlacedObject = { id: "urn", kind: "decoration", x: 3, z: 3, props: { type: "urn", destructible: true, hp: 1 } };
    const sim = createSimulator(levelWith([urn, trap("g", "gateOr", 0, 0), door()], [ln("urn", "g"), ...toDoor("g")]), makeRng(1));
    stay(sim, 1);
    expect(gateEvents(sim.damageFurniture("urn", 1, 2, at(1, 1)))).toEqual(["on"]);
    expect([3, 4, 5].flatMap((t) => gateEvents(stay(sim, t)))).toEqual([]);
    expect(sim.stateOf("g")!.on).toBe(true);
  });

  it("a source's Delay delays the input; a gate's Delay delays its links, which keep their event", () => {
    const delayed = createSimulator(levelWith([trap("p", "pressurePlate", 5, 5, { delay: 2 }), trap("g", "gateOr", 0, 0), door()], [ln("p", "g"), ...toDoor("g")]), makeRng(1));
    const turns = walk(delayed, [[4, 5], [5, 5], [5, 5], [5, 5]]);
    expect(turns.map((t) => gateEvents(t))).toEqual([[], [], [], ["on"]]);

    const slow2 = createSimulator(levelWith([trap("p", "pressurePlate", 5, 5), trap("g", "gateOr", 0, 0, { delay: 2 }), door()], [ln("p", "g"), ...toDoor("g")]), makeRng(1));
    const s2 = walk(slow2, [[4, 5], [5, 5], [4, 5], [4, 5], [4, 5], [4, 5]]);
    expect(s2.map((t) => gateEvents(t))).toEqual([[], ["on"], ["off"], [], [], []]);
    expect(s2.map(doorOps)).toEqual([[], [], [], ["open"], ["close"], []]);
  });

  it("a who = monster plate feeds a gate when a monster walks on (settled in the monster phase)", () => {
    const level = levelWith([trap("p", "pressurePlate", 6, 5, { who: "monster" }), trap("g", "gateOr", 0, 0), door(),
      { id: "m", kind: "monster", x: 8, z: 5, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase" } }],
    [ln("p", "g"), ...toDoor("g")]);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    const sim = createSimulator(level, makeRng(1));
    const turns = [1, 2, 3].map((t) => stay(sim, t, at(2, 5)));
    const onTurn = turns.findIndex((t) => gateEvents(t).includes("on"));
    expect(onTurn).toBeGreaterThanOrEqual(0);
    expect(turns[onTurn]!.some((e) => e.kind === "trigger" && e.sourceId === "p")).toBe(true);
    expect(doorOps(turns[onTurn]!)).toEqual(["open"]);
  });

  it("a plate whose only links go to gates still counts and releases, even a link saved with event leave", () => {
    const sim = createSimulator(levelWith([trap("p", "pressurePlate", 5, 5), trap("g", "gateOr", 0, 0), door()], [ln("p", "g", "leave", "close"), ...toDoor("g")]), makeRng(1));
    const turns = walk(sim, [[4, 5], [5, 5], [6, 5]]);
    expect(turns.map((t) => gateEvents(t))).toEqual([[], ["on"], ["off"]]);
    expect(turns.map((t) => gateEvents(t, "p"))).toEqual([[], ["enter"], ["leave"]]);
    expect(sim.stateOf("p")!.activations).toBe(1);
  });

  it("loops: a NOT wired into itself blinks once per turn; two gates in a ring don't hang", () => {
    const self = createSimulator(levelWith([trap("g", "gateNot", 0, 0), door()], [ln("g", "g"), ...toDoor("g")]), makeRng(1));
    expect([1, 2, 3, 4].map((t) => gateEvents(stay(self, t)))).toEqual([["on"], ["off"], ["on"], ["off"]]);
    const ring = createSimulator(levelWith([trap("a", "gateOr", 0, 0), trap("b", "gateNot", 0, 1)], [ln("a", "b"), ln("b", "a")]), makeRng(1));
    const evs = [1, 2, 3, 4, 5].map((t) => stay(ring, t));
    for (const t of evs) for (const id of ["a", "b"]) expect(gateEvents(t, id).length).toBeLessThanOrEqual(1);
    expect(evs.flat().length).toBeGreaterThan(0);
  });

  it("stepping onto a gate's cell does nothing; fire() only says it can't; patchState sets only on", () => {
    const sim = createSimulator(levelWith([trap("p", "pressurePlate", 5, 5), trap("g", "gateOr", 3, 3), door()], [ln("p", "g"), ...toDoor("g")]), makeRng(1));
    const onto = sim.step({ turn: 1, player: at(3, 3), prev: at(2, 3) });
    expect(onto).toEqual([]);
    const fired = sim.fire("g", 2);
    expect(fired).toEqual([{ kind: "message", sourceId: "g", text: "OR gate: gates follow their inputs (can't be fired)", turn: 2 }]);
    expect(sim.stateOf("g")!.on).toBe(false);
    expect(sim.patchState("g", { on: true })).toMatchObject({ on: true });
    expect(() => sim.patchState("g", { enabled: false })).toThrow(/only on/);
    expect(sim.gateState("p")).toBeUndefined();
  });

  describe("snapshots", () => {
    const pulseLevel = () => levelWith([trap("p", "pressurePlate", 5, 5), trap("btn", "wallButton", 3, 3), trap("g", "gateAnd", 0, 0, { pulseTurns: 3 }), door()],
      [ln("p", "g"), ln("btn", "g"), ...toDoor("g")]);
    const roundTrip = (sim: Simulator, level: Level, opts: { ignoreIds?: ReadonlySet<string> } = {}) =>
      createSimulator(level, makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())), ...opts });

    it("restores a gate mid-pulse and mid-loop (inputs, dirty, changedAt)", () => {
      const level = pulseLevel();
      const sim = createSimulator(level, makeRng(1));
      sim.step({ turn: 1, player: at(5, 5), prev: at(4, 5) });
      sim.fire("btn", 1, at(5, 5));
      const back = roundTrip(sim, level);
      expect(back.snapshot()).toEqual(sim.snapshot());
      expect(back.gateState("g")).toEqual(sim.gateState("g"));
      const next = (s: Simulator) => [2, 3, 4, 5].map((t) => gateEvents(stay(s, t, at(5, 5))));
      expect(next(back)).toEqual(next(sim));

      const loopLevel = levelWith([trap("g", "gateNot", 0, 0)], [ln("g", "g")]);
      const loop = createSimulator(loopLevel, makeRng(1));
      stay(loop, 1); // on, and dirty again (its own off waits for the next turn)
      const loopBack = roundTrip(loop, loopLevel);
      expect(gateEvents(stay(loopBack, 2))).toEqual(["off"]);
    });

    it("an older snapshot without gates restores them fresh: a true NOT fires on at the next step", () => {
      const before = levelWith([trap("p", "pressurePlate", 5, 5), door()], []);
      const old = createSimulator(before, makeRng(1));
      stay(old, 1);
      const raw = JSON.parse(JSON.stringify(old.snapshot())) as Record<string, unknown>;
      delete raw.gates;
      const after = levelWith([trap("p", "pressurePlate", 5, 5), trap("g", "gateNot", 0, 0), door()], [ln("p", "g"), ...toDoor("g")]);
      const sim = createSimulator(after, makeRng(1), [], { from: raw });
      const t2 = stay(sim, 2);
      expect(gateEvents(t2)).toEqual(["on"]);
      expect(doorOps(t2)).toEqual(["open"]);
    });

    it("an older snapshot without gates seeds a plate the party already holds as on", () => {
      const before = levelWith([trap("p", "pressurePlate", 5, 5), door()], []);
      const old = createSimulator(before, makeRng(1));
      old.step({ turn: 1, player: at(5, 5), prev: at(4, 5) }); // party onto the plate
      const raw = JSON.parse(JSON.stringify(old.snapshot())) as Record<string, unknown>;
      delete raw.gates;
      const after = levelWith([trap("p", "pressurePlate", 5, 5), trap("g", "gateOr", 0, 0), door()], [ln("p", "g"), ...toDoor("g")]);
      const sim = createSimulator(after, makeRng(1), [], { from: raw });
      const t2 = stay(sim, 2, at(5, 5)); // still standing on it: no new enter
      expect(gateEvents(t2)).toEqual(["on"]);
      expect(doorOps(t2)).toEqual(["open"]);
    });

  it("a one-turn pulse landing after the gate already changed this turn still counts at the next settle", () => {
    const level = levelWith([trap("lv", "lever", 1, 0), trap("btn", "wallButton", 3, 3), trap("g", "gateOr", 0, 0, { pulseTurns: 1 }), door()],
      [ln("lv", "g"), ln("btn", "g"), ...toDoor("g")]);
    const sim = createSimulator(level, makeRng(1));
    stay(sim, 1);
    expect(gateEvents(sim.fire("lv", 2))).toEqual(["on"]);
    expect(gateEvents(sim.fire("lv", 3))).toEqual(["off"]); // the gate changed this turn
    expect(gateEvents(sim.fire("btn", 3))).toEqual([]); // waits for the next settle
    expect(gateEvents(stay(sim, 4))).toEqual(["on"]);
    expect(gateEvents(stay(sim, 5))).toEqual(["off"]); // the pulse has run out
  });

    it("an unknown gate id is dropped (with or without ignoreIds); a bad input value throws", () => {
      const level = pulseLevel();
      const sim = createSimulator(level, makeRng(1));
      stay(sim, 1);
      const raw = decode(JSON.parse(JSON.stringify(sim.snapshot()))) as { gates: Map<string, unknown> };
      raw.gates.set("ghost", { inputs: new Map(), dirty: false, changedAt: -1 });
      const from = JSON.parse(JSON.stringify(encode(raw)));
      expect(() => createSimulator(level, makeRng(1), [], { from })).not.toThrow();
      expect(() => createSimulator(level, makeRng(1), [], { from, ignoreIds: new Set(["ghost"]) })).not.toThrow();
      raw.gates.delete("ghost");
      raw.gates.set("g", { inputs: new Map([["p", "yes"]]), dirty: false, changedAt: -1 });
      expect(() => createSimulator(level, makeRng(1), [], { from: JSON.parse(JSON.stringify(encode(raw))) })).toThrow(/bad state for gate g/);
    });

    it("an OR gate held on by a lever deleted since the save loses that input and turns off on the next step", () => {
      const objs = (withA: boolean) => [...(withA ? [trap("a", "lever", 1, 0, { startsOn: true })] : []), trap("b", "lever", 2, 0), trap("g", "gateOr", 0, 0), door()];
      const links = (withA: boolean) => [...(withA ? [ln("a", "g")] : []), ln("b", "g"), ...toDoor("g")];
      const sim = createSimulator(levelWith(objs(true), links(true)), makeRng(1));
      expect(gateEvents(stay(sim, 1))).toEqual(["on"]);
      const from = JSON.parse(JSON.stringify(sim.snapshot()));
      const back = createSimulator(levelWith(objs(false), links(false)), makeRng(1), [], { from });
      expect(back.gateState("g")!.inputs.map((i) => i.from)).toEqual(["b"]);
      const t2 = stay(back, 2);
      expect(gateEvents(t2)).toEqual(["off"]);
      expect(doorOps(t2)).toEqual(["close"]);
    });
  });
});

describe("held corpses (holdsCellOnDeath)", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "50", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "static", ...props } });
  const corridor = (objects: PlacedObject[]) => {
    const level = levelWith(objects, []);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  const hero: Combatant = { ac: 30, attackBonus: 0, damage: "6", down: false };
  const max = () => 0.99;
  const at = { x: 2, z: 5 };
  const g = { x: 3, z: 5 };
  const posOf = (sim: Simulator, id: string) => { const s = sim.monsterState(id)!; return { x: s.x, z: s.z }; };
  /** The party slays the goblin beside it; a chaser right behind it acts in the same step. */
  const killWithChaser = (holds?: (id: string) => boolean) => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { hitDice: "1" }), monster("c", 4, 5, { behaviour: "chase" })]), max, [], holds ? { holdsCellOnDeath: holds } : {});
    const evs = sim.step({ turn: 1, player: at, prev: at, attack: g, party: hero });
    return { sim, evs };
  };

  it("a monster killed in the party's half of a turn keeps a chasing monster off its cell in the same step", () => {
    const asked: string[] = [];
    const { sim, evs } = killWithChaser((id) => { asked.push(id); return true; });
    expect(evs.find((e) => e.monster?.id === "g")!.monster!.dead).toBe(true);
    expect(asked).toEqual(["g"]);
    expect(posOf(sim, "c")).toEqual({ x: 4, z: 5 });
    expect(sim.occupantAt(g)).toBe("g");
    // Still dead for everything else: it can't be targeted.
    expect(sim.monsterAt(g)).toBeUndefined();
    expect(sim.engaged()).not.toContain("g");
    // Released: the chaser takes the cell next turn.
    sim.releaseCell("g");
    expect(sim.occupantAt(g)).toBeUndefined();
    sim.step({ turn: 2, player: at, prev: at, party: hero });
    expect(posOf(sim, "c")).toEqual(g);
  });

  it("without the option (or when it says no) behaviour is unchanged", () => {
    for (const holds of [undefined, () => false]) {
      const { sim } = killWithChaser(holds);
      expect(posOf(sim, "c")).toEqual(g);
      expect(sim.occupantAt(g)).toBe("c");
    }
  });

  it("holdCell holds only a dead monster; a revive ends the hold; snapshots never carry it", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5), monster("d", 6, 5)]), max, []);
    sim.holdCell("g"); // alive: no-op (it occupies anyway, but not as a corpse)
    sim.holdCell("nope");
    sim.patchMonster("d", { dead: true });
    expect(sim.occupantAt({ x: 6, z: 5 })).toBeUndefined();
    sim.holdCell("d");
    expect(sim.occupantAt({ x: 6, z: 5 })).toBe("d");
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const restored = createSimulator(corridor([monster("g", 3, 5), monster("d", 6, 5)]), max, [], { from: snap, holdsCellOnDeath: () => true });
    expect(restored.monsterState("d")!.dead).toBe(true);
    expect(restored.occupantAt({ x: 6, z: 5 })).toBeUndefined();
    sim.patchMonster("d", { dead: false });
    sim.patchMonster("d", { dead: true });
    expect(sim.occupantAt({ x: 6, z: 5 })).toBeUndefined(); // the old hold went with the revive
    sim.holdCell("g");
    sim.patchMonster("g", { dead: true });
    expect(sim.occupantAt(g)).toBeUndefined(); // the hold before it died didn't count
  });

  it("a late holdCell (a host's setDeathEffect after the kill) doesn't take a cell another monster moved onto", () => {
    const { sim } = killWithChaser(); // no hold at kill time: the chaser takes the cell this step
    expect(sim.occupantAt(g)).toBe("c");
    sim.holdCell("g");
    expect(sim.occupantAt(g)).toBe("c");
    sim.releaseCell("g");
    expect(sim.occupantAt(g)).toBe("c");
  });

  it("a debugger kill asks holdsCellOnDeath like any other death", () => {
    const sim = createSimulator(corridor([monster("d", 6, 5)]), max, [], { holdsCellOnDeath: (id) => id === "d" });
    sim.patchMonster("d", { hp: 0 });
    expect(sim.occupantAt({ x: 6, z: 5 })).toBe("d");
  });
});

describe("held furniture (holdFurniture: a destroyed piece's death effect still playing)", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase", ...props } });
  const egg = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "egg", destructible: true, hp: 1, ...props } });
  /** Corridor z = 5, x = 1..12. */
  const corridor = (objects: PlacedObject[], links: Link[] = []) => {
    const level = levelWith(objects, links);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  const hero: Combatant = { ac: 30, attackBonus: 0, damage: "1", down: false };
  const at = { x: 2, z: 5 };
  const pos = (sim: Simulator, id: string) => { const s = sim.monsterState(id)!; return { x: s.x, z: s.z }; };
  const releasedAt = (evs: SimEvent[]) => evs.find((e) => e.released)?.released;
  /** An egg at (6,5) and two absent dormant monsters placed on it, each released by its own receiver. */
  const eggLevel = (eggProps: Record<string, unknown> = {}) => corridor(
    [egg("egg", 6, 5, eggProps), monster("g", 6, 5, { dormant: "absent" }), monster("h", 6, 5, { dormant: "absent" }), trap("r1", "receiver", 12, 12), trap("r2", "receiver", 13, 12)],
    [link("r1", "g"), link("r2", "h")],
  );

  it("a held destroyed egg keeps a released monster off its cell; released, the cell is free; snapshots never carry the hold", () => {
    const sim = createSimulator(eggLevel(), makeRng(1));
    sim.damageFurniture("egg", 5, 1, at);
    expect(sim.furnitureState("egg")!.destroyed).toBe(true);
    sim.holdFurniture("egg");
    const restored = createSimulator(eggLevel(), makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())) });
    expect(releasedAt(sim.fire("r1", 2, at))).toEqual({ id: "g", x: 7, z: 5, from: "absent" });
    sim.releaseFurniture("egg");
    expect(releasedAt(sim.fire("r2", 3, at))).toEqual({ id: "h", x: 6, z: 5, from: "absent" });
    // The restored simulator has the cell free.
    expect(releasedAt(restored.fire("r1", 2, at))).toEqual({ id: "g", x: 6, z: 5, from: "absent" });
  });

  it("a held piece still counts as destroyed: no second hit or destroy event, links fired once, state destroyed", () => {
    const level = corridor([egg("egg", 6, 5), monster("g", 9, 5, { dormant: "absent" })], [link("egg", "g")]);
    const sim = createSimulator(level, makeRng(1));
    const first = sim.damageFurniture("egg", 5, 1, at);
    expect(first.filter((e) => e.released)).toHaveLength(1);
    sim.holdFurniture("egg");
    expect(sim.damageFurniture("egg", 5, 2, at)).toEqual([]);
    expect(sim.furnitureState("egg")).toMatchObject({ destroyed: true, hp: 0 });
    // A smashing monster doesn't take it for a target.
    const smash = createSimulator(corridor([egg("egg", 6, 5), monster("s", 9, 5, { smashesFurniture: true })]), () => 0.99);
    smash.damageFurniture("egg", 5, 1, at);
    smash.holdFurniture("egg");
    const evs = Array.from({ length: 6 }, (_, i) => smash.step({ turn: 2 + i, player: at, prev: at, party: hero })).flat();
    expect(evs.some((e) => e.kind === "furniture")).toBe(false);
  });

  it("is a no-op on a standing, pushable or unknown piece", () => {
    const sim = createSimulator(eggLevel({ blocksMove: false }), makeRng(1));
    sim.holdFurniture("egg"); // standing
    sim.holdFurniture("nope");
    sim.holdFurniture(42 as never);
    sim.damageFurniture("egg", 5, 1, at);
    sim.holdFurniture("egg"); // pushable (blocksMove false): never holds
    expect(releasedAt(sim.fire("r1", 2, at))).toEqual({ id: "g", x: 6, z: 5, from: "absent" });
    sim.releaseFurniture("nope");
  });

  it("a held falling-block piece blocks monster pathing until released", () => {
    const furniture = { ...structuredClone(DEFAULT_DROPPED_FURNITURE), destructible: true, hp: 1 };
    const level = corridor([trap("blk", "fallingBlock", 5, 5, { saveVs: "none", damage: "1", hidden: false, furniture }), monster("c", 8, 5)]);
    const sim = createSimulator(level, () => 0.99);
    sim.fire("blk", 1, at);
    expect(sim.furnitureState("blk~seal")).toMatchObject({ destroyed: false });
    sim.damageFurniture("blk~seal", 5, 2, at);
    expect(sim.furnitureState("blk~seal")!.destroyed).toBe(true);
    sim.holdFurniture("blk~seal");
    for (let t = 3; t < 9; t++) sim.step({ turn: t, player: at, prev: at, party: hero });
    expect(pos(sim, "c")).toEqual({ x: 6, z: 5 }); // stopped at the held piece
    sim.releaseFurniture("blk~seal");
    for (let t = 9; t < 12; t++) sim.step({ turn: t, player: at, prev: at, party: hero });
    expect(pos(sim, "c")).toEqual({ x: 3, z: 5 }); // through, beside the party
  });
});

describe("water pressure plates (fluidPlates)", () => {
  const doorOps = (evs: SimEvent[]) => evs.filter((e) => e.door).map((e) => e.door!.op);
  const ev = (evs: SimEvent[]) => evs.filter((e) => e.kind === "trigger" && e.sourceId === "p").map((e) => e.event);
  const links = (): Link[] => [
    { id: "a", from: "p", to: "door", action: "open", event: "enter" },
    { id: "b", from: "p", to: "door", action: "close", event: "leave" },
  ];
  const make = (props: Record<string, unknown> = {}, extra: PlacedObject[] = [], ls: Link[] = links()) => {
    const level = levelWith([trap("p", "pressurePlate", 5, 5, { who: "water", ...props }), trap("door", "door", 9, 9), ...extra], ls);
    dig(level, [[4, 5], [5, 5], [6, 5]]);
    return createSimulator(level, makeRng(3));
  };
  /** A fluid reading for (5, 5): level n of a type, or dry. */
  const at = (level: number, type = "water") => (x: number, z: number) => (x === 5 && z === 5 && level > 0 ? { type, level } : null);

  it("rising to the level fires enter once; staying wet fires nothing; falling fires leave and releases held", () => {
    const sim = make();
    expect(sim.fluidPlates(1, at(6))).toEqual([]);
    const up = sim.fluidPlates(2, at(7));
    expect(ev(up)).toEqual(["enter"]);
    expect(doorOps(up)).toEqual(["open"]);
    expect(sim.stateOf("p")).toMatchObject({ wet: true, held: true, activations: 1 });
    expect(sim.fluidPlates(3, at(9))).toEqual([]);
    const down = sim.fluidPlates(4, at(6));
    expect(ev(down)).toEqual(["leave"]);
    expect(doorOps(down)).toEqual(["close"]);
    expect(sim.stateOf("p")).toMatchObject({ wet: false, held: false });
    expect(ev(sim.fluidPlates(5, at(7)))).toEqual(["enter"]);
  });

  it("uses waterLevel (default 7)", () => {
    const sim = make({ waterLevel: 3 });
    expect(ev(sim.fluidPlates(1, at(2)))).toEqual([]);
    expect(ev(sim.fluidPlates(2, at(3)))).toEqual(["enter"]);
    const dflt = make();
    expect(ev(dflt.fluidPlates(1, at(6)))).toEqual([]);
    expect(ev(dflt.fluidPlates(2, at(28)))).toEqual(["enter"]);
  });

  it("a chosen fluid ignores others; any fires for water and sand; a missing type never fires", () => {
    const sand = make({ waterFluid: "sand" });
    expect(sand.fluidPlates(1, at(7, "water"))).toEqual([]);
    expect(ev(sand.fluidPlates(2, at(7, "sand")))).toEqual(["enter"]);
    const any1 = make({ waterFluid: "any" });
    expect(ev(any1.fluidPlates(1, at(7, "sand")))).toEqual(["enter"]);
    const any2 = make();
    expect(ev(any2.fluidPlates(1, at(7, "water")))).toEqual(["enter"]);
    const gone = make({ waterFluid: "deleted" });
    expect(gone.fluidPlates(1, at(7, "water"))).toEqual([]);
    expect(gone.stateOf("p")!.wet).toBe(false);
  });

  it("a water plate ignores the party standing on it and monsters; a player plate ignores water", () => {
    const sim = make();
    const walked = walk(sim, [[4, 5], [5, 5], [6, 5]]);
    expect(walked.flat()).toEqual([]);
    expect(sim.stateOf("p")!.held).toBe(false);
    const mon = trap("m", "pressurePlate", 5, 5, { who: "player" });
    const player = createSimulator(levelWith([mon], []), makeRng(1));
    expect(player.fluidPlates(1, at(28))).toEqual([]);
    expect(player.stateOf("m")!.wet).toBe(false);
  });

  it("disarmed plates don't fire (plates can't be broken); wet still follows the water", () => {
    const sim = make();
    sim.patchState("p", { disarmed: true });
    expect(ev(sim.fluidPlates(1, at(7)))).toEqual([]);
    expect(sim.stateOf("p")!.wet).toBe(true);
  });

  it("a plate that is off while the water rises doesn't fire for the stale rise when re-enabled", () => {
    const sim = make();
    sim.patchState("p", { enabled: false });
    sim.fluidPlates(1, at(7));
    sim.patchState("p", { enabled: true });
    expect(ev(sim.fluidPlates(2, at(7)))).toEqual([]);
  });

  it("rearm once fires once; maxActivations caps", () => {
    const once = make({ rearm: "once" });
    expect(ev(once.fluidPlates(1, at(7)))).toEqual(["enter"]);
    once.fluidPlates(2, at(0));
    expect(ev(once.fluidPlates(3, at(7)))).toEqual([]);
    const capped = make({ maxActivations: 1 });
    capped.fluidPlates(1, at(7));
    capped.fluidPlates(2, at(0));
    expect(ev(capped.fluidPlates(3, at(7)))).toEqual([]);
  });

  it("Delay holds the links back", () => {
    const sim = make({ delay: 2 });
    expect(doorOps(sim.fluidPlates(1, at(7)))).toEqual([]);
    expect(doorOps(sim.step({ turn: 2, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 } }))).toEqual([]);
    expect(doorOps(sim.step({ turn: 3, player: { x: 4, z: 5 }, prev: { x: 4, z: 5 } }))).toEqual(["open"]);
  });

  it("snapshot round trips wet; a restored wet plate doesn't re-fire; an old snapshot without wet loads dry", () => {
    const sim = make();
    sim.fluidPlates(1, at(7));
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const level = () => { const l = levelWith([trap("p", "pressurePlate", 5, 5, { who: "water" }), trap("door", "door", 9, 9)], links()); return l; };
    const back = createSimulator(level(), makeRng(3), [], { from: snap });
    expect(back.stateOf("p")!.wet).toBe(true);
    expect(back.fluidPlates(2, at(7))).toEqual([]);
    expect(ev(back.fluidPlates(3, at(0)))).toEqual(["leave"]);
    const old = decode(snap) as { state: Map<string, Record<string, unknown>> };
    delete old.state.get("p")!.wet;
    const loaded = createSimulator(level(), makeRng(3), [], { from: JSON.parse(JSON.stringify(encode(old))) });
    expect(loaded.stateOf("p")!.wet).toBe(false);
  });
});

describe("Water source Run for (turns) (sourcesPoured)", () => {
  /** A Water source `w` (Starts flowing, Run for `runTurns`) and wall buttons linked to it with each action. */
  const mk = (props: Record<string, unknown> = { runTurns: 3 }) => {
    const actions = ["open", "close", "activate", "toggle"] as const;
    const objs = [trap("w", "fluidSource", 5, 5, props), ...actions.map((a, i) => trap(`b_${a}`, "wallButton", 1 + i, 1))];
    return createSimulator(levelWith(objs, actions.map((a) => link(`b_${a}`, "w", a))), makeRng(1));
  };
  const pour = (sim: Simulator, turn: number) => sim.sourcesPoured(turn, ["w"]);

  it("Run for 3: two pours leave it open; the third closes it with one state event; a fourth does nothing", () => {
    const sim = mk();
    expect(pour(sim, 1)).toEqual([]);
    expect(pour(sim, 2)).toEqual([]);
    expect(sim.stateOf("w")).toMatchObject({ open: true, poured: 2 });
    const evs = pour(sim, 3);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ kind: "state", sourceId: "w" });
    expect(evs[0].text).toMatch(/stops flowing$/);
    expect(sim.stateOf("w")).toMatchObject({ open: false, poured: 3 });
    expect(pour(sim, 4)).toEqual([]);
    expect(sim.stateOf("w")!.poured).toBe(3);
  });

  it("Run for 0 or absent: never closes, poured stays 0", () => {
    for (const props of [{ runTurns: 0 }, {}]) {
      const sim = mk(props);
      for (let t = 1; t <= 20; t++) expect(pour(sim, t)).toEqual([]);
      expect(sim.stateOf("w")).toMatchObject({ open: true, poured: 0 });
    }
  });

  it("an open link after running out, or after closing early, starts a fresh count", () => {
    const sim = mk();
    for (let t = 1; t <= 3; t++) pour(sim, t);
    sim.fire("b_open", 4);
    expect(sim.stateOf("w")).toMatchObject({ open: true, poured: 0 });
    pour(sim, 5);
    sim.fire("b_close", 6);
    sim.fire("b_open", 7);
    expect(sim.stateOf("w")).toMatchObject({ open: true, poured: 0 });
  });

  it("an open link on an open source keeps the count", () => {
    const sim = mk();
    pour(sim, 1);
    pour(sim, 2);
    sim.fire("b_open", 3);
    expect(sim.stateOf("w")).toMatchObject({ open: true, poured: 2 });
  });

  it("an activate link closes a pouring source; a second reopens it with a fresh count", () => {
    const sim = mk();
    pour(sim, 1);
    sim.fire("b_activate", 2);
    expect(sim.stateOf("w")).toMatchObject({ open: false, poured: 1 });
    sim.fire("b_activate", 3);
    expect(sim.stateOf("w")).toMatchObject({ open: true, poured: 0 });
  });

  it("toggle (disable, then enable) keeps the count", () => {
    const sim = mk();
    pour(sim, 1);
    sim.fire("b_toggle", 2);
    expect(sim.stateOf("w")!.enabled).toBe(false);
    sim.fire("b_toggle", 3);
    expect(sim.stateOf("w")).toMatchObject({ enabled: true, open: true, poured: 1 });
  });

  it("patchState open: true on a closed source resets the count; poured can't be patched", () => {
    const sim = mk();
    for (let t = 1; t <= 3; t++) pour(sim, t);
    expect(sim.patchState("w", { open: true })).toMatchObject({ open: true, poured: 0 });
    expect(() => sim.patchState("w", { poured: 1 } as never)).toThrow(/Can't set "poured"/);
  });

  it("a snapshot mid-dose keeps poured; one without the field restores it as 0", () => {
    const sim = mk();
    pour(sim, 1);
    pour(sim, 2);
    const json = JSON.parse(JSON.stringify(sim.snapshot()));
    const level = levelWith([trap("w", "fluidSource", 5, 5, { runTurns: 3 })], []);
    expect(createSimulator(level, makeRng(1), [], { from: json }).stateOf("w")!.poured).toBe(2);
    const raw = decode(json) as { state: Map<string, Record<string, unknown>> };
    delete raw.state.get("w")!.poured;
    const old = createSimulator(level, makeRng(1), [], { from: JSON.parse(JSON.stringify(encode(raw))) });
    expect(old.stateOf("w")).toMatchObject({ open: true, poured: 0 });
  });
});

describe("damage types", () => {
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "50", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "guard", ...props } });
  const crate = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "crate", destructible: true, hp: 99, ...props } });
  const corridor = (objects: PlacedObject[]) => {
    const level = levelWith(objects, []);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  const at = { x: 2, z: 5 };
  const hero: Combatant = { ac: 30, attackBonus: 30, damage: "4", down: false };
  /** Every die rolls its maximum (a d20 is 20). */
  const max = () => 0.99;
  const needle = (props: Record<string, unknown> = {}) => trap("t", "needle", 3, 5, { damage: "3", saveVs: "none", lethal: false, ...props });
  const types = (evs: SimEvent[], kind: string) => evs.filter((e) => e.kind === kind).map((e) => e.damageType);

  it("a trap's hit carries its type to the party, monsters and furniture, and names it in the text", () => {
    const level = corridor([needle({ damageType: "cold" }), monster("g", 3, 5), crate("c", 3, 5)]);
    const evs = createSimulator(level, max).fire("t", 1, { x: 3, z: 5 });
    for (const kind of ["damage", "monster", "furniture"]) expect(types(evs, kind), kind).toEqual(["cold"]);
    expect(evs.find((e) => e.kind === "damage")!.text).toContain("3 cold damage");
    expect(evs.find((e) => e.kind === "monster")!.text).toContain("3 cold damage");
  });

  it("an unknown or missing word plays as the trap's default", () => {
    for (const damageType of ["water", "", undefined]) {
      const ev = createSimulator(corridor([needle({ damageType })]), max).fire("t", 1, { x: 3, z: 5 }).find((e) => e.kind === "damage")!;
      expect(ev.damageType).toBe("poison");
      expect(ev.text).toContain("3 poison damage");
    }
  });

  it("save-or-die has a type too", () => {
    const evs = createSimulator(corridor([needle({ saveVs: "death", saveTarget: 21, lethal: true }), monster("g", 3, 5)]), max).fire("t", 1, { x: 3, z: 5 });
    expect(evs.find((e) => e.kind === "damage")).toMatchObject({ lethal: true, amount: 0, damageType: "poison" });
    expect(evs.find((e) => e.kind === "monster")).toMatchObject({ damageType: "poison", monster: { dead: true } });
  });

  it("melee: slashing by default, the monster's and the party's own when set", () => {
    const swing = (props: Record<string, unknown>, party: Combatant) =>
      createSimulator(corridor([monster("g", 3, 5, props)]), max).step({ turn: 1, player: at, prev: at, attack: { x: 3, z: 5 }, party });
    const plain = swing({}, hero);
    expect(types(plain, "monster")).toEqual(["slashing"]);
    expect(types(plain, "damage")).toEqual(["slashing"]);
    const set = swing({ damageType: "piercing" }, { ...hero, damageType: "fire" });
    expect(types(set, "monster")).toEqual(["fire"]);
    expect(types(set, "damage")).toEqual(["piercing"]);
    expect(types(swing({ damageType: "water" }, hero), "damage")).toEqual(["slashing"]);
  });

  it("thrown poison is poison, on impact and on each tick", () => {
    const sim = createSimulator(corridor([monster("g", 3, 5, { behaviour: "static" })]), max);
    expect(types(sim.throwAt("g", "poison", 1, at), "monster")).toEqual(["poison"]);
    const tick = sim.step({ turn: 2, player: at, prev: at });
    expect(tick.find((e) => e.kind === "monster")).toMatchObject({ damageType: "poison", monster: { amount: 1, lost: 1 } });
  });

  it("a smash has the monster's melee type", () => {
    const level = corridor([monster("g", 7, 5, { behaviour: "chase", smashesFurniture: true, damageType: "bludgeoning" }), crate("c", 6, 5)]);
    const sim = createSimulator(level, max);
    const evs = sim.step({ turn: 1, player: at, prev: at, walkable: (x, z) => !level.cells.solid[z * level.width + x] && x !== 6 });
    expect(types(evs, "furniture")).toEqual(["bludgeoning"]);
  });

  it("a block crushing its standing piece has the block's type", () => {
    const block = trap("blk", "fallingBlock", 5, 5, { rearm: "always", saveVs: "none", damageType: "magic", furniture: { ...DEFAULT_DROPPED_FURNITURE } });
    const sim = createSimulator(corridor([block]), max);
    sim.fire("blk", 1, at);
    const crushed = sim.fire("blk", 2, at).find((e) => e.kind === "furniture")!;
    expect(crushed).toMatchObject({ damageType: "magic", furniture: { amount: 0, destroyed: true } });
  });

  it("host damage takes a type, slashing by default", () => {
    const sim = createSimulator(corridor([crate("c", 3, 5)]), max);
    expect(types(sim.damageFurniture("c", 1, 1, at), "furniture")).toEqual(["slashing"]);
    expect(types(sim.damageFurniture("c", 1, 2, at, "acid"), "furniture")).toEqual(["acid"]);
  });
});

describe("quest token triggers (checkTokens)", () => {
  type Tokens = Record<string, string | number | boolean>;
  let n = 0;
  const ln = (from: string, to: string, event: Link["event"] = "any", action: Link["action"] = "activate"): Link => ({ id: `tl${n++}`, from, to, action, event });
  const door = () => trap("door", "door", 9, 9);
  const onOff = [ln("t", "door", "on", "open"), ln("t", "door", "off", "close")];
  const reader = (tokens: Tokens) => { const m = new Map(Object.entries(tokens)); return (k: string) => m.get(k); };
  const at = (x: number, z: number) => ({ x, z });
  const stay = (sim: Simulator, turn: number) => sim.step({ turn, player: at(1, 1), prev: at(1, 1) });
  const doorOps = (evs: SimEvent[]) => evs.filter((e) => e.door).map((e) => e.door!.op);
  /** What trigger "t" reported: its events ("any" without one). */
  const went = (evs: SimEvent[], id = "t") => evs.filter((e) => e.kind === "trigger" && e.sourceId === id).map((e) => e.event ?? "any");
  /** One check with a fresh chain. */
  const check = (sim: Simulator, tokens: Tokens, turn = 1) => sim.checkTokens(turn, reader(tokens), new Set());
  const make = (props: Record<string, unknown>, links: Link[], start: Tokens = {}, extra: PlacedObject[] = []) => {
    const level = levelWith([trap("t", "tokenTrigger", 5, 5, props), door(), ...extra], links);
    return { level, sim: createSimulator(level, makeRng(1), [], { startToken: reader(start) }) };
  };
  const again = (sim: Simulator, level: Level, start: Tokens = {}) =>
    createSimulator(level, makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())), startToken: reader(start) });

  it("any change: goes off on a change only, not on the same value or a change and change back", () => {
    const { sim } = make({ key: "gems" }, [ln("t", "door", "any", "toggle")], { gems: 1 });
    expect(check(sim, { gems: 1 })).toEqual([]);
    const evs = check(sim, { gems: 2 });
    expect(went(evs)).toEqual(["any"]);
    expect(doorOps(evs)).toEqual(["toggle"]);
    expect(check(sim, { gems: 2 })).toEqual([]); // set to 3 and back before the check looks the same
    expect(went(check(sim, {}))).toEqual(["any"]); // deleted
    expect(went(check(sim, { gems: "2" }))).toEqual(["any"]);
  });

  it("a leftover on link of a trigger with no condition fires on every change", () => {
    const { sim } = make({ key: "gems" }, [ln("t", "door", "on", "open")]);
    expect(doorOps(check(sim, { gems: 1 }))).toEqual(["open"]);
    expect(doorOps(check(sim, {}))).toEqual(["open"]);
  });

  it("condition: on when it becomes true, off when it stops, nothing while it stays", () => {
    const { sim } = make({ condition: "gems>=3" }, onOff);
    expect(check(sim, { gems: 2 })).toEqual([]);
    const on = check(sim, { gems: 3 });
    expect(went(on)).toEqual(["on"]);
    expect(doorOps(on)).toEqual(["open"]);
    expect(sim.stateOf("t")).toMatchObject({ held: true, tokenSeen: "1" });
    expect(check(sim, { gems: 9 })).toEqual([]);
    const off = check(sim, { gems: 1 });
    expect(went(off)).toEqual(["off"]);
    expect(doorOps(off)).toEqual(["close"]);
    expect(sim.stateOf("t")).toMatchObject({ held: false, tokenSeen: "0" });
  });

  it("condition already true on a fresh simulator: on once, even from the starting tokens", () => {
    const { sim } = make({ condition: "gems>=3" }, onOff, { gems: 3 });
    expect(went(check(sim, { gems: 3 }))).toEqual(["on"]);
    expect(check(sim, { gems: 3 })).toEqual([]);
  });

  it("off follows only an on that went off; a change while disabled is recorded, not saved up", () => {
    const { sim } = make({ condition: "gems>=3", startsEnabled: false }, onOff);
    expect(check(sim, { gems: 3 })).toEqual([]);
    expect(sim.stateOf("t")!.tokenSeen).toBe("1");
    sim.patchState("t", { enabled: true });
    expect(check(sim, { gems: 3 })).toEqual([]);
    expect(check(sim, { gems: 0 })).toEqual([]);
    expect(went(check(sim, { gems: 3 }))).toEqual(["on"]);
    sim.patchState("t", { enabled: false });
    expect(went(check(sim, { gems: 0 }))).toEqual(["off"]); // a release is never blocked
  });

  it("Fire once blocks the second on, never the off", () => {
    const { sim } = make({ condition: "gems>=3", rearm: "once" }, onOff);
    expect(went(check(sim, { gems: 3 }))).toEqual(["on"]);
    expect(went(check(sim, { gems: 0 }))).toEqual(["off"]);
    expect(check(sim, { gems: 3 })).toEqual([]);
    expect(check(sim, { gems: 0 })).toEqual([]);
  });

  it("Delay queues the links with their event", () => {
    const { sim } = make({ condition: "gems>=3", delay: 2 }, onOff);
    stay(sim, 1);
    const evs = check(sim, { gems: 3 }, 1);
    expect(went(evs)).toEqual(["on"]);
    expect(doorOps(evs)).toEqual([]);
    expect(doorOps(stay(sim, 2))).toEqual([]);
    expect(doorOps(stay(sim, 3))).toEqual(["open"]);
  });

  it("one chain: a repeat of the same event logs the loop and consumes the value", () => {
    const { sim } = make({ key: "gems" }, [ln("t", "door", "any", "toggle")]);
    const fired = new Set<string>();
    expect(went(sim.checkTokens(1, reader({ gems: 1 }), fired))).toEqual(["any"]);
    const evs = sim.checkTokens(1, reader({ gems: 2 }), fired);
    expect(evs).toMatchObject([{ kind: "message", sourceId: "t", text: "Quest token trigger: token loop, stopped" }]);
    expect(sim.checkTokens(1, reader({ gems: 2 }), fired)).toEqual([]);
    expect(check(sim, { gems: 2 })).toEqual([]);
    expect(went(check(sim, { gems: 3 }))).toEqual(["any"]); // the next chain goes off again
  });

  it("one chain may go on and off once each", () => {
    const { sim } = make({ condition: "gems>=3" }, onOff);
    const fired = new Set<string>();
    expect(went(sim.checkTokens(1, reader({ gems: 3 }), fired))).toEqual(["on"]);
    expect(went(sim.checkTokens(1, reader({ gems: 0 }), fired))).toEqual(["off"]);
    expect(sim.checkTokens(1, reader({ gems: 3 }), fired)).toMatchObject([{ kind: "message" }]);
  });

  it("walking onto it does nothing, for the party and for monsters", () => {
    for (const props of [{ key: "gems" }, { condition: "gems>=3" }, { key: "gems", who: "any" }]) {
      const { level, sim } = make(props, [ln("t", "door", "any", "open"), ln("t", "door", "enter", "open")]);
      dig(level, [[4, 5], [5, 5]]);
      const evs = [...sim.step({ turn: 1, player: at(5, 5), prev: at(4, 5) }), ...sim.step({ turn: 2, player: at(4, 5), prev: at(5, 5) })];
      expect(evs.filter((e) => e.sourceId === "t" || e.door), JSON.stringify(props)).toEqual([]);
    }
    const gob: PlacedObject = { id: "gob", kind: "monster", x: 7, z: 5, props: { type: "goblin", hitDice: "5", sightRange: 12, behaviour: "chase" } };
    const { level, sim } = make({ key: "gems", who: "monster" }, [ln("t", "door", "any", "open")], {}, [gob]);
    dig(level, [[2, 5], [3, 5], [4, 5], [5, 5], [6, 5], [7, 5]]);
    const evs: SimEvent[] = [];
    let onIt = false;
    for (let turn = 1; turn <= 6; turn++) {
      evs.push(...sim.step({ turn, player: at(2, 5), prev: at(2, 5) }));
      const m = sim.monsterState("gob")!;
      if (m.x === 5 && m.z === 5) onIt = true;
    }
    expect(onIt).toBe(true);
    expect(evs.filter((e) => e.sourceId === "t" || e.door)).toEqual([]);
  });

  it("a link can set it off: a conditioned one goes on", () => {
    const { sim } = make({ condition: "gems>=3" }, onOff);
    expect(went(sim.fire("t", 1))).toEqual(["on"]);
  });

  it("survives a snapshot; one without tokenSeen starts from the starting tokens", () => {
    const { level, sim } = make({ condition: "gems>=3", rearm: "once" }, onOff);
    check(sim, { gems: 3 });
    const back = again(sim, level);
    expect(back.stateOf("t")).toMatchObject({ held: true, spent: true, tokenSeen: "1" });
    expect(check(back, { gems: 3 })).toEqual([]);
    expect(went(check(back, { gems: 0 }))).toEqual(["off"]);

    const b = make({ key: "gems" }, [ln("t", "door", "any", "open")], { gems: 1 });
    check(b.sim, { gems: 5 });
    expect(check(again(b.sim, b.level, { gems: 1 }), { gems: 5 })).toEqual([]);
    const old = decode(JSON.parse(JSON.stringify(b.sim.snapshot()))) as { state: Map<string, Partial<ObjState>> };
    delete old.state.get("t")!.tokenSeen;
    const from = createSimulator(b.level, makeRng(1), [], { from: encode(old), startToken: reader({ gems: 1 }) });
    expect(from.stateOf("t")!.tokenSeen).toBe("1");
    expect(went(check(from, { gems: 5 }))).toEqual(["any"]);
  });

  it("feeds a gate: a pulse from before the first step reaches it; a met condition seeds it on", () => {
    const gate = (props: Record<string, unknown> = {}) => trap("g", "gateOr", 0, 0, props);
    const links = () => [ln("t", "g"), ln("g", "door", "on", "open"), ln("g", "door", "off", "close")];
    const pulse = make({ key: "gems" }, links(), {}, [gate({ pulseTurns: 2 })]);
    expect(went(check(pulse.sim, { gems: 1 }, 0), "g")).toEqual(["on"]);
    expect([1, 2, 3].map((t) => went(stay(pulse.sim, t), "g"))).toEqual([[], ["off"], []]);
    // The same through a save taken before that first step.
    const saved = make({ key: "gems" }, links(), {}, [gate({ pulseTurns: 0 })]);
    expect(went(check(saved.sim, { gems: 1 }, 0), "g")).toEqual(["on"]);
    const back = again(saved.sim, saved.level);
    expect([1, 2, 3].map((t) => went(stay(back, t), "g"))).toEqual([[], [], []]);
    expect(back.stateOf("g")!.on).toBe(true);

    const level = make({ condition: "gems>=3" }, links(), {}, [gate()]);
    expect(went(check(level.sim, { gems: 3 }, 0), "g")).toEqual(["on"]);
    expect([1, 2].map((t) => went(stay(level.sim, t), "g"))).toEqual([[], []]);
    expect(went(check(level.sim, { gems: 0 }, 3), "g")).toEqual(["off"]);
  });

  describe("on arrival, before the level's first step", () => {
    const gate = (props: Record<string, unknown> = {}) => trap("g", "gateOr", 0, 0, props);
    const turns = (sim: Simulator, id: string, upTo: number) =>
      Array.from({ length: upTo }, (_, i) => i + 1).filter((t) => went(stay(sim, t), id).length > 0);

    it("its Delay delays a gate too", () => {
      const { sim } = make({ condition: "q", delay: 4 }, [ln("t", "g"), ln("g", "door", "on", "open")], {}, [gate()]);
      check(sim, { q: true }, 0);
      expect(turns(sim, "g", 6)).toEqual([4]);
    });

    it("a waiting Timer it starts counts once, from the arrival", () => {
      const { sim } = make({ key: "q" }, [ln("t", "tm")], {}, [trap("tm", "timer", 1, 0, { delay: 3, startsEnabled: false })]);
      const said = [...check(sim, { q: 1 }, 0), ...[1, 2, 3, 4].flatMap((t) => stay(sim, t))].filter((e) => e.sourceId === "tm");
      expect(said.map((e) => [e.turn, e.text])).toEqual([[0, "Timer: started (3 turns)"], [3, "Timer: time's up!"]]);
    });

    it("a Timer that starts enabled still counts from the first step", () => {
      const timer = () => [trap("tm", "timer", 1, 0, { delay: 3 })];
      const upAt = (sim: Simulator) => [1, 2, 3, 4, 5].filter((t) => stay(sim, t).some((e) => e.text === "Timer: time's up!"));
      const plain = make({ key: "q" }, [], {}, timer());
      const early = make({ key: "q" }, [], {}, timer());
      expect(went(check(early.sim, { q: 1 }, 0))).toEqual(["any"]);
      expect(upAt(early.sim)).toEqual(upAt(plain.sim));
    });

    it("a gate hears what it sets off in turn (a Receiver)", () => {
      const { sim } = make({ key: "q" }, [ln("t", "bc"), ln("rc", "g"), ln("g", "door", "on", "open")], {}, [
        trap("bc", "broadcast", 1, 0, { channel: "c" }), trap("rc", "receiver", 2, 0, { channel: "c" }), gate({ pulseTurns: 0 }),
      ]);
      expect(doorOps(check(sim, { q: 1 }, 0))).toEqual(["open"]);
      stay(sim, 1);
      expect(sim.stateOf("g")!.on).toBe(true);
    });

    it("the level's trap destroyers jam a blade it fires", () => {
      const fire = (destroyerAt?: () => string) => {
        const { sim } = make({ key: "q" }, [ln("t", "axe")], {}, [{ ...trap("axe", "axeBlade", 5, 5), facing: 0 }]);
        return sim.checkTokens(0, reader({ q: 1 }), new Set(), at(1, 1), { walkable: () => true, destroyerAt }).some((e) => e.broken);
      };
      expect(fire(() => "anvil")).toBe(true);
      expect(fire()).toBe(false);
    });
  });

  it("a repeat the loop guard stops still brings its gate and held in line with the condition", () => {
    const { sim } = make({ condition: "q" }, [ln("t", "g"), ln("t", "door", "off", "close"), ln("g", "door", "on", "open")], {}, [trap("g", "gateOr", 0, 0)]);
    stay(sim, 1);
    check(sim, { q: 1 }, 2);
    const fired = new Set<string>();
    expect(went(sim.checkTokens(3, reader({}), fired))).toEqual(["off"]);
    expect(went(sim.checkTokens(3, reader({ q: 1 }), fired))).toEqual(["on"]);
    const evs = sim.checkTokens(3, reader({}), fired);
    expect(went(evs)).toEqual([]);
    expect(doorOps(evs)).toEqual([]); // its other links stay quiet
    expect(sim.stateOf("t")).toMatchObject({ held: false, tokenSeen: "0" });
    stay(sim, 4);
    expect(sim.stateOf("g")!.on).toBe(false);
  });

  it("set off by a link while its condition isn't met, it is momentary: not held, a pulse to its gate", () => {
    for (const delay of [0, 2]) {
      const { sim } = make({ condition: "q", delay }, [ln("t", "g")], {}, [trap("g", "gateOr", 0, 0)]);
      stay(sim, 1);
      sim.fire("t", 2);
      expect(sim.stateOf("t")!.held).toBe(false);
      for (let t = 3; t <= 6; t++) stay(sim, t);
      expect(sim.stateOf("g")).toMatchObject({ on: false });
      expect(went(check(sim, { q: 1 }, 7))).toEqual(["on"]);
      stay(sim, 8); stay(sim, 9); stay(sim, 10);
      expect(sim.stateOf("g")!.on).toBe(true);
    }
  });

  it("is never spotted or revealed: hidden, it stays wiring", () => {
    const { level, sim } = make({ key: "q", hidden: true, detectChance: 6 }, [ln("t", "door", "any", "open")]);
    dig(level, [[5, 4], [5, 5]]);
    const evs = [...([0, 1, 2, 3] as const).flatMap((facing) => sim.look({ turn: 1, player: at(5, 4), facing })), ...check(sim, { q: 1 }, 3)];
    expect(went(evs)).toEqual(["any"]);
    expect(evs.filter((e) => e.detected)).toEqual([]);
    expect(sim.stateOf("t")!.revealed).toBe(false);
  });

  it("changes nothing on a level with no token trigger, or when nothing differs", () => {
    const sim = createSimulator(levelWith([trap("lv", "lever", 1, 0), trap("g", "gateNot", 0, 0), door()], [ln("lv", "g")]), makeRng(1));
    stay(sim, 1);
    const before = sim.snapshot();
    expect(sim.checkTokens(7, reader({ gems: 3 }), new Set(), at(4, 4))).toEqual([]);
    expect(sim.snapshot()).toEqual(before);
  });
});

describe("Sea", () => {
  const actions = ["open", "close", "activate", "toggle", "enable", "disable"] as const;
  const mk = (props: Record<string, unknown> = {}) =>
    createSimulator(levelWith([trap("sea", "sea", 5, 5, props), ...actions.map((a, i) => trap(`b_${a}`, "wallButton", 1 + i, 1))], actions.map((a) => link(`b_${a}`, "sea", a))), makeRng(1));

  it("open, close and activate links switch it, with a message", () => {
    const sim = mk();
    expect(sim.stateOf("sea")).toMatchObject({ open: true, enabled: true });
    expect(sim.fire("b_close", 1).some((e) => e.sourceId === "sea" && /the water recedes$/.test(e.text))).toBe(true);
    expect(sim.stateOf("sea")!.open).toBe(false);
    expect(sim.fire("b_open", 2).some((e) => e.sourceId === "sea" && /the water rises$/.test(e.text))).toBe(true);
    expect(sim.stateOf("sea")!.open).toBe(true);
    sim.fire("b_activate", 3);
    expect(sim.stateOf("sea")!.open).toBe(false);
  });

  it("enable, disable and toggle links work on its enabled state", () => {
    const sim = mk();
    sim.fire("b_disable", 1);
    expect(sim.stateOf("sea")).toMatchObject({ enabled: false, open: true });
    sim.fire("b_enable", 2);
    expect(sim.stateOf("sea")!.enabled).toBe(true);
    sim.fire("b_toggle", 3);
    expect(sim.stateOf("sea")!.enabled).toBe(false);
    sim.fire("b_toggle", 4);
    expect(sim.stateOf("sea")!.enabled).toBe(true);
  });

  it("Starts on off starts it closed", () => {
    expect(mk({ startsOpen: false }).stateOf("sea")!.open).toBe(false);
  });

  it("stepping onto its cell does nothing", () => {
    const sim = createSimulator(levelWith([trap("sea", "sea", 5, 5)], []), makeRng(1));
    const evs = sim.step({ turn: 1, player: { x: 5, z: 5 }, prev: { x: 4, z: 5 }, interact: null, movers: [] });
    expect(evs).toEqual([]);
    expect(sim.stateOf("sea")).toMatchObject({ open: true, activations: 0 });
  });
});

describe("monster drops", () => {
  const defs: ItemDef[] = [
    { id: "a", name: "Ruby", sprite: "", kind: "treasure", valueTier: 2, slots: 1, value: 25 },
    { id: "b", name: "Potion", sprite: "", kind: "consumable", valueTier: 1, slots: 1, value: 5 },
  ];
  const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "1", armourClass: 7, damage: "3", behaviour: "static", dropItemIds: ["a", "b"], ...props } });
  const corridor = (objects: PlacedObject[], links: Link[] = []) => {
    const level = levelWith(objects, links);
    dig(level, Array.from({ length: 12 }, (_, i) => [i + 1, 5] as [number, number]));
    return level;
  };
  const party = { id: "party", name: "party", ac: 30, attackBonus: 30, damage: "6", down: false } as unknown as Combatant;
  const at = { x: 2, z: 5 }, g = { x: 3, z: 5 };
  const make = (objs: PlacedObject[], links: Link[] = []) => createSimulator(corridor(objs, links), () => 0.7, defs);
  const slay = (sim: Simulator, turn = 1) => sim.step({ turn, player: at, prev: at, attack: g, party });
  const deaths = (evs: SimEvent[]) => evs.filter((e) => e.monster?.dead);
  const uids = (sim: Simulator) => sim.floorItems().map((f) => f.item.uid).sort();

  it("fall into its cell on the event that killed it, and only that one", () => {
    const sim = make([monster("g", 3, 5)]);
    const evs = slay(sim);
    expect(deaths(evs)).toHaveLength(1);
    const dropped = deaths(evs)[0].monster!.dropped!;
    expect(dropped.map((f) => f.item.defId)).toEqual(["a", "b"]);
    expect(dropped.every((f) => /^loot_g_\d+$/.test(f.item.uid) && f.sourceId === "g" && Math.floor(f.x) === 3 && Math.floor(f.z) === 5)).toBe(true);
    expect(uids(sim)).toEqual(dropped.map((f) => f.item.uid).sort());
    expect(deaths(slay(sim, 2))).toEqual([]);
    expect(uids(sim)).toHaveLength(2);
  });

  it("also when a trap or poison kills it, with uids of their own when several die at once", () => {
    const pit = { ...trap("p", "pit", 8, 5, { damage: "5", saveVs: "none", rearm: "always" }), area: [{ x: 3, z: 5 }, { x: 4, z: 5 }] };
    const both = make([pit, monster("g", 3, 5), monster("h", 4, 5)]);
    expect(deaths(both.fire("p", 1, { x: 1, z: 5 })).map((e) => e.monster!.dropped!.length)).toEqual([2, 2]);
    expect(new Set(uids(both)).size).toBe(4);
    const ill = make([monster("g", 3, 5, { hitDice: "2" })]);
    ill.patchMonster("g", { hp: 1, poisoned: 2 });
    expect(deaths(ill.step({ turn: 1, player: at, prev: at }))[0].monster!.dropped).toHaveLength(2);
  });

  it("are nothing for an empty, unknown or malformed list, or a debugger's kill", () => {
    for (const dropItemIds of [[], ["gone"], "a", null, 5, [1, {}], undefined] as unknown[]) {
      const sim = make([monster("g", 3, 5, { dropItemIds })]);
      expect(deaths(slay(sim))[0].monster).not.toHaveProperty("dropped");
      expect(uids(sim)).toEqual([]);
    }
    const sim = make([monster("g", 3, 5)]);
    sim.patchMonster("g", { dead: true });
    expect(uids(sim)).toEqual([]);
  });

  it("are saved, and a monster restored dead doesn't drop again", () => {
    const sim = make([monster("g", 3, 5)]);
    slay(sim);
    const back = createSimulator(corridor([monster("g", 3, 5)]), () => 0.7, defs, { from: JSON.parse(JSON.stringify(sim.snapshot())) });
    expect(uids(back)).toEqual(uids(sim));
    expect(deaths(slay(back, 2))).toEqual([]);
    expect(uids(back)).toHaveLength(2);
  });

  it("are not on ambush copies, so resting doesn't give the same key again and again", () => {
    const sim = make([monster("t", 9, 5, { dormant: "absent" })]);
    const copy = sim.spawnMonster("t", at, 1)!;
    sim.patchMonster(copy.id, { ...g, hp: 1 });
    expect(deaths(slay(sim))).toHaveLength(1);
    expect(uids(sim)).toEqual([]);
  });

  it("a boss ends the game: its Broadcast on death, a Receiver and an Ending", () => {
    const sim = make(
      [monster("g", 3, 5, { deathChannel: "king_dead" }), trap("r", "receiver", 9, 5, { channel: "king_dead" }), trap("e", "ending", 10, 5, { name: " The king is dead ", message: "Long live you." })],
      [link("r", "e")],
    );
    const evs = slay(sim);
    expect(evs.filter((e) => e.kind === "ending")).toMatchObject([{ sourceId: "e", ending: { name: "The king is dead", message: "Long live you." }, text: "The end: The king is dead" }]);
    expect(deaths(evs)[0].monster!.dropped).toHaveLength(2);
  });

  it("an Ending goes off when the party steps on it", () => {
    const sim = make([trap("e", "ending", 3, 5)]);
    expect(sim.step({ turn: 1, player: g, prev: at }).filter((e) => e.kind === "ending")).toMatchObject([{ ending: { name: "", message: "" }, text: "The end" }]);
  });
});
