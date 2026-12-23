import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";
import { load } from "./index";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

type Fake = Awaited<ReturnType<typeof makeSession>>["fake"];
/** Two open 8x8 levels "A" and "B". */
function levels() {
  return ["A", "B"].map((id) => {
    const l = createLevel(id, 8, 8);
    l.id = id;
    l.cells.solid.fill(0);
    return l;
  });
}
const lastBump = (fake: Fake) => fake.calls.setBumpAmount[fake.calls.setBumpAmount.length - 1]?.[0];

describe("setBumpAmount / getBumpAmount (session)", () => {
  it("a level is built with graphics.bumpAmount and gets no override until the host sets one", async () => {
    const { s, fake } = await makeSession({ graphics: { bumpAmount: 0.25 } as never });
    await s.ready;
    expect(fake.built[0].graphics?.bumpAmount).toBe(0.25);
    expect(fake.calls.setBumpAmount).toEqual([]);
    expect(s.getBumpAmount()).toBe(0.25);
    s.destroy();
  });

  it("getBumpAmount: the override, else graphics.bumpAmount (clamped), else 1", async () => {
    const a = await makeSession({ graphics: {} as never });
    expect(a.s.getBumpAmount()).toBe(1);
    a.s.setBumpAmount(0.7);
    expect(a.s.getBumpAmount()).toBe(0.7);
    a.s.destroy();
    const b = await makeSession({ graphics: { bumpAmount: 9 } as never });
    expect(b.s.getBumpAmount()).toBe(2);
    b.s.destroy();
  });

  it("applies at once, clamps, and lasts across a level change and restart()", async () => {
    const { s, fake } = await makeSession({ levels: levels(), graphics: { bumpAmount: 1 } as never });
    await s.ready;
    s.setBumpAmount(0.5);
    expect(fake.calls.setBumpAmount).toEqual([[0.5]]);
    s.setBumpAmount(5);
    expect(lastBump(fake)).toBe(2);
    expect(s.getBumpAmount()).toBe(2);
    await s.teleport("B", 1, 1);
    expect(fake.built).toHaveLength(2);
    expect(fake.calls.setBumpAmount).toHaveLength(3);
    expect(lastBump(fake)).toBe(2);
    s.setBumpAmount(-1);
    await s.restart();
    expect(fake.built.length).toBeGreaterThan(2);
    expect(lastBump(fake)).toBe(0);
    expect(s.getBumpAmount()).toBe(0);
    s.destroy();
  });

  it("set before the first level is built, it is applied to that build", async () => {
    const { s, fake } = await makeSession({ graphics: {} as never });
    s.setBumpAmount(0.3);
    await s.ready;
    expect(lastBump(fake)).toBe(0.3);
    s.destroy();
  });

  it("throws a readable Error unless the amount is a finite number", async () => {
    const { s, fake } = await makeSession();
    await s.ready;
    for (const bad of ["x", NaN, Infinity, null, undefined, {}]) {
      expect(() => s.setBumpAmount(bad as never)).toThrow(/^Roguelike: setBumpAmount\(amount\) needs a finite number/);
    }
    expect(fake.calls.setBumpAmount).toEqual([]);
    s.destroy();
  });
});

describe("load() bump options", () => {
  const container = {} as HTMLElement;
  it("rejects a graphics.bumpAmount that isn't a finite number", async () => {
    await expect(load({} as never, { container, graphics: { bumpAmount: "x" as never } }))
      .rejects.toThrow(/^Roguelike\.load: graphics\.bumpAmount must be a number from 0 to 2 \(got string\)$/);
    await expect(load({} as never, { container, graphics: { bumpAmount: NaN } }))
      .rejects.toThrow(/^Roguelike\.load: graphics\.bumpAmount must be a number from 0 to 2 \(got NaN\)$/);
  });
  it("rejects a texturePack.height that isn't a string", async () => {
    await expect(load({} as never, { container, texturePack: { image: "a.png", json: "a.json", height: 3 as never } }))
      .rejects.toThrow(/^Roguelike\.load: texturePack\.height must be a URL string \(got number\)$/);
  });
});
