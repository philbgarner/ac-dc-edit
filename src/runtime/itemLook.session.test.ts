import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, Level, PlacedObject } from "../model/types";
import type { ItemFound } from "../traps/simulate";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const glow = { id: "fx1", type: "glow" as const, enabled: true, params: {} };
const items: ItemDef[] = [
  { id: "sword", name: "sword", sprite: "", kind: "treasure", valueTier: 1, slots: 1, tint: "#ff0000", tintStrength: 0.5, effects: [glow] },
  { id: "plain", name: "plain", sprite: "", kind: "treasure", valueTier: 1, slots: 1 },
];

function levels(): Level[] {
  const a = createLevel("A", 8, 8);
  a.id = "A";
  a.cells.solid.fill(0);
  a.objects.push(
    { id: "s", kind: "item", x: 2, z: 2, props: { itemId: "sword" } } as PlacedObject,
    { id: "p", kind: "item", x: 3, z: 2, props: { itemId: "plain" } } as PlacedObject,
    { id: "ps", kind: "playerStart", x: 5, z: 5, props: {} } as PlacedObject,
  );
  return [a];
}

describe("item look (session)", () => {
  it("floor items carry the catalogue look; items without one have none", async () => {
    const { s } = await makeSession({ levels: levels(), items });
    await s.ready;
    const floor = s.floorItems();
    const sword = floor.find((f) => f.item.uid === "placed_s")!.item;
    expect([sword.tint, sword.tintStrength, sword.effects?.length]).toEqual(["#ff0000", 0.5, 1]);
    expect(floor.find((f) => f.item.uid === "placed_p")!.item).not.toHaveProperty("tint");
    s.destroy();
  });

  it("pickUp then dropItems keeps the look; inventory carries it", async () => {
    const { s } = await makeSession({ levels: levels(), items });
    await s.ready;
    const [got] = s.pickUp(["placed_s"]);
    expect(got.tint).toBe("#ff0000");
    expect(s.inventory()[0]).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    const [placed] = s.dropItems([s.inventory()[0] as ItemFound]);
    expect(placed.item).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    expect(placed.item.effects).toHaveLength(1);
    s.destroy();
  });

  it("cleans a host-supplied look at dropItems", async () => {
    const { s } = await makeSession({ levels: levels(), items });
    await s.ready;
    const base = { defId: null, name: "x", sprite: "", kind: "junk", valueTier: 0, value: 0, slots: 1 };
    const [bad] = s.dropItems([{ ...base, uid: "h1", tint: "red", tintStrength: 3, effects: [{ type: "explode" }] } as unknown as ItemFound]);
    expect(bad.item).not.toHaveProperty("tint");
    expect(bad.item).not.toHaveProperty("tintStrength");
    expect(bad.item).not.toHaveProperty("effects");
    const many = Array.from({ length: 20 }, () => ({ type: "flicker" }));
    const [ok] = s.dropItems([{ ...base, uid: "h2", tint: "#00FF00", effects: many } as unknown as ItemFound]);
    expect(ok.item.tint).toBe("#00ff00");
    expect(ok.item.effects).toHaveLength(8);
    s.destroy();
  });
});
