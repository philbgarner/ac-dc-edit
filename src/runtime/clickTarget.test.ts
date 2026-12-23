import { describe, expect, it } from "vitest";
import type { Link, PlacedObject } from "../model/types";
import { clickedDecoration, clickUses, resolveClick, signClickReads, smashTarget, surfaceDecorationsAt, wallTriggerAt, type ClickInput } from "./clickTarget";

const STEPS = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];
const player = { x: 5, z: 5 };

const base = (facing: { x: number; z: number }, over: Partial<ClickInput> = {}): ClickInput => ({
  paused: false, player, facing, cell: { x: player.x + facing.x, z: player.z + facing.z },
  entity: "none", primary: true, monsterAt: false, doorAt: false, occupied: false, inRange: false, ...over,
});

describe("resolveClick: NPCs", () => {
  const north = STEPS[0];
  it("an NPC adjacent, faced or underfoot gives talk", () => {
    expect(resolveClick(base(north, { entity: "other", npcAt: true }))).toBe("talk");
    expect(resolveClick(base(north, { cell: { x: 6, z: 5 }, entity: "other", npcAt: true }))).toBe("talk");
    expect(resolveClick(base(north, { cell: { ...player }, entity: "other", npcAt: true }))).toBe("talk");
  });
  it("far: talk in range and in view, else out of reach", () => {
    expect(resolveClick(base(north, { cell: { x: 5, z: 2 }, entity: "other", npcAt: true, inRange: true }))).toBe("talk");
    expect(resolveClick(base(north, { cell: { x: 5, z: 1 }, entity: "other", npcAt: true, inRange: false }))).toBe("out-of-reach");
  });
  it("paused gives inspect", () => {
    expect(resolveClick(base(north, { entity: "other", npcAt: true, paused: true }))).toBe("inspect");
  });
  it("the NPC rule comes before the attack rule", () => {
    expect(resolveClick(base(north, { entity: "other", npcAt: true, monsterAt: true, occupied: true }))).toBe("talk");
  });
});

describe("resolveClick", () => {
  for (const f of STEPS) {
    describe(`facing ${f.x},${f.z}`, () => {
      it("interacts with a faced door (closed, open or locked)", () => {
        expect(resolveClick(base(f, { entity: "other", doorAt: true, occupied: true }))).toBe("interact");
        expect(resolveClick(base(f, { entity: "other", doorAt: true }))).toBe("interact");
      });
      it("interacts with faced furniture or loot, ignores bare floor", () => {
        expect(resolveClick(base(f, { entity: "other", occupied: true }))).toBe("interact");
        expect(resolveClick(base(f))).toBe("ignore");
      });
      it("a faced monster is attacked, winning over a door or object at the same cell", () => {
        expect(resolveClick(base(f, { entity: "other", monsterAt: true, doorAt: true, occupied: true }))).toBe("attack");
        expect(resolveClick(base(f, { entity: "other", monsterAt: true, disarmAt: true }))).toBe("attack");
      });
      it("a monster on any orthogonal neighbour is attacked, in range or not; a diagonal one is too far", () => {
        for (const s of STEPS) {
          expect(resolveClick(base(f, { cell: { x: player.x + s.x, z: player.z + s.z }, entity: "other", monsterAt: true }))).toBe("attack");
        }
        const diagonal = { x: player.x + 1, z: player.z + 1 };
        expect(resolveClick(base(f, { cell: diagonal, entity: "other", monsterAt: true, inRange: true }))).toBe("too-far");
        expect(resolveClick(base(f, { cell: diagonal, entity: "other", monsterAt: true, inRange: false }))).toBe("out-of-reach");
      });
      it("paused, a click on a monster beside the party inspects it", () => {
        expect(resolveClick(base(f, { entity: "other", monsterAt: true, paused: true }))).toBe("inspect");
      });
      it("a wall face on the faced cell interacts only when occupied (a lever)", () => {
        expect(resolveClick(base(f, { occupied: true }))).toBe("interact");
        expect(resolveClick(base(f))).toBe("ignore");
      });
      it("items are 'item' whatever the cell, with either button", () => {
        expect(resolveClick(base(f, { entity: "item" }))).toBe("item");
        expect(resolveClick(base(f, { entity: "item", primary: false, cell: { x: 0, z: 0 } }))).toBe("item");
      });
      it("own cell: interacts with a usable entity, ignores bare floor and unusable billboards", () => {
        expect(resolveClick(base(f, { cell: player, entity: "other", occupied: true }))).toBe("interact");
        expect(resolveClick(base(f, { cell: player, entity: "other" }))).toBe("ignore");
        expect(resolveClick(base(f, { cell: player }))).toBe("ignore");
      });
      it("adjacent non-faced and distant cells are out of reach", () => {
        for (const s of STEPS.filter((s) => s !== f)) {
          expect(resolveClick(base(f, { cell: { x: player.x + s.x, z: player.z + s.z }, entity: "other", occupied: true }))).toBe("out-of-reach");
        }
        expect(resolveClick(base(f, { cell: { x: player.x + 2 * f.x, z: player.z + 2 * f.z } }))).toBe("out-of-reach");
      });
      it("paused: inspect any entity, ignore bare cells", () => {
        expect(resolveClick(base(f, { paused: true, entity: "other" }))).toBe("inspect");
        expect(resolveClick(base(f, { paused: true, entity: "item" }))).toBe("inspect");
        expect(resolveClick(base(f, { paused: true }))).toBe("ignore");
      });
      it("right-click ignores everything but items", () => {
        expect(resolveClick(base(f, { primary: false, entity: "other", doorAt: true, occupied: true }))).toBe("ignore");
        expect(resolveClick(base(f, { primary: false, entity: "other", monsterAt: true }))).toBe("ignore");
        expect(resolveClick(base(f, { primary: false }))).toBe("ignore");
      });
    });
  }
});

describe("resolveClick: click range", () => {
  const f = STEPS[0]!;
  const far = { x: player.x + 2, z: player.z - 2 };
  const farIn = (over: Partial<ClickInput> = {}) => base(f, { cell: far, inRange: true, entity: "other", ...over });
  it("a far, in-range cell with a door, furniture, loot or a floor trigger interacts", () => {
    expect(resolveClick(farIn({ doorAt: true }))).toBe("interact");
    expect(resolveClick(farIn({ occupied: true }))).toBe("interact");
  });
  it("out of range or out of view is out of reach", () => {
    expect(resolveClick(farIn({ inRange: false, doorAt: true, occupied: true }))).toBe("out-of-reach");
  });
  it("a far monster in view and range is too far to attack; beyond range or out of view it is out of reach", () => {
    expect(resolveClick(farIn({ monsterAt: true, doorAt: true, occupied: true }))).toBe("too-far");
    expect(resolveClick(base(f, { cell: { x: player.x, z: player.z - 2 }, inRange: true, entity: "other", monsterAt: true }))).toBe("too-far");
    expect(resolveClick(farIn({ monsterAt: true, inRange: false }))).toBe("out-of-reach");
  });
  it("a far in-view cell with nothing usable is ignored", () => {
    expect(resolveClick(farIn())).toBe("ignore");
    expect(resolveClick(farIn({ entity: "none" }))).toBe("ignore");
  });
  it("floor items ignore range, right-click and paused are unchanged", () => {
    expect(resolveClick(farIn({ entity: "item" }))).toBe("item");
    expect(resolveClick(farIn({ entity: "item", inRange: false }))).toBe("item");
    expect(resolveClick(farIn({ primary: false, doorAt: true }))).toBe("ignore");
    expect(resolveClick(farIn({ paused: true }))).toBe("inspect");
  });
});

describe("clickUses", () => {
  const at = (o: PlacedObject) => ({ x: o.x, z: o.z });
  const obj = (over: Partial<PlacedObject>): PlacedObject => ({ id: "o", kind: "decoration", x: 5, z: 4, props: {}, ...over });
  const faced = { x: 5, z: 4 };
  /** A link from "o" carrying `event` (e.g. a plate's per-object legacy interact). */
  const legacy = (event: Link["event"]): Link => ({ id: "k", from: "o", to: "door", action: "activate", event });

  it("furniture and loot on the cell count; elsewhere they don't", () => {
    expect(clickUses([obj({})], [], at, faced, player)).toBe(true);
    expect(clickUses([obj({ kind: "loot" })], [], at, faced, player)).toBe(true);
    expect(clickUses([obj({ x: 6 })], [], at, faced, player)).toBe(false);
  });
  it("uses the live position (pushed furniture)", () => {
    expect(clickUses([obj({ x: 9 })], [], () => faced, faced, player)).toBe(true);
  });
  it("a lever on the party's cell counts for the wall it is mounted on (opposite its Facing) only", () => {
    // Facing south: mounted on the north wall, so the cell behind it is the one to the north.
    const lever = obj({ kind: "trap", trapType: "lever", x: 5, z: 5, facing: 2, props: {} });
    expect(clickUses([lever], [], at, faced, player)).toBe(true);
    expect(clickUses([lever], [], at, { x: 6, z: 5 }, player)).toBe(false);
    expect(clickUses([{ ...lever, facing: 3 }], [], at, { x: 6, z: 5 }, player)).toBe(true);
  });
  it("a lever elsewhere doesn't count; a lever always counts, whatever its links listen to", () => {
    const lever = obj({ kind: "trap", trapType: "lever", x: 2, z: 2, facing: 0, props: {} });
    expect(clickUses([lever], [], at, faced, player)).toBe(false);
    expect(clickUses([{ ...lever, x: 5, z: 5, facing: 2 }], [legacy("enter")], at, faced, player)).toBe(true);
  });
  it("remote: floor triggers, furniture and loot count from afar", () => {
    expect(clickUses([obj({ kind: "trap", trapType: "pressurePlate", props: {} })], [legacy("interact")], at, faced, { x: 5, z: 1 }, true)).toBe(true);
    expect(clickUses([obj({})], [], at, faced, { x: 5, z: 1 }, true)).toBe(true);
    expect(clickUses([obj({ kind: "loot" })], [], at, faced, { x: 5, z: 1 }, true)).toBe(true);
  });
  // Facing f: open side is f, the mount wall is one step opposite.
  for (const [facing, f] of STEPS.entries()) {
    describe(`remote wall lever facing ${facing}`, () => {
      const lever = obj({ kind: "trap", trapType: "lever", x: 10, z: 10, facing: facing as 0 | 1 | 2 | 3, props: {} });
      const wall = { x: 10 - f.x, z: 10 - f.z };
      const perp = { x: f.z, z: f.x };
      it("counts from the open side (own cell, in line, diagonal), not from beside or behind the wall", () => {
        expect(wallTriggerAt([lever], [], wall)).toEqual([lever]);
        for (const p of [{ x: 10, z: 10 }, { x: 10 + 3 * f.x, z: 10 + 3 * f.z }, { x: 10 + 2 * f.x + 2 * perp.x, z: 10 + 2 * f.z + 2 * perp.z }]) {
          expect(clickUses([lever], [], at, wall, p, true)).toBe(true);
        }
        expect(clickUses([lever], [], at, wall, { x: 10 + 3 * perp.x, z: 10 + 3 * perp.z }, true)).toBe(true); // level with the button: still the half-plane
        expect(clickUses([lever], [], at, wall, { x: 10 - f.x + 2 * perp.x, z: 10 - f.z + 2 * perp.z }, true)).toBe(false);
        expect(clickUses([lever], [], at, wall, { x: 10 - 3 * f.x, z: 10 - 3 * f.z }, true)).toBe(false);
      });
      it("only the clicked mount wall counts, not other cells", () => {
        expect(clickUses([lever], [], at, { x: 10 + f.x, z: 10 + f.z }, { x: 10 + 3 * f.x, z: 10 + 3 * f.z }, true)).toBe(false);
        expect(wallTriggerAt([lever], [], { x: 10 + f.x, z: 10 + f.z })).toEqual([]);
      });
    });
  }
  it("wallTriggerAt finds levers and wall buttons, not floor triggers (even ones with an interact link)", () => {
    const lever = obj({ id: "lv", kind: "trap", trapType: "lever", x: 5, z: 5, facing: 2, props: {} });
    const button = obj({ id: "bt", kind: "trap", trapType: "wallButton", x: 5, z: 5, facing: 2, props: {} });
    expect(wallTriggerAt([lever, button, obj({ kind: "trap", trapType: "pressurePlate", props: {} })], [legacy("interact")], { x: 5, z: 4 })).toEqual([lever, button]);
  });
  it("a billboard rest point counts on its own cell, near or far", () => {
    const rp = obj({ kind: "trap", trapType: "restPoint", props: { display: "billboard" } });
    expect(clickUses([rp], [], at, faced, player)).toBe(true);
    expect(clickUses([rp], [], at, faced, { x: 5, z: 1 }, true)).toBe(true);
    expect(clickUses([rp], [], at, { x: 6, z: 4 }, player)).toBe(false);
  });
  it("a wall rest point counts on its mount wall (near from its cell, far from its open side) and on its own cell", () => {
    // On the party's cell, facing south: mounted on the north wall (the faced cell).
    const rp = obj({ id: "rp", kind: "trap", trapType: "restPoint", x: 5, z: 5, facing: 2, props: { display: "wall" } });
    expect(wallTriggerAt([rp], [], faced)).toEqual([rp]);
    expect(clickUses([rp], [], at, faced, player)).toBe(true);
    expect(clickUses([rp], [], at, faced, { x: 5, z: 8 }, true)).toBe(true);
    expect(clickUses([rp], [], at, faced, { x: 5, z: 2 }, true)).toBe(false); // behind the wall
    // Its own cell counts whatever its display, even from afar (a wall one with no wall is a billboard).
    expect(clickUses([rp], [], at, { x: 5, z: 5 }, { x: 5, z: 8 }, true)).toBe(true);
    expect(clickUses([rp], [], at, { x: 6, z: 5 }, player)).toBe(false);
  });
  it("a trigger with a legacy interact link counts; a plain plate and monsters don't; buttons and tampers do", () => {
    const plate = obj({ kind: "trap", trapType: "pressurePlate", props: {} });
    expect(clickUses([plate], [legacy("interact")], at, faced, player)).toBe(true);
    expect(clickUses([plate], [legacy("enter"), { ...legacy("any"), id: "k2" }], at, faced, player)).toBe(false);
    expect(clickUses([plate], [], at, faced, player)).toBe(false);
    expect(clickUses([obj({ kind: "trap", trapType: "treasureTamper", props: {} })], [], at, faced, player)).toBe(true);
    expect(clickUses([obj({ kind: "trap", trapType: "wallButton", x: 5, z: 5, facing: 2, props: {} })], [], at, faced, player)).toBe(true);
    expect(clickUses([obj({ kind: "monster" })], [], at, faced, player)).toBe(false);
  });
});

describe("resolveClick: wall triggers at a distance", () => {
  const f = STEPS[0]!;
  const wallClick = (over: Partial<ClickInput> = {}) => base(f, { cell: { x: 5, z: 1 }, entity: "none", ...over });
  it("in range from the open side interacts; beyond range or wrong side is out of reach; a plain wall is ignored", () => {
    expect(resolveClick(wallClick({ occupied: true, inRange: true }))).toBe("interact");
    expect(resolveClick(wallClick({ occupied: false, inRange: false }))).toBe("out-of-reach");
    expect(resolveClick(wallClick({ occupied: true, inRange: false }))).toBe("out-of-reach");
    expect(resolveClick(wallClick({ inRange: true }))).toBe("ignore");
  });
});

describe("resolveClick: disarm", () => {
  const f = STEPS[0]!;
  const side = { x: player.x + 1, z: player.z };
  const behind = { x: player.x, z: player.z + 1 };
  const cells = { faced: { x: player.x + f.x, z: player.z + f.z }, own: player, side, behind };
  it("a disarmable trap on the faced, own, side or behind cell disarms", () => {
    for (const [name, cell] of Object.entries(cells)) {
      expect(resolveClick(base(f, { cell, entity: "other", disarmAt: true })), name).toBe("disarm");
      expect(resolveClick(base(f, { cell, entity: "none", disarmAt: true })), name).toBe("disarm");
    }
  });
  it("needs no click range for a side or behind cell", () => {
    expect(resolveClick(base(f, { cell: side, entity: "other", disarmAt: true, inRange: false }))).toBe("disarm");
  });
  it("occupied, a door or a monster keeps the old result", () => {
    for (const [name, cell] of Object.entries(cells)) {
      for (const over of [{ occupied: true }, { doorAt: true }, { monsterAt: true }] as Partial<ClickInput>[]) {
        const without = resolveClick(base(f, { cell, entity: "other", ...over }));
        expect(resolveClick(base(f, { cell, entity: "other", disarmAt: true, ...over })), `${name} ${JSON.stringify(over)}`).toBe(without);
        expect(without).not.toBe("disarm");
      }
    }
  });
  it("paused always inspects, a right click is ignored, an item stays an item", () => {
    expect(resolveClick(base(f, { entity: "other", paused: true, disarmAt: true }))).toBe("inspect");
    expect(resolveClick(base(f, { entity: "other", primary: false, disarmAt: true }))).toBe("ignore");
    expect(resolveClick(base(f, { entity: "item", disarmAt: true }))).toBe("item");
  });
  it("disarmAt false or absent behaves as before", () => {
    expect(resolveClick(base(f, { cell: side, entity: "other", disarmAt: false }))).toBe("out-of-reach");
    expect(resolveClick(base(f, { cell: side, entity: "other" }))).toBe("out-of-reach");
    expect(resolveClick(base(f, { entity: "other", disarmAt: false }))).toBe("ignore");
  });
});

describe("surface decorations and signs", () => {
  const deco = (id: string, x: number, z: number, props: Record<string, unknown> = {}, facing?: 0 | 1 | 2 | 3): PlacedObject => ({
    id, kind: "decoration", x, z, ...(facing === undefined ? {} : { facing }), props: { type: "sign", notes: "Hi", ...props },
  });
  // On the wall north of (5,5) (facing south), on the floor and ceiling of (6,5), a billboard at (7,5).
  const wall = deco("w", 5, 5, { display: "wall" }, 2);
  const floor = deco("f", 6, 5, { display: "floor" });
  const ceil = deco("c", 6, 5, { display: "ceiling", type: "table" });
  const bill = deco("b", 7, 5);
  const objects = [wall, floor, ceil, bill];

  it("surfaceDecorationsAt: wall ones on their mount cell, floor and ceiling ones on their cell, never billboards", () => {
    expect(surfaceDecorationsAt(objects, { x: 5, z: 4 }).map((o) => o.id)).toEqual(["w"]);
    expect(surfaceDecorationsAt(objects, { x: 5, z: 5 })).toEqual([]);
    expect(surfaceDecorationsAt(objects, { x: 6, z: 5 }).map((o) => o.id)).toEqual(["f", "c"]);
    expect(surfaceDecorationsAt(objects, { x: 7, z: 5 })).toEqual([]);
    // A trap on a wall is not a decoration.
    const lever: PlacedObject = { id: "lv", kind: "trap", trapType: "lever", x: 5, z: 5, facing: 2, props: { display: "wall" } };
    expect(surfaceDecorationsAt([lever], { x: 5, z: 4 })).toEqual([]);
    // Where `at` says it is now.
    expect(surfaceDecorationsAt(objects, { x: 6, z: 6 }, (o) => (o.id === "f" ? { x: 6, z: 6 } : o)).map((o) => o.id)).toEqual(["f"]);
  });

  it("clickedDecoration: a billboard hit by id, a wall one from its open side only, the last usable first", () => {
    expect(clickedDecoration(objects, { cell: { x: 7, z: 5 }, entityId: "b" }, { x: 7, z: 7 })?.id).toBe("b");
    expect(clickedDecoration([...objects, { id: "m", kind: "monster", x: 1, z: 1, props: {} }], { cell: { x: 1, z: 1 }, entityId: "m" }, player)).toBeUndefined();
    expect(clickedDecoration(objects, { cell: { x: 5, z: 4 } }, { x: 5, z: 8 })?.id).toBe("w");
    expect(clickedDecoration(objects, { cell: { x: 5, z: 4 } }, { x: 9, z: 5 })?.id).toBe("w"); // beside, on the open half-plane
    expect(clickedDecoration(objects, { cell: { x: 5, z: 4 } }, { x: 5, z: 2 })).toBeUndefined(); // behind the wall
    expect(clickedDecoration(objects, { cell: { x: 6, z: 5 } }, { x: 6, z: 8 })?.id).toBe("c");
    expect(clickedDecoration(objects, { cell: { x: 6, z: 5 } }, { x: 6, z: 8 }, { usable: (o) => o.id === "f" })?.id).toBe("f");
    expect(clickedDecoration(objects, { cell: { x: 6, z: 5 } }, { x: 6, z: 8 }, { usable: () => false })?.id).toBe("c");
    expect(clickedDecoration(objects, { cell: { x: 1, z: 1 } }, player)).toBeUndefined();
  });

  it("clickedDecoration: overlapping decorations on one face click the last in the list; reordering flips it", () => {
    const a = deco("a", 6, 5, { display: "floor" });
    const b = deco("b", 6, 5, { display: "floor" });
    const click = (list: PlacedObject[], opts = {}, hit: { cell: { x: number; z: number }; entityId?: string } = { cell: { x: 6, z: 5 } }) => clickedDecoration(list, hit, { x: 6, z: 8 }, opts)?.id;
    expect(click([a, b])).toBe("b");
    expect(click([b, a])).toBe("a"); // "send to top" on a
    expect(click([a, b], { usable: (o: PlacedObject) => o.id === "a" })).toBe("a"); // the later one is rejected
    const w1 = deco("w1", 5, 5, { display: "wall" }, 2);
    const w2 = deco("w2", 5, 5, { display: "wall" }, 2);
    expect(click([w1, w2], {}, { cell: { x: 5, z: 4 } })).toBe("w2");
    expect(click([w1, w2], {}, { cell: { x: 5, z: 4 } })).not.toBe("w1");
    // A direct billboard hit ignores the order.
    expect(click([a, b], {}, { cell: { x: 6, z: 5 }, entityId: "a" })).toBe("a");
  });

  it("signClickReads: interact and both read, adjacent does not; Repeats, Max reads and destroyed", () => {
    expect(signClickReads(deco("s", 0, 0))).toBe(true); // no Read on: interact
    expect(signClickReads(deco("s", 0, 0, { readOn: "both" }))).toBe(true);
    expect(signClickReads(deco("s", 0, 0, { readOn: "adjacent" }))).toBe(false);
    expect(signClickReads(deco("s", 0, 0, { readOn: "bogus" }))).toBe(true);
    expect(signClickReads(deco("s", 0, 0, { repeat: false }), { reads: 1 })).toBe(false);
    expect(signClickReads(deco("s", 0, 0, { repeat: false }), { reads: 0 })).toBe(true);
    expect(signClickReads(deco("s", 0, 0, { maxReads: 2 }), { reads: 1 })).toBe(true);
    expect(signClickReads(deco("s", 0, 0, { maxReads: 2 }), { reads: 2 })).toBe(false);
    expect(signClickReads(deco("s", 0, 0), { destroyed: true })).toBe(false);
    expect(signClickReads(deco("t", 0, 0, { type: "table" }))).toBe(false);
  });
});

describe("smashTarget", () => {
  const deco = (props: Record<string, unknown> = {}, kind: PlacedObject["kind"] = "decoration"): PlacedObject => ({ id: "c", kind, x: 1, z: 1, props: { type: "crate", destructible: true, hp: 3, ...props } });
  it("gives the id for destructible furniture on an interact outcome with damage on", () => {
    expect(smashTarget("interact", deco(), undefined, 1)).toBe("c");
    expect(smashTarget("interact", deco(), { destroyed: false }, 2)).toBe("c");
    expect(smashTarget("interact", deco({ type: "sign", notes: "Hi" }), undefined, 1)).toBe("c");
  });
  it("gives nothing when damage is off", () => {
    expect(smashTarget("interact", deco(), undefined, 0)).toBeUndefined();
    expect(smashTarget("interact", deco(), undefined, NaN)).toBeUndefined();
  });
  it("gives nothing for any other outcome", () => {
    for (const k of ["inspect", "item", "disarm", "attack", "too-far", "out-of-reach", "ignore"] as const) expect(smashTarget(k, deco(), undefined, 1)).toBeUndefined();
  });
  it("gives nothing for non-destructible furniture, other objects, destroyed furniture or nothing", () => {
    expect(smashTarget("interact", deco({ destructible: false }), undefined, 1)).toBeUndefined();
    expect(smashTarget("interact", deco({}, "loot"), undefined, 1)).toBeUndefined();
    expect(smashTarget("interact", deco({}, "monster"), undefined, 1)).toBeUndefined();
    expect(smashTarget("interact", deco({}, "trap"), undefined, 1)).toBeUndefined();
    expect(smashTarget("interact", deco(), { destroyed: true }, 1)).toBeUndefined();
    expect(smashTarget("interact", undefined, undefined, 1)).toBeUndefined();
  });
});
