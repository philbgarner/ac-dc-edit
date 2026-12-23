import { describe, expect, it } from "vitest";
import { createLevel } from "../model/ops";
import type { PlacedObject } from "../model/types";
import { createSimulator } from "../traps/simulate";
import { makeRng } from "atomic-core";
import { asLeft, droppedPieces, withPieces } from "./asLeft";
import { DEFAULT_DROPPED_FURNITURE } from "../traps/registry";

const chest = (id: string, x: number, z: number): PlacedObject => ({ id, kind: "loot", x, z, props: { type: "chest", gold: "5", gems: "0", items: "" } });

function setup() {
  const l = createLevel("T", 8, 8);
  l.cells.solid.fill(0);
  l.objects = [chest("c", 3, 3), { id: "m", kind: "monster", x: 5, z: 5, props: { hitDice: "1" } }];
  return { l, sim: createSimulator(l, makeRng(1)) };
}

describe("asLeft", () => {
  it("leaves a fresh level alone", () => {
    const { l, sim } = setup();
    expect(asLeft(l, sim).objects).toEqual(l.objects);
  });

  it("gives opened containers the opened sprite", () => {
    const { l, sim } = setup();
    sim.step({ turn: 1, player: { x: 3, z: 4 }, prev: { x: 3, z: 4 }, interact: { x: 3, z: 3 } });
    const c = asLeft(l, sim).objects.find((o) => o.id === "c")!;
    expect(c.props.sprite).toBe("SB_LOOT_OPEN");
  });

  it("puts living monsters where they last stood and leaves slain ones out", () => {
    const l = createLevel("T", 8, 8);
    l.cells.solid.fill(0);
    l.objects = [
      { id: "m", kind: "monster", x: 5, z: 5, props: { hitDice: "8", behaviour: "chase", sightRange: 10, leash: 0 } },
      { id: "dead", kind: "monster", x: 1, z: 6, props: { hitDice: "1", armourClass: -50 } },
    ];
    const sim = createSimulator(l, makeRng(1));
    const at = { x: 1, z: 5 };
    // A party that hits on anything but a natural 1 and always kills.
    const party = { ac: 9, attackBonus: 99, damage: "9", down: false };
    for (let t = 1; t < 20 && sim.monsterAt({ x: 1, z: 6 }); t++) sim.step({ turn: t, player: at, prev: at, attack: { x: 1, z: 6 }, party });
    const out = asLeft(l, sim).objects;
    const m = sim.monsterState("m")!;
    expect(m.x).not.toBe(5);
    expect(out.find((o) => o.id === "m")).toMatchObject({ x: m.x, z: m.z });
    expect(out.find((o) => o.id === "dead")).toBeUndefined();
  });

  it("doesn't add floor items as level objects (the session draws those)", () => {
    const { l, sim } = setup();
    sim.dropItems([{ uid: "u", defId: null, name: "x", sprite: "", kind: "junk", valueTier: 0, value: 0, slots: 1 }], { x: 1, z: 1 }, { x: 1, z: 0 });
    expect(asLeft(l, sim).objects).toHaveLength(l.objects.length);
  });
});

describe("asLeft with no opened sprite", () => {
  it("keeps null so a looted chest with no Opened sprite stays gone", () => {
    const { l, sim } = setup();
    l.objects[0].props.openedSprite = null;
    sim.step({ turn: 1, player: { x: 3, z: 4 }, prev: { x: 3, z: 4 }, interact: { x: 3, z: 3 } });
    expect(asLeft(l, sim).objects.find((o) => o.id === "c")!.props.sprite).toBeNull();
  });
});

describe("asLeft with illusory walls", () => {
  it("a dispelled wall stays gone; an untouched one is left alone", () => {
    const l = createLevel("T", 8, 8);
    l.cells.solid.fill(0);
    const wall = (id: string, x: number): PlacedObject => ({ id, kind: "trap", trapType: "illusoryWall", x, z: 3, props: { dispelledBy: "touch", hidden: true } });
    l.objects = [wall("w1", 3), wall("w2", 5)];
    const sim = createSimulator(l, makeRng(1));
    expect(asLeft(l, sim).objects).toEqual(l.objects);
    sim.patchState("w1", { enabled: false });
    const out = asLeft(l, sim).objects;
    expect(out.find((o) => o.id === "w1")!.props.startsEnabled).toBe(false);
    expect(out.find((o) => o.id === "w2")).toBe(l.objects[1]);
  });

  it("a re-hidden Starts revealed wall writes startsRevealed false (and startsEnabled true); an opened one startsEnabled false", () => {
    const l = createLevel("T", 8, 8);
    l.cells.solid.fill(0);
    const wall = (id: string, x: number, props: Record<string, unknown>): PlacedObject => ({ id, kind: "trap", trapType: "illusoryWall", x, z: 3, props: { dispelledBy: "touch", ...props } });
    l.objects = [wall("hid", 3, { startsEnabled: false, startsRevealed: true }), wall("bar", 5, { startsRevealed: true })];
    const sim = createSimulator(l, makeRng(1));
    expect(asLeft(l, sim).objects).toEqual(l.objects);
    sim.patchState("hid", { enabled: true });
    sim.bump({ x: 5, z: 3 }, 1);
    const out = asLeft(l, sim).objects;
    expect(out.find((o) => o.id === "hid")!.props).toMatchObject({ startsEnabled: true, startsRevealed: false });
    expect(out.find((o) => o.id === "bar")!.props).toMatchObject({ startsEnabled: false, startsRevealed: false });
  });
});

describe("asLeft with destructible furniture", () => {
  const crate = (id: string, x: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z: 2, props: { type: "crate", sprite: "crate", destructible: true, hp: 3, ...props } });
  function setupCrates() {
    const l = createLevel("T", 8, 8);
    l.cells.solid.fill(0);
    l.objects = [
      crate("bare", 1), crate("debris", 2, { destroyedSprite: "rubble" }), crate("none", 3, { destroyedSprite: null }),
      crate("hurt", 4, { damagedSprite: "cracked" }), crate("hurtPlain", 5), crate("fresh", 6, { damagedSprite: "cracked" }),
    ];
    return { l, sim: createSimulator(l, makeRng(1)) };
  }

  it("shows the low HP sprite at each stage of placed furniture (low replaces damaged; destroyed with no sprite is gone)", () => {
    const { l } = setupCrates();
    l.objects.push(crate("low", 7, { lowHpSprite: "lowart", damagedSprite: "cracked", lowHpThreshold: 0.34 }));
    const sim = createSimulator(l, makeRng(1));
    const sprite = () => asLeft(l, sim).objects.find((o) => o.id === "low")?.props.sprite;
    expect(sprite()).toBe("crate");
    sim.patchState("low", { hp: 2 });
    expect(sprite()).toBe("cracked");
    sim.patchState("low", { hp: 1 });
    expect(sprite()).toBe("lowart");
    sim.patchState("low", { hp: 3 }); // repaired
    expect(sprite()).toBe("crate");
    sim.patchState("low", { destroyed: true });
    expect(sprite()).toBeUndefined();
  });

  it("leaves out a destroyed piece with no destroyed sprite (blank or none)", () => {
    const { l, sim } = setupCrates();
    for (const id of ["bare", "none"]) sim.patchState(id, { destroyed: true });
    const ids = asLeft(l, sim).objects.map((o) => o.id);
    expect(ids).not.toContain("bare");
    expect(ids).not.toContain("none");
  });

  it("shows a destroyed sprite that no longer blocks", () => {
    const { l, sim } = setupCrates();
    sim.patchState("debris", { destroyed: true });
    expect(asLeft(l, sim).objects.find((o) => o.id === "debris")!.props).toMatchObject({ sprite: "rubble", blocksMove: false, destroyed: true });
  });

  it("shows the damaged sprite once hurt, and keeps the normal one with none set or at full HP", () => {
    const { l, sim } = setupCrates();
    sim.patchState("hurt", { hp: 2 });
    sim.patchState("hurtPlain", { hp: 1 });
    const out = asLeft(l, sim).objects;
    expect(out.find((o) => o.id === "hurt")!.props.sprite).toBe("cracked");
    expect(out.find((o) => o.id === "hurtPlain")!.props.sprite).toBe("crate");
    expect(out.find((o) => o.id === "fresh")).toBe(l.objects[5]);
  });
});

describe("asLeft: falling block pieces", () => {
  const F = (over: Record<string, unknown> = {}) => ({ ...structuredClone(DEFAULT_DROPPED_FURNITURE), ...over });
  const block = (props: Record<string, unknown> = {}): PlacedObject =>
    ({ id: "blk", kind: "trap", trapType: "fallingBlock", x: 4, z: 4, props: { furniture: F(), sprite: "rock", saveVs: "none", damage: "1", rearm: "always", ...props } });
  const level = (b: PlacedObject) => {
    const l = createLevel("T", 8, 8);
    l.cells.solid.fill(0);
    l.objects = [b, { id: "nd", kind: "trap", trapType: "needle", x: 4, z: 4, props: { damage: "5", saveVs: "none", rearm: "always" } }];
    return l;
  };
  const ids = (objects: PlacedObject[]) => objects.map((o) => o.id);

  it("is absent until the block has fallen, then appears with the block's sprite", () => {
    const l = level(block());
    const sim = createSimulator(l, makeRng(1));
    expect(asLeft(l, sim).objects.some((o) => o.id === "blk~seal")).toBe(false);
    sim.fire("blk", 1, { x: 1, z: 1 });
    const piece = asLeft(l, sim).objects.find((o) => o.id === "blk~seal")!;
    expect(piece).toMatchObject({ kind: "decoration", x: 4, z: 4, props: { sprite: "rock", name: "Fallen block", blocksMove: true } });
  });

  it("withPieces adds every standing piece (numbered), and leaves the level alone when there are none", () => {
    const at = new Map([["blk~seal", { x: 6, z: 4 }]]);
    const l = level(block({ furniture: F({ blocksMove: false }) }));
    const sim = createSimulator(l, makeRng(1), [], { furnitureAt: (id) => at.get(id) });
    expect(withPieces(l, sim)).toBe(l);
    sim.fire("blk", 1, { x: 1, z: 1 });
    sim.fire("blk", 2, { x: 1, z: 1 }); // ~seal was pushed to (6,4): it stays
    expect(ids(withPieces(l, sim).objects)).toEqual(["blk", "nd", "blk~seal", "blk~seal2"]);
    expect(withPieces(l, sim).objects.every((o) => !o.id.includes("~seal") || (o.x === 4 && o.z === 4))).toBe(true); // at the block's cell
    // The newest piece waits on the party's push-aside move; older ones always draw.
    expect(ids(withPieces(l, sim, new Set(["blk"])).objects)).toEqual(["blk", "nd", "blk~seal"]);
    // A piece removed by a debugger is left out.
    sim.patchState("blk", { sealed: false });
    expect(ids(withPieces(l, sim).objects)).toEqual(["blk", "nd", "blk~seal"]);
  });

  it("a pushed piece is placed at its live position", () => {
    const l = level(block({ furniture: F({ blocksMove: false }) }));
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 1, z: 1 });
    const positions = new Map([["blk~seal", { x: 6, z: 4 }]]);
    expect(asLeft(l, sim, { positions }).objects.find((o) => o.id === "blk~seal")).toMatchObject({ x: 6, z: 4 });
  });

  it("a destroyed piece shows its destroyedSprite (not blocking), or is gone", () => {
    for (const [destroyedSprite, shown] of [["", false], ["rubble_x", true]] as const) {
      const l = level(block({ furniture: F({ destructible: true, hp: 2, destroyedSprite }) }));
      const sim = createSimulator(l, makeRng(1));
      sim.fire("blk", 1, { x: 1, z: 1 });
      sim.fire("nd", 2, { x: 1, z: 1 });
      expect(sim.furnitureState("blk~seal")?.destroyed).toBe(true);
      const piece = asLeft(l, sim).objects.find((o) => o.id === "blk~seal");
      if (!shown) expect(piece).toBeUndefined();
      else expect(piece?.props).toMatchObject({ sprite: "rubble_x", blocksMove: false, destroyed: true });
    }
  });

  it("a damaged piece shows its damagedSprite", () => {
    const l = level(block({ furniture: F({ destructible: true, hp: 9, damagedSprite: "cracked" }) }));
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 1, z: 1 });
    sim.fire("nd", 2, { x: 1, z: 1 });
    expect(asLeft(l, sim).objects.find((o) => o.id === "blk~seal")?.props.sprite).toBe("cracked");
  });

  it("a piece shows its low HP sprite at or below the threshold, then debris; the cached piece keeps the props", () => {
    const l = level(block({ furniture: F({ destructible: true, hp: 10, lowHpSprite: "low", lowHpThreshold: 0.5, damagedSprite: "cracked", destroyedSprite: "rubble_x" }) }));
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 1, z: 1 });
    const piece = () => asLeft(l, sim).objects.find((o) => o.id === "blk~seal");
    expect(piece()?.props.sprite).not.toBe("low");
    sim.patchState("blk~seal", { hp: 9 });
    expect(piece()?.props.sprite).toBe("cracked");
    sim.patchState("blk~seal", { hp: 5 });
    expect(piece()?.props.sprite).toBe("low");
    expect(droppedPieces(l, sim)[0].props).toMatchObject({ lowHpSprite: "low", lowHpThreshold: 0.5 });
    sim.patchState("blk~seal", { destroyed: true });
    expect(piece()?.props).toMatchObject({ sprite: "rubble_x", destroyed: true });
  });

  it("withPieces and droppedPieces only visit pieceIds, respect withoutNewest, and reuse the same piece object across calls", () => {
    const l = level(block({ damage: "0", furniture: F({ destructible: true, hp: 1, destroyedSprite: "" }) }));
    const sim = createSimulator(l, makeRng(1));
    for (let t = 1; t <= 30; t++) sim.fire("blk", t, { x: 1, z: 1 }); // each fall crushes the one before
    expect(sim.pieceIds("blk")).toEqual(["blk~seal29", "blk~seal30"]);
    expect(ids(droppedPieces(l, sim))).toEqual(["blk~seal29", "blk~seal30"]);
    expect(ids(droppedPieces(l, sim, new Set(["blk"])))).toEqual(["blk~seal29"]);
    const a = droppedPieces(l, sim), b = withPieces(l, sim).objects.filter((o) => o.id.includes("~seal"));
    expect(b[0]).toBe(a[0]);
    expect(b[1]).toBe(a[1]);
    // Only the pieces the sim visits are asked about (stub: a block that has dropped a million).
    const asked: string[] = [];
    const stub = {
      stateOf: () => ({ pieces: 1_000_000 }) as never,
      pieceIds: () => ["blk~seal1000000"],
      furnitureState: (id: string) => { asked.push(id); return { hp: 1, maxHp: 1, destroyed: false }; },
    };
    expect(ids(droppedPieces(l, stub))).toEqual(["blk~seal1000000"]);
    expect(asked).toEqual(["blk~seal1000000"]);
  });

  it("asLeft doesn't mutate the cached piece", () => {
    const l = level(block({ furniture: F({ destructible: true, hp: 9, damagedSprite: "cracked", destroyedSprite: "rubble_x" }) }));
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 1, z: 1 });
    const cached = droppedPieces(l, sim)[0];
    const before = structuredClone(cached);
    sim.fire("nd", 2, { x: 1, z: 1 }); // damaged
    expect(asLeft(l, sim, { positions: new Map([["blk~seal", { x: 6, z: 4 }]]) }).objects.find((o) => o.id === "blk~seal")).toMatchObject({ x: 6, props: { sprite: "cracked" } });
    sim.fire("nd", 3, { x: 1, z: 1 }); // destroyed (5 + 5 damage): debris
    expect(asLeft(l, sim).objects.find((o) => o.id === "blk~seal")?.props).toMatchObject({ sprite: "rubble_x", destroyed: true });
    expect(droppedPieces(l, sim)[0]).toBe(cached);
    expect(cached).toEqual(before);
  });

  it("no piece with Dropped furniture None", () => {
    const l = level(block({ furniture: null }));
    const sim = createSimulator(l, makeRng(1));
    sim.fire("blk", 1, { x: 1, z: 1 });
    expect(ids(asLeft(l, sim).objects)).toEqual(["blk", "nd"]);
  });
});

describe("asLeft: dormant monsters", () => {
  function dormantLevel() {
    const l = createLevel("T", 8, 8);
    l.cells.solid.fill(0);
    l.objects = [
      { id: "a", kind: "monster", x: 2, z: 2, props: { hitDice: "1", dormant: "absent" } },
      { id: "i", kind: "monster", x: 4, z: 4, props: { hitDice: "1", dormant: "inert" } },
      { id: "r", kind: "trap", trapType: "receiver", x: 7, z: 7, props: { channel: "wake", rearm: "always" } },
    ];
    l.links = [{ id: "k1", from: "r", to: "a", action: "activate" }, { id: "k2", from: "r", to: "i", action: "activate" }];
    return l;
  }

  it("an absent one is left out and an inert one stays (without idle sway); once released both are present as placed", () => {
    const l = dormantLevel();
    const sim = createSimulator(l, makeRng(1));
    const before = asLeft(l, sim).objects;
    expect(before.find((o) => o.id === "a")).toBeUndefined();
    expect(before.find((o) => o.id === "i")).toMatchObject({ x: 4, z: 4, props: { sway: false } });
    sim.fire("r", 1, { x: 0, z: 0 });
    const after = asLeft(l, sim).objects;
    expect(after.find((o) => o.id === "a")).toEqual(l.objects[0]);
    expect(after.find((o) => o.id === "i")).toEqual(l.objects[1]);
  });
});
