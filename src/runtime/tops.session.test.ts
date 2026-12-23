import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";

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
const lastDrawn = (fake: Fake) => fake.calls.setTopsDrawn[fake.calls.setTopsDrawn.length - 1]?.[0];

describe("setTopsVisible (session)", () => {
  it("a level is built with graphics.drawTops and gets no override until the host sets one", async () => {
    const { s, fake } = await makeSession({ graphics: { drawTops: false } as never });
    await s.ready;
    expect(fake.built[0].graphics?.drawTops).toBe(false);
    expect(fake.calls.setTopsDrawn).toEqual([]);
    s.destroy();
  });

  it("overrides graphics.drawTops at once and on every later build (level change, restart)", async () => {
    const { s, fake } = await makeSession({ levels: levels(), graphics: { drawTops: false } as never });
    await s.ready;
    s.setTopsVisible(true);
    expect(fake.calls.setTopsDrawn).toEqual([[true]]);
    await s.teleport("B", 1, 1);
    expect(fake.built).toHaveLength(2);
    expect(fake.calls.setTopsDrawn).toHaveLength(2);
    expect(lastDrawn(fake)).toBe(true);
    s.setTopsVisible(false);
    await s.restart();
    expect(fake.built.length).toBeGreaterThan(2);
    expect(lastDrawn(fake)).toBe(false);
    s.destroy();
  });

  it("set before the first level is built, it is applied to that build", async () => {
    const { s, fake } = await makeSession({ graphics: {} as never });
    s.setTopsVisible(false);
    await s.ready;
    expect(lastDrawn(fake)).toBe(false);
    s.destroy();
  });

  it("throws a readable Error for anything but a boolean", async () => {
    const { s, fake } = await makeSession();
    await s.ready;
    for (const bad of [undefined, null, 1, "true", {}]) expect(() => s.setTopsVisible(bad as never)).toThrow(/setTopsVisible\(on\) needs true or false/);
    expect(fake.calls.setTopsDrawn).toEqual([]);
    s.destroy();
  });
});
