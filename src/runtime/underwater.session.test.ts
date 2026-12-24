/** The underwater view in the session: setUnderwater/getUnderwater and the "underwater" event. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import { load } from "./index";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

type Made = Awaited<ReturnType<typeof makeSession>>;
/** Two open 8x8 levels "A" and "B". */
function levels() {
  return ["A", "B"].map((id) => {
    const l = createLevel(id, 8, 8);
    l.id = id;
    l.cells.solid.fill(0);
    return l;
  });
}
function events(s: Made["s"]) {
  const out: [string, boolean, string][] = [];
  s.on("underwater", (e) => { out.push([e.levelId, e.under, e.type]); });
  return out;
}
/** What the live level's per-frame check reports on the newest (or the n-th) build. */
const report = (fake: Made["fake"], type: string | null, n = fake.built.length - 1) => fake.built[n].onUnderwater!(type);

describe("setUnderwater / getUnderwater (session)", () => {
  it("follows the graphics settings, on by default", async () => {
    const a = await makeSession({ graphics: {} as never });
    expect(a.s.getUnderwater()).toEqual({ amount: 1, sway: true, under: null });
    a.s.destroy();
    const b = await makeSession({ graphics: { underwater: 0.4, underwaterSway: false } as never });
    await b.s.ready;
    expect(b.s.getUnderwater()).toEqual({ amount: 0.4, sway: false, under: null });
    expect(b.fake.calls.setUnderwaterView).toEqual([]);
    b.s.destroy();
  });

  it("overrides, clamps, keeps sway when it isn't given, and lasts across levels and restart()", async () => {
    const { s, fake } = await makeSession({ levels: levels(), graphics: {} as never });
    await s.ready;
    s.setUnderwater(0.5, { sway: false });
    s.setUnderwater(9);
    expect(fake.calls.setUnderwaterView).toEqual([[0.5, false], [1, false]]);
    await s.teleport("B", 1, 1);
    await s.restart();
    expect(fake.calls.setUnderwaterView).toEqual([[0.5, false], [1, false], [1, false], [1, false]]);
    expect(s.getUnderwater()).toMatchObject({ amount: 1, sway: false });
    s.destroy();
  });

  it("throws readable Errors", async () => {
    const { s, fake } = await makeSession();
    await s.ready;
    for (const bad of ["x", NaN, Infinity, null, undefined]) expect(() => s.setUnderwater(bad as never)).toThrow(/^Roguelike: setUnderwater\(.*amount to be a finite number/);
    expect(() => s.setUnderwater(1, null as never)).toThrow(/options to be an object/);
    expect(() => s.setUnderwater(1, { sway: 1 as never })).toThrow(/sway to be true or false/);
    expect(fake.calls.setUnderwaterView).toEqual([]);
    s.destroy();
  });

  it("load() refuses bad graphics settings", async () => {
    const container = {} as HTMLElement;
    await expect(load({} as never, { container, graphics: { underwater: "1" as never } })).rejects.toThrow(/graphics\.underwater must be a number from 0 to 1 \(got string\)$/);
    await expect(load({} as never, { container, graphics: { underwaterSway: 1 as never } })).rejects.toThrow(/graphics\.underwaterSway must be true or false/);
  });
});

describe("the underwater event", () => {
  it("fires once per change, names the fluid that was left, and at strength 0 too", async () => {
    const { s, fake } = await makeSession({ levels: levels() });
    await s.ready;
    s.setUnderwater(0);
    const got = events(s);
    report(fake, null); // the first frame's "not under" is no news
    report(fake, "water");
    report(fake, "water");
    expect(s.getUnderwater().under).toBe("water");
    report(fake, null);
    expect(got).toEqual([["A", true, "water"], ["A", false, "water"]]);
    s.destroy();
  });

  it("a level change comes up first; the old level's late report is ignored", async () => {
    const { s, fake } = await makeSession({ levels: levels() });
    await s.ready;
    const got = events(s);
    report(fake, "acid");
    await s.teleport("B", 1, 1);
    expect(got).toEqual([["A", true, "acid"], ["A", false, "acid"]]);
    report(fake, "water", 0);
    expect(got).toHaveLength(2);
    report(fake, "water");
    expect(got[2]).toEqual(["B", true, "water"]);
    s.destroy();
    expect(got).toHaveLength(3);
  });
});
