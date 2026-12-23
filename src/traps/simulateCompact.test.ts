/**
 * Falling-block pieces the simulator forgets (compact-falling-pieces): gone pieces and covered debris
 * lose their state, so a block re-fired forever keeps its state, checkpoints and hot loops bounded.
 */
import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { CellRef, Level, Link, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "./registry";
import { createSimulator, type SimEvent, type Simulator } from "./simulate";
import { sealPieceId } from "./sealPiece";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const link = (from: string, to: string): Link => ({ id: `${from}-${to}`, from, to, action: "activate" });
/** Dropped furniture props: the default Fallen block with `over`. */
const F = (over: Record<string, unknown> = {}) => ({ ...structuredClone(DEFAULT_DROPPED_FURNITURE), ...over });
/** Destructible 1 HP furniture that leaves no debris (unless `over` gives it a destroyedSprite). */
const CRATE = (over: Record<string, unknown> = {}) => F({ name: "Crate", destructible: true, hp: 1, destroyedSprite: "", ...over });
const piece = (n: number, block = "blk") => sealPieceId(block, n);

/** A corridor along z = 5 from x = 1..12, block "blk" at (5,5). */
function corridor(props: Record<string, unknown> = {}, extra: PlacedObject[] = [], links: Link[] = []): Level {
  const level = createLevel("T", 16, 16);
  level.objects = [trap("blk", "fallingBlock", 5, 5, { saveVs: "none", damage: "1", hidden: false, rearm: "always", ...props }), ...extra];
  level.links = links;
  for (let x = 1; x <= 12; x++) level.cells.solid[5 * level.width + x] = 0;
  return level;
}
const AWAY = { x: 1, z: 5 };
const sealOf = (evs: SimEvent[]) => evs.find((e) => e.seal)?.seal;
/** The number of falling-block piece entries in a snapshot. */
const pieceEntries = (sim: Simulator) => {
  const snap = JSON.parse(JSON.stringify(sim.snapshot())) as { furniture: { $map: [string, unknown][] } };
  return snap.furniture.$map.filter(([id]) => id.includes("~seal")).length;
};

describe("forgetting falling block pieces", () => {
  it("bounded growth: 1000 falls keep 2 or fewer piece entries and a snapshot that doesn't grow", () => {
    const sim = createSimulator(corridor({ furniture: CRATE() }), makeRng(1));
    let at100 = 0;
    for (let t = 1; t <= 1000; t++) {
      sim.fire("blk", t, AWAY);
      expect(sim.pieceIds("blk").length).toBeLessThanOrEqual(2);
      if (t === 100) at100 = JSON.stringify(sim.snapshot()).length;
    }
    expect(sim.stateOf("blk")?.pieces).toBe(1000);
    expect(pieceEntries(sim)).toBeLessThanOrEqual(2);
    expect(JSON.stringify(sim.snapshot()).length - at100).toBeLessThan(20); // only the counts' digits
    expect(sim.pieceIds("blk")).toEqual([piece(999), piece(1000)]); // broken by the last fall's damage, and the new one
    expect(sim.furnitureState(piece(1))).toBeUndefined();
  });

  it("debris on the block's cell: at most the last crushed piece and the new one; `cleared` lists the debris from the fall before", () => {
    const sim = createSimulator(corridor({ furniture: CRATE({ destroyedSprite: "crate_x" }) }), makeRng(1));
    expect(sealOf(sim.fire("blk", 1, AWAY))?.cleared).toBeUndefined();
    expect(sealOf(sim.fire("blk", 2, AWAY))?.cleared).toBeUndefined(); // ~seal broken by this fall: kept for now
    expect(sim.furnitureState(piece(1))).toEqual({ hp: 0, maxHp: 1, destroyed: true });
    for (let t = 3; t <= 50; t++) {
      expect(sealOf(sim.fire("blk", t, AWAY))?.cleared).toEqual([piece(t - 2)]);
      expect(sim.pieceIds("blk")).toEqual([piece(t - 1), piece(t)]);
    }
  });

  it("debris pushed elsewhere survives later falls", () => {
    const at = new Map<string, CellRef>();
    const sim = createSimulator(corridor({ damage: "0", furniture: CRATE({ blocksMove: false, destroyedSprite: "crate_x" }) }), makeRng(1), [], { furnitureAt: (id) => at.get(id) });
    sim.fire("blk", 1, AWAY);
    at.set(piece(1), { x: 8, z: 5 });
    sim.damageFurniture(piece(1), 5, 2, AWAY);
    for (let t = 3; t < 20; t++) sim.fire("blk", t, AWAY);
    expect(sim.furnitureState(piece(1))).toEqual({ hp: 0, maxHp: 1, destroyed: true });
    expect(sim.pieceIds("blk")[0]).toBe(piece(1));
    expect(sim.pieceIds("blk").length).toBeLessThanOrEqual(3);
  });

  it("a piece destroyed with no debris keeps its state until the next drop, then reads undefined", () => {
    const sim = createSimulator(corridor({ damage: "0", furniture: CRATE() }), makeRng(1));
    sim.fire("blk", 1, AWAY);
    sim.damageFurniture(piece(1), 5, 2, AWAY);
    expect(sim.furnitureState(piece(1))).toEqual({ hp: 0, maxHp: 1, destroyed: true });
    expect(sim.pieceIds("blk")).toEqual([piece(1)]);
    const evs = sim.fire("blk", 3, AWAY);
    expect(sealOf(evs)).toEqual({ id: "blk", active: true, piece: piece(2), cleared: [piece(1)] });
    expect(sim.furnitureState(piece(1))).toBeUndefined();
    expect(sim.pieceIds("blk")).toEqual([piece(2)]);
  });

  it("only the falling block's own gone pieces are forgotten; the cell rule clears any block's debris", () => {
    // Two blocks on one cell: "b2"'s gone piece (no debris) stays until b2 drops again.
    const level = corridor({ damage: "0", furniture: CRATE() }, [trap("b2", "fallingBlock", 5, 5, { saveVs: "none", damage: "0", hidden: false, rearm: "always", furniture: CRATE() })]);
    const sim = createSimulator(level, makeRng(1));
    sim.fire("b2", 1, AWAY);
    sim.damageFurniture(piece(1, "b2"), 5, 2, AWAY);
    sim.fire("blk", 3, AWAY);
    expect(sim.furnitureState(piece(1, "b2"))).toEqual({ hp: 0, maxHp: 1, destroyed: true });
    expect(sealOf(sim.fire("b2", 4, AWAY))?.cleared).toEqual([piece(1, "b2")]);
  });

  it("ids stay stable: a link from ~seal3 still fires when piece 3 is destroyed, and the next piece is ~seal4", () => {
    const bell = trap("bell", "voice", 10, 5, { message: "crunch", hidden: false });
    const sim = createSimulator(corridor({ damage: "0", furniture: CRATE() }, [bell], [link(piece(3), "bell")]), makeRng(1));
    for (let t = 1; t <= 3; t++) sim.fire("blk", t, AWAY); // each fall crushes the one before
    expect(sim.furnitureState(piece(1))).toBeUndefined();
    expect(sim.pieceIds("blk")).toEqual([piece(2), piece(3)]);
    const evs = sim.damageFurniture(piece(3), 5, 4, AWAY);
    expect(evs.some((e) => e.sourceId === "bell")).toBe(true);
    expect(sealOf(sim.fire("blk", 5, AWAY))).toMatchObject({ piece: piece(4), cleared: [piece(2), piece(3)] });
  });

  describe("pathfinding over the live list", () => {
    /** A chaser at (9,5) and the party at (2,5): the block at (5,5) is in the way. */
    const chaser = (props: Record<string, unknown> = {}): PlacedObject =>
      ({ id: "g", kind: "monster", x: 9, z: 5, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "3", sightRange: 10, leash: 0, behaviour: "chase", ...props } });
    const run = (sim: Simulator, from: number, n: number) => {
      for (let t = from; t < from + n; t++) sim.step({ turn: t, player: { x: 2, z: 5 }, prev: { x: 2, z: 5 } });
    };

    it("a standing piece blocks a monster after many falls", () => {
      const sim = createSimulator(corridor({ damage: "0", furniture: F() }, [chaser()]), makeRng(1));
      for (let t = 1; t <= 50; t++) sim.fire("blk", t, { x: 2, z: 5 });
      run(sim, 51, 20);
      expect(sim.monsterState("g")!.x).toBeGreaterThan(5);
    });

    it("a smashing monster breaks a blocking destructible piece, then walks over it (gone or debris)", () => {
      for (const destroyedSprite of ["", "crate_x"]) {
        const sim = createSimulator(corridor({ damage: "0", furniture: CRATE({ hp: 3, destroyedSprite }) }, [chaser({ smashesFurniture: true })]), makeRng(1));
        for (let t = 1; t <= 20; t++) sim.fire("blk", t, { x: 2, z: 5 });
        run(sim, 21, 30);
        expect(sim.furnitureState(piece(20))?.destroyed).toBe(true);
        expect(sim.monsterState("g")!.x).toBeLessThan(5);
      }
    });
  });

  it("the debugger's sealed: false forgets the newest at once; sealed: true then drops the next index", () => {
    const sim = createSimulator(corridor({ furniture: F() }), makeRng(1));
    sim.fire("blk", 1, AWAY);
    sim.patchState("blk", { sealed: false });
    expect(sim.furnitureState(piece(1))).toBeUndefined();
    expect(sim.pieceIds("blk")).toEqual([]);
    expect(pieceEntries(sim)).toBe(0);
    expect(() => sim.patchState(piece(1), { hp: 1 })).toThrow(/No trap, loot or furniture/);
    sim.patchState("blk", { sealed: true });
    expect(sim.pieceIds("blk")).toEqual([piece(2)]);
    expect(sim.stateOf("blk")).toMatchObject({ sealed: true, pieces: 2 });
  });

  it("pieceIds is [] for anything that isn't a falling block with Dropped furniture, and a copy", () => {
    const sim = createSimulator(corridor({ furniture: F() }, [trap("pit", "fallingBlock", 8, 5, { furniture: null })]), makeRng(1));
    sim.fire("blk", 1, AWAY);
    expect(sim.pieceIds("pit")).toEqual([]);
    expect(sim.pieceIds("nope")).toEqual([]);
    sim.pieceIds("blk").pop();
    expect(sim.pieceIds("blk")).toEqual([piece(1)]);
  });

  it("restores an old bloated snapshot: removed and gone pieces are dropped, debris and standing pieces stay", () => {
    // "blk" leaves no debris, "b2" (at (8,5)) does.
    const level = corridor({ damage: "0", furniture: CRATE() }, [trap("b2", "fallingBlock", 8, 5, { saveVs: "none", damage: "0", hidden: false, furniture: CRATE({ destroyedSprite: "crate_x" }) })]);
    const sim = createSimulator(level, makeRng(1));
    sim.fire("blk", 1, AWAY);
    sim.fire("b2", 2, AWAY);
    const snap = JSON.parse(JSON.stringify(sim.snapshot())) as { state: { $map: [string, Record<string, unknown>][] }; furniture: { $map: [string, unknown][] } };
    // As an older build saved it: every piece kept, the debugger's removal flagged.
    snap.state.$map.find(([id]) => id === "blk")![1].pieces = 52;
    snap.furniture.$map = snap.furniture.$map.filter(([id]) => !id.includes("~seal"));
    for (let i = 1; i <= 50; i++) snap.furniture.$map.push([piece(i), { hp: 0, maxHp: 1, destroyed: true }]);
    snap.furniture.$map.push([piece(51), { hp: 1, maxHp: 1, destroyed: false, removed: true }]);
    snap.furniture.$map.push([piece(52), { hp: 1, maxHp: 1, destroyed: false }]);
    snap.furniture.$map.push([piece(1, "b2"), { hp: 0, maxHp: 1, destroyed: true }]);
    const restored = createSimulator(level, makeRng(1), [], { from: snap });
    expect(restored.stateOf("blk")?.pieces).toBe(52);
    expect(restored.pieceIds("blk")).toEqual([piece(52)]);
    expect(restored.pieceIds("b2")).toEqual([piece(1, "b2")]);
    expect(restored.furnitureState(piece(1))).toBeUndefined();
    expect(restored.furnitureState(piece(51))).toBeUndefined();
    expect(restored.furnitureState(piece(52))).toEqual({ hp: 1, maxHp: 1, destroyed: false });
    expect(restored.furnitureState(piece(1, "b2"))).toEqual({ hp: 0, maxHp: 1, destroyed: true });
    expect(pieceEntries(restored)).toBe(2);
    // A JSON round trip of the compacted state restores the same.
    const again = createSimulator(level, makeRng(1), [], { from: JSON.parse(JSON.stringify(restored.snapshot())) });
    expect(again.pieceIds("blk")).toEqual([piece(52)]);
    expect(again.pieceIds("b2")).toEqual([piece(1, "b2")]);
    // The next drop takes the next index.
    expect(sealOf(again.fire("blk", 3, AWAY))?.piece).toBe(piece(53));
  });
});
