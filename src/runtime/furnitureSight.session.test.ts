/**
 * Furniture with Blocks vision: sight stops at it for monster
 * notice, click and hover reach, checkpoint range and detect magic, whether or not it blocks movement.
 */
import { describe, expect, it, vi } from "vitest";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { DEFAULT_DROPPED_FURNITURE, OBJECT_PARAMS, defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (w = 8, h = 8): Level => {
  const lv = createLevel("A", w, h);
  lv.cells.solid.fill(0);
  return lv;
};
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const deco = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "decoration", x, z, props: { ...defaultProps(OBJECT_PARAMS.decoration), type: "bookcase", name: "Bookcase", ...props } });
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const monster = (x: number, z: number): PlacedObject =>
  ({ id: "m", kind: "monster", x, z, props: { hitDice: "8", behaviour: "chase", sightRange: 10, leash: 0 } });
const scroll: ItemDef = { id: "scroll", name: "Scroll of detect magic", sprite: "", kind: "consumable", valueTier: 1, slots: 1, use: { detectMagic: true, text: "You read the scroll." } };

/** Party at (2,2) facing north; `objects` on an open 8x8 level. */
async function setup(objects: PlacedObject[], start = { x: 2, z: 2 }, level = open()) {
  level.objects.push(...objects);
  const { s, fake } = await makeSession({ levels: [level], start, items: [scroll] });
  await s.ready;
  const wait = async (n = 6) => { for (let i = 0; i < n; i++) await s.act("wait"); };
  const mon = () => s.inspect().monsters.find((k) => k.id === "m")!.state;
  return { s, fake, wait, mon, level };
}

describe("monsters and Blocks vision", () => {
  it("a monster can't notice the party through a vision-blocking bookcase; without the flag it does", async () => {
    const blocked = await setup([deco("b", 2, 4, { blocksVision: true }), monster(2, 6)]);
    await blocked.wait();
    expect(blocked.mon().alerted).toBe(false);
    expect(blocked.mon().z).toBe(6);
    blocked.s.destroy();
    const plain = await setup([deco("b", 2, 4), monster(2, 6)]);
    await plain.wait();
    expect(plain.mon().alerted).toBe(true);
    plain.s.destroy();
  });

  it("blocks sight with Blocks movement off too", async () => {
    const { s, wait, mon } = await setup([deco("b", 2, 4, { blocksVision: true, blocksMove: false }), monster(2, 6)]);
    await wait();
    expect(mon().alerted).toBe(false);
    s.destroy();
  });

  it("an adjacent monster still sees the party, even with the piece on its own cell", async () => {
    const { s, wait, mon } = await setup([deco("b", 2, 3, { blocksVision: true, blocksMove: false }), monster(2, 3)]);
    await wait(2);
    expect(mon().alerted).toBe(true);
    s.destroy();
  });

  it("the monster sees again once the piece is destroyed", async () => {
    const { s, wait, mon } = await setup([deco("b", 2, 4, { blocksVision: true, destructible: true, hp: 1, destroyedSprite: "" }), monster(2, 6)]);
    await wait(3);
    expect(mon().alerted).toBe(false);
    s.applyDamage("b", 5);
    await settle();
    await wait();
    expect(mon().alerted).toBe(true);
    s.destroy();
  });

  it("a pushed piece blocks at its new cell and no longer at its old one", async () => {
    // Party (3,6)'s line to the monster at (1,4) passes (2,5): the piece's start; it is pushed to (2,4), off that line.
    const { s, wait, mon } = await setup([deco("b", 2, 5, { blocksVision: true, blocksMove: false }), monster(1, 4)], { x: 3, z: 6 });
    await wait(3);
    expect(mon().alerted).toBe(false);
    await s.teleport(s.getState().levelId!, 2, 6, 0);
    expect(await s.act("moveForward")).toBe(true); // pushes the piece to (2,4)
    await s.teleport(s.getState().levelId!, 3, 6, 0);
    await wait(3);
    expect(mon().alerted).toBe(true);
    s.destroy();
  });

  it("a falling block's dropped piece blocks sight with Blocks vision; the default piece does not", async () => {
    for (const [vision, alerted] of [[true, false], [false, true]] as const) {
      const furniture = { ...structuredClone(DEFAULT_DROPPED_FURNITURE), blocksVision: vision };
      const { s, wait, mon } = await setup([trap("blk", "fallingBlock", 2, 4, { furniture, damage: "0", saveVs: "none", rearm: "always" }), monster(2, 6)]);
      s.fire("blk");
      await settle();
      await wait();
      expect(mon().alerted, `vision ${vision}`).toBe(alerted);
      s.destroy();
    }
  });
});

describe("reach and Blocks vision", () => {
  const sign = (id: string, x: number, z: number) => deco(id, x, z, { type: "sign", name: "Plaque", notes: "Hi" });

  it("hover reaches a far sign only when no vision-blocking piece stands between; the piece itself stays reachable", async () => {
    const without = await setup([sign("sg", 2, 5), deco("b", 2, 4)]);
    without.fake.pick = () => ({ cx: 2, cz: 5, entityId: "sg" });
    expect(without.s.hoverAt(1, 1)).toMatchObject({ id: "sg", reachable: true });
    without.s.destroy();
    const { s, fake } = await setup([sign("sg", 2, 5), deco("b", 2, 4, { blocksVision: true, blocksMove: false })]);
    fake.pick = () => ({ cx: 2, cz: 5, entityId: "sg" });
    expect(s.hoverAt(1, 1)).toMatchObject({ id: "sg", reachable: false });
    fake.pick = () => ({ cx: 2, cz: 4, entityId: "b" });
    expect(s.hoverAt(1, 1)).toMatchObject({ id: "b", reachable: true });
    s.destroy();
  });

  it("a click on a far sign behind the piece does nothing; without it the sign is read", async () => {
    for (const [vision, reads] of [[true, 0], [false, 1]] as const) {
      const { s, fake } = await setup([sign("sg", 2, 5), deco("b", 2, 4, { blocksVision: vision })], { x: 2, z: 2 });
      let read = 0;
      s.on("broadcast", () => { read++; });
      fake.pick = () => ({ cx: 2, cz: 5, entityId: "sg" });
      s.clickAt(1, 1);
      await settle();
      await settle();
      expect(read, `vision ${vision}`).toBe(reads);
      s.destroy();
    }
  });

  it("a checkpoint behind the piece is not in range; without it the party is checkpointed", async () => {
    for (const [vision, saved] of [[true, false], [false, true]] as const) {
      const { s, wait } = await setup([trap("cp", "checkpoint", 2, 5, { range: 4 }), deco("b", 2, 4, { blocksVision: vision })]);
      await wait(2);
      expect(s.getLastCheckpoint() !== null, `vision ${vision}`).toBe(saved);
      s.destroy();
    }
  });

  it("detect magic does not find magic behind the piece", async () => {
    for (const [vision, found] of [[true, 0], [false, 1]] as const) {
      const { s } = await setup([trap("w", "illusoryWall", 2, 6, { dispelledBy: "detect magic" }), deco("b", 2, 4, { blocksVision: vision })]);
      const r = await s.detectMagic();
      expect(r.ok && r.found.length, `vision ${vision}`).toBe(found);
      s.destroy();
    }
  });
});
