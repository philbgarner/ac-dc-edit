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
const lastShade = (fake: Fake) => fake.calls.setCornerShading[fake.calls.setCornerShading.length - 1]?.[0];

describe("setCornerShading / getCornerShading (session)", () => {
  it("a level is built with graphics.cornerShading and gets no override until the host sets one", async () => {
    const { s, fake } = await makeSession({ graphics: { cornerShading: 0.4 } as never });
    await s.ready;
    expect(fake.built[0].graphics?.cornerShading).toBe(0.4);
    expect(fake.calls.setCornerShading).toEqual([]);
    expect(s.getCornerShading()).toBe(0.4);
    s.destroy();
  });

  it("getCornerShading: the override, else graphics.cornerShading (clamped), else 0", async () => {
    const a = await makeSession({ graphics: {} as never });
    expect(a.s.getCornerShading()).toBe(0);
    a.s.setCornerShading(0.7);
    expect(a.s.getCornerShading()).toBe(0.7);
    a.s.destroy();
    const b = await makeSession({ graphics: { cornerShading: 9 } as never });
    expect(b.s.getCornerShading()).toBe(1);
    b.s.destroy();
  });

  it("applies at once, clamps, and lasts across a level change and restart()", async () => {
    const { s, fake } = await makeSession({ levels: levels(), graphics: { cornerShading: 0.2 } as never });
    await s.ready;
    s.setCornerShading(0.5);
    expect(fake.calls.setCornerShading).toEqual([[0.5]]);
    s.setCornerShading(5);
    expect(lastShade(fake)).toBe(1);
    expect(s.getCornerShading()).toBe(1);
    await s.teleport("B", 1, 1);
    expect(fake.built).toHaveLength(2);
    expect(fake.calls.setCornerShading).toHaveLength(3);
    expect(lastShade(fake)).toBe(1);
    s.setCornerShading(-1);
    await s.restart();
    expect(fake.built.length).toBeGreaterThan(2);
    expect(lastShade(fake)).toBe(0);
    expect(s.getCornerShading()).toBe(0);
    s.destroy();
  });

  it("set before the first level is built, it is applied to that build", async () => {
    const { s, fake } = await makeSession({ graphics: {} as never });
    s.setCornerShading(0.3);
    await s.ready;
    expect(lastShade(fake)).toBe(0.3);
    s.destroy();
  });

  it("throws a readable Error unless the amount is a finite number", async () => {
    const { s, fake } = await makeSession();
    await s.ready;
    for (const bad of ["x", NaN, Infinity, null, undefined, {}]) {
      expect(() => s.setCornerShading(bad as never)).toThrow(/^Roguelike: setCornerShading\(amount\) needs a finite number/);
    }
    expect(fake.calls.setCornerShading).toEqual([]);
    s.destroy();
  });
});

describe("load() corner shading", () => {
  const container = {} as HTMLElement;
  it("rejects a graphics.cornerShading that isn't a finite number", async () => {
    await expect(load({} as never, { container, graphics: { cornerShading: "x" as never } }))
      .rejects.toThrow(/^Roguelike\.load: graphics\.cornerShading must be a number from 0 to 1 \(got string\)$/);
    await expect(load({} as never, { container, graphics: { cornerShading: NaN } }))
      .rejects.toThrow(/^Roguelike\.load: graphics\.cornerShading must be a number from 0 to 1 \(got NaN\)$/);
  });
});
