import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { CellRef, PlacedObject } from "../model/types";
import { isPushable, planPush, trapDestroyerAt, withPositions } from "./push";
import { makeRng } from "atomic-core";
import { createSimulator } from "../traps/simulate";
import { DEFAULT_DROPPED_FURNITURE } from "../traps/registry";
import { withPieces } from "./asLeft";

const urn = (id: string, x: number, z: number, blocksMove = false): PlacedObject => ({ id, kind: "decoration", x, z, props: { type: "urn", blocksMove } });

function open(objects: PlacedObject[]) {
  const l = createLevel("T", 8, 8);
  l.cells.solid.fill(0);
  l.objects = objects;
  return l;
}

const east = { x: 1, z: 0 };
const all = () => true;

describe("pushable furniture", () => {
  it("only non-blocking furniture is pushable", () => {
    expect(isPushable(urn("a", 0, 0))).toBe(true);
    expect(isPushable(urn("a", 0, 0, true))).toBe(false);
    expect(isPushable({ id: "m", kind: "monster", x: 0, z: 0, props: { blocksMove: false } })).toBe(false);
  });

  it("goes down any ledge, but not up one over the level's step limit", () => {
    const kind = (h: number, maxStep?: number) => {
      const l = open([urn("u", 3, 3)]);
      l.cells.floorH[3 * 8 + 4] = h;
      if (maxStep !== undefined) l.maxStep = maxStep;
      return planPush(l, new Map(), { x: 2, z: 3 }, east, all).kind;
    };
    expect([kind(3, 2), kind(2, 2), kind(-30, 2), kind(3)]).toEqual(["blocked", "push", "push", "push"]);
  });

  it("pushes one cell ahead of the player", () => {
    const l = open([urn("u", 3, 3)]);
    expect(planPush(l, new Map(), { x: 2, z: 3 }, east, all)).toEqual({ kind: "push", plan: { id: "u", from: { x: 3, z: 3 }, to: { x: 4, z: 3 } } });
    expect(planPush(l, new Map(), { x: 2, z: 2 }, east, all)).toEqual({ kind: "none" });
  });

  it("is blocked by rock, the level edge, the host's walkability and other pushables", () => {
    const rock = open([urn("u", 3, 3)]);
    rock.cells.solid[3 * 8 + 4] = 1;
    expect(planPush(rock, new Map(), { x: 2, z: 3 }, east, all).kind).toBe("blocked");
    expect(planPush(open([urn("u", 7, 3)]), new Map(), { x: 6, z: 3 }, east, all).kind).toBe("blocked");
    expect(planPush(open([urn("u", 3, 3)]), new Map(), { x: 2, z: 3 }, east, (x) => x !== 4).kind).toBe("blocked");
    expect(planPush(open([urn("u", 3, 3), urn("v", 4, 3)]), new Map(), { x: 2, z: 3 }, east, all).kind).toBe("blocked");
  });

  it("uses live positions over the authored ones", () => {
    const l = open([urn("u", 3, 3)]);
    const moved = new Map<string, CellRef>([["u", { x: 5, z: 3 }]]);
    expect(planPush(l, moved, { x: 2, z: 3 }, east, all).kind).toBe("none");
    expect(planPush(l, moved, { x: 4, z: 3 }, east, all).kind).toBe("push");
    expect(withPositions(l, moved).objects[0]).toMatchObject({ id: "u", x: 5, z: 3 });
    expect(l.objects[0]).toMatchObject({ x: 3, z: 3 });
  });
});

describe("walk-over furniture (pushable off)", () => {
  const rug = (pushable?: boolean): PlacedObject => ({ id: "r", kind: "decoration", x: 3, z: 3, props: { type: "rug", blocksMove: false, ...(pushable === undefined ? {} : { pushable }) } });
  it("isn't pushable and is walked over", () => {
    expect(isPushable(rug(false))).toBe(false);
    expect(planPush(open([rug(false)]), new Map(), { x: 2, z: 3 }, east, all)).toEqual({ kind: "none" });
  });
  it("is still pushed when the value is missing", () => {
    expect(planPush(open([rug()]), new Map(), { x: 2, z: 3 }, east, all).kind).toBe("push");
  });
});

describe("trapDestroyerAt", () => {
  const boulder = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { type: "boulder", blocksMove: false, trapDestroyer: true, ...props } });

  it("finds a destroyer at its placed cell and, via positions, only at its moved cell", () => {
    const l = open([boulder("b", 2, 2)]);
    expect(trapDestroyerAt(l, new Map(), 2, 2)?.id).toBe("b");
    const moved = new Map([["b", { x: 3, z: 2 }]]);
    expect(trapDestroyerAt(l, moved, 3, 2)?.id).toBe("b");
    expect(trapDestroyerAt(l, moved, 2, 2)).toBeNull();
  });

  it("counts a static (blocking) destroyer, ignores non-destroyers and non-decorations", () => {
    const l = open([
      boulder("s", 1, 1, { blocksMove: true }), boulder("f", 2, 1, { trapDestroyer: false }), urn("u", 3, 1),
      { id: "t", kind: "trap", trapType: "axeBlade", x: 4, z: 1, props: { trapDestroyer: true } },
    ]);
    expect(trapDestroyerAt(l, new Map(), 1, 1)?.id).toBe("s");
    for (const x of [2, 3, 4]) expect(trapDestroyerAt(l, new Map(), x, 1)).toBeNull();
  });
});

describe("signs", () => {
  it("are never pushable, even without blocksMove, while other non-blocking furniture still is", () => {
    const sign: PlacedObject = { id: "s", kind: "decoration", x: 1, z: 0, props: { type: "sign", blocksMove: false } };
    expect(isPushable(sign)).toBe(false);
    expect(isPushable(urn("u", 1, 0))).toBe(true);
    expect(planPush(open([sign]), new Map(), { x: 0, z: 0 }, east, all).kind).toBe("none");
  });
});

describe("destroyed furniture (gone)", () => {
  const gone = (id: string) => id === "u" || id === "b";
  it("isn't pushable and doesn't stop a push", () => {
    const l = open([urn("u", 3, 3)]);
    expect(planPush(l, new Map(), { x: 2, z: 3 }, east, all, gone)).toEqual({ kind: "none" });
    const two = open([urn("v", 3, 3), urn("u", 4, 3)]);
    expect(planPush(two, new Map(), { x: 2, z: 3 }, east, all, gone).kind).toBe("push");
    expect(planPush(two, new Map(), { x: 2, z: 3 }, east, all).kind).toBe("blocked");
  });

  it("is no trap destroyer", () => {
    const l = open([{ id: "b", kind: "decoration", x: 2, z: 2, props: { type: "boulder", trapDestroyer: true } }]);
    expect(trapDestroyerAt(l, new Map(), 2, 2)?.id).toBe("b");
    expect(trapDestroyerAt(l, new Map(), 2, 2, gone)).toBeNull();
  });
});

describe("falling block pieces", () => {
  const block = (furniture: Record<string, unknown>): PlacedObject =>
    ({ id: "blk", kind: "trap", trapType: "fallingBlock", x: 3, z: 3, props: { damage: "1", saveVs: "none", rearm: "always", furniture: { ...structuredClone(DEFAULT_DROPPED_FURNITURE), ...furniture } } });

  it("planPush / trapDestroyerAt find a piece once it is in the level passed in (withPieces)", () => {
    const l = open([block({ blocksMove: false, trapDestroyer: true })]);
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 0, z: 0 });
    expect(planPush(l, new Map(), { x: 2, z: 3 }, east, all)).toEqual({ kind: "none" }); // not in level.objects
    expect(trapDestroyerAt(l, new Map(), 3, 3)).toBeNull();
    const play = withPieces(l, sim);
    expect(planPush(play, new Map(), { x: 2, z: 3 }, east, all)).toEqual({ kind: "push", plan: { id: "blk~seal", from: { x: 3, z: 3 }, to: { x: 4, z: 3 } } });
    expect(trapDestroyerAt(play, new Map(), 3, 3)?.id).toBe("blk~seal");
    // At its live position once pushed.
    const moved = new Map<string, CellRef>([["blk~seal", { x: 4, z: 3 }]]);
    expect(trapDestroyerAt(play, moved, 4, 3)?.id).toBe("blk~seal");
    expect(trapDestroyerAt(play, moved, 3, 3)).toBeNull();
  });

  it("a blocking piece isn't pushable; a destroyed one is skipped through gone", () => {
    const l = open([block({ blocksMove: true })]);
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 0, z: 0 });
    expect(planPush(withPieces(l, sim), new Map(), { x: 2, z: 3 }, east, all)).toEqual({ kind: "none" });
    const d = open([block({ blocksMove: false, destructible: true, hp: 1 }), { id: "nd", kind: "trap", trapType: "needle", x: 3, z: 3, props: { damage: "5", saveVs: "none" } }]);
    const sim2 = createSimulator(d, makeRng(1));
    sim2.fire("blk", 1, { x: 0, z: 0 });
    sim2.fire("nd", 2, { x: 0, z: 0 });
    const gone = (id: string) => !!sim2.furnitureState(id)?.destroyed;
    expect(planPush(withPieces(d, sim2), new Map(), { x: 2, z: 3 }, east, all, gone)).toEqual({ kind: "none" });
  });
});
