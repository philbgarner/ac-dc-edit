/** giveCoins and takeItem in a session: what a shop does to the pack. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef } from "../model/types";
import type { SessionEvents } from "./session";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const item = (id: string, more: Partial<ItemDef> = {}): ItemDef => ({ id, name: id, sprite: "", kind: "treasure", valueTier: 0, slots: 1, value: 1, ...more });
const items = [item("club", { gear: { slot: "weapon", attackBonus: 2 } }), item("cellar key", { kind: "key" })];

async function setup() {
  const { s } = await makeSession({ levels: [createLevel("A", 8, 8)], items });
  await s.ready;
  const inv: SessionEvents["inventory"][] = [];
  const log: string[] = [];
  s.on("inventory", (e) => inv.push(e));
  s.on("log", (l) => log.push(l.text));
  const gold = () => s.inventory().filter((e) => e.kind === "coins").map((e) => e.amount);
  return { s, inv, log, gold };
}

describe("giveCoins", () => {
  it("fills the coin slots without a turn or a log line, and says how much went in", async () => {
    const { s, inv, log, gold } = await setup();
    expect(s.giveCoins(30)).toBe(30);
    expect(s.giveCoins(12)).toBe(12);
    expect(gold()).toEqual([42]);
    expect(inv.map((e) => [e.reason, e.added.length, e.changed.length])).toEqual([["give", 1, 0], ["give", 0, 1]]);
    expect(s.giveCoins(20000)).toBe(15958);
    expect(gold()).toEqual(Array.from({ length: 16 }, () => 1000));
    expect(s.giveCoins(1)).toBe(0);
    expect(inv).toHaveLength(3);
    expect(log).toEqual([]);
    expect(s.getState().turn).toBe(0);
    s.destroy();
  });
  it("refuses anything but a whole number of at least 1", async () => {
    const { s } = await setup();
    for (const bad of [0, -1, 1.5, NaN, "3"]) expect(() => s.giveCoins(bad as number)).toThrow(/giveCoins amount/);
    s.destroy();
  });
});

describe("takeItem", () => {
  it("takes an item away for good, keys and gear in use too, also while paused", async () => {
    const { s, inv, log } = await setup();
    const club = s.giveItem("club", { equip: true })!.uid;
    const key = s.giveItem("cellar key")!.uid;
    s.pause();
    inv.length = 0;
    expect(s.takeItem(club)).toMatchObject({ uid: club, defId: "club" });
    expect(s.getGear().attackBonus).toBe(0);
    expect(s.takeItem(key)).toMatchObject({ defId: "cellar key" });
    expect(s.inventory()).toEqual([]);
    expect(inv.map((e) => [e.reason, e.removed.length])).toEqual([["take", 1], ["take", 1]]);
    expect(s.floorItems()).toEqual([]);
    expect(log).toEqual([]);
    expect(s.takeItem(club)).toBeNull();
    expect(inv).toHaveLength(2);
    s.destroy();
  });
  it("takes part of a coin slot, or all of it, but never less than asked", async () => {
    const { s, gold } = await setup();
    s.giveCoins(50);
    const purse = s.inventory()[0].uid;
    expect(s.takeItem(purse, 51)).toBeNull();
    expect(gold()).toEqual([50]);
    expect(s.takeItem(purse, 20)).toMatchObject({ kind: "coins", amount: 20 });
    expect(gold()).toEqual([30]);
    expect(s.takeItem(purse)).toMatchObject({ amount: 30 });
    expect(gold()).toEqual([]);
    s.destroy();
  });
  it("refuses a bad uid or amount", async () => {
    const { s } = await setup();
    expect(() => s.takeItem(3 as unknown as string)).toThrow(/uid/);
    expect(() => s.takeItem("x", 0)).toThrow(/takeItem amount/);
    s.destroy();
  });
});
