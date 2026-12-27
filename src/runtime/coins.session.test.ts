/** Project.coins in play: placed piles, spilled coins and the pack draw the project's coin sprites. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const coins = { bands: [{ upTo: 10, sprite: "few" }, { upTo: 50, sprite: "some" }], lots: "heap" };

async function setup(over: Record<string, unknown> = {}) {
  const lv = createLevel("A", 8, 8);
  lv.id = "A";
  lv.cells.solid.fill(0);
  lv.objects.push(
    { id: "p", kind: "item", x: 2, z: 1, props: { itemId: "", gold: 40 } },
    { id: "own", kind: "item", x: 6, z: 6, props: { itemId: "", gold: 5, sprite: "mine" } },
  );
  const { s } = await makeSession({ levels: [lv], rng: () => 0.5, coins, ...over });
  await s.ready;
  return s;
}

describe("coin sprites in play", () => {
  it("placed piles, and the pack as it fills", async () => {
    const s = await setup();
    const floor = s.floorItems().map((f) => f.item.sprite);
    expect(floor).toEqual(["some", "mine"]);
    s.giveCoins(10);
    const pack = () => s.inventory().filter((e) => e.kind === "coins").map((e) => [e.amount, e.sprite]);
    expect(pack()).toEqual([[10, "few"]]);
    s.giveCoins(41);
    expect(pack()).toEqual([[51, "heap"]]);
    s.destroy();
  });

  it("without any, the item sheet's", async () => {
    const s = await setup({ coins: undefined });
    expect(s.floorItems()[0]!.item.sprite).toBe("items/0030 few gold coins");
    s.destroy();
  });
});
