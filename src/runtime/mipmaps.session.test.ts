import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import { makeSession } from "./testing/fakeLive";
import { load } from "./index";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

/** Two open 8x8 levels "A" and "B". */
function levels() {
  return ["A", "B"].map((id) => {
    const l = createLevel(id, 8, 8);
    l.id = id;
    l.cells.solid.fill(0);
    return l;
  });
}

describe("setMipmaps / getMipmaps (session)", () => {
  it("follows graphics.mipmaps, and a build gets no override until the host sets one", async () => {
    const a = await makeSession({ graphics: {} as never });
    await a.s.ready;
    expect(a.s.getMipmaps()).toBe(false);
    expect(a.fake.calls.setMipmaps).toEqual([]);
    a.s.destroy();
    const b = await makeSession({ graphics: { mipmaps: true } as never });
    await b.s.ready;
    expect(b.s.getMipmaps()).toBe(true);
    expect(b.fake.built[0].graphics?.mipmaps).toBe(true);
    expect(b.fake.calls.setMipmaps).toEqual([]);
    b.s.destroy();
  });

  it("applies at once and again after a level change and restart()", async () => {
    const { s, fake } = await makeSession({ levels: levels(), graphics: {} as never });
    await s.ready;
    s.setMipmaps(true);
    expect(fake.calls.setMipmaps).toEqual([[true]]);
    expect(s.getMipmaps()).toBe(true);
    await s.teleport("B", 1, 1);
    expect(fake.built).toHaveLength(2);
    expect(fake.calls.setMipmaps).toEqual([[true], [true]]);
    await s.restart();
    expect(fake.built.length).toBeGreaterThan(2);
    expect(fake.calls.setMipmaps).toEqual([[true], [true], [true]]);
    s.destroy();
  });

  it("set before the first level is built, it is applied to that build", async () => {
    const { s, fake } = await makeSession({ graphics: {} as never });
    s.setMipmaps(true);
    await s.ready;
    expect(fake.calls.setMipmaps[fake.calls.setMipmaps.length - 1]).toEqual([true]);
    s.destroy();
  });

  it("setMipmaps(false) beats graphics.mipmaps: true", async () => {
    const { s, fake } = await makeSession({ graphics: { mipmaps: true } as never });
    await s.ready;
    s.setMipmaps(false);
    expect(s.getMipmaps()).toBe(false);
    expect(fake.calls.setMipmaps).toEqual([[false]]);
    s.destroy();
  });

  it("throws a readable Error unless on is a boolean", async () => {
    const { s, fake } = await makeSession();
    await s.ready;
    for (const bad of [1, "on", null, undefined]) {
      expect(() => s.setMipmaps(bad as never)).toThrow(/^Roguelike: setMipmaps\(on\) needs true or false/);
    }
    expect(fake.calls.setMipmaps).toEqual([]);
    expect(s.getMipmaps()).toBe(false);
    s.destroy();
  });
});

describe("load() mipmaps", () => {
  it("rejects a graphics.mipmaps that isn't a boolean", async () => {
    const container = {} as HTMLElement;
    await expect(load({} as never, { container, graphics: { mipmaps: 1 as never } }))
      .rejects.toThrow(/^Roguelike\.load: graphics\.mipmaps must be true or false \(got number\)$/);
    await expect(load({} as never, { container, graphics: { mipmaps: null as never } }))
      .rejects.toThrow(/^Roguelike\.load: graphics\.mipmaps must be true or false \(got null\)$/);
  });
});
