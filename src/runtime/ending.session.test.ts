/** Endings and monster drops in a session: what the host hears, in which order. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const items: ItemDef[] = [{ id: "key", name: "brass key", sprite: "k", kind: "key", valueTier: 0, slots: 1, value: 1 }];
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });

/** Open 8×8, the party at 2,2 facing north. */
async function setup(objects: PlacedObject[], hp = 40) {
  const l = createLevel("A", 8, 8);
  l.cells.solid.fill(0);
  l.objects.push(...objects);
  const r = await makeSession({ levels: [l], items, party: { maxHp: hp, stats: { ac: 30, attackBonus: 30 } } });
  await r.s.ready;
  const heard: string[] = [];
  for (const k of ["floor", "monster", "ending", "death"] as const) r.s.on(k, () => heard.push(k));
  return { ...r, heard, levelId: l.id };
}

describe("endings", () => {
  it("stepping on one tells the host which it is; the game goes on until the host stops it", async () => {
    const { s, levelId } = await setup([trap("e", "ending", 2, 1, { name: "Escaped", message: "You see the sky." })]);
    const got: unknown[] = [];
    s.on("ending", (e) => got.push(e));
    await s.act("moveForward");
    expect(got).toEqual([{ levelId, turn: 1, id: "e", name: "Escaped", message: "You see the sky.", text: "The end: Escaped" }]);
    expect(await s.act("wait")).toBe(true);
    s.destroy();
  });

  it("the dead reach none", async () => {
    const { s, heard } = await setup([trap("e", "ending", 6, 6), trap("n", "gas", 6, 5)], 1);
    s.setHp(0);
    s.fire("e");
    expect(heard).not.toContain("ending");
    s.destroy();
  });
});

describe("monster drops", () => {
  it("land before the kill is told, can be picked up, and come back from the floor", async () => {
    const goblin: PlacedObject = { id: "g", kind: "monster", x: 2, z: 1, props: { type: "goblin", hitDice: "1", damage: "1", armourClass: 7, behaviour: "static", dropItemIds: ["key"] } };
    const { s, heard, fake } = await setup([goblin]);
    let dropped: string[] | undefined;
    s.on("monster", (e) => { dropped = e.dropped?.map((f) => f.item.uid); });
    for (let i = 0; i < 20 && !dropped; i++) await s.act("moveForward");
    expect(heard.slice(-2)).toEqual(["floor", "monster"]);
    expect(dropped).toHaveLength(1);
    expect(fake.calls.addItems.slice(-1)[0][1]).toEqual({ tossFrom: { x: 2.5, z: 1.5 } });
    expect(s.floorItems().map((f) => f.item.uid)).toEqual(dropped);
    s.pickUp(dropped!);
    expect(s.inventory().map((e) => e.defId)).toEqual(["key"]);
    s.destroy();
  });
});
