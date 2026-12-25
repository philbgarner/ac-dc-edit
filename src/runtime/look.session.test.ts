import { afterEach, describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import { load } from "./index";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const checkpoint: PlacedObject = { id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 1, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } };
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** Two open 8x8 levels "A" and "B"; A has a checkpoint one step north of the start (2,2). */
function levels(): Level[] {
  return ["A", "B"].map((id) => {
    const l = createLevel(id, 8, 8);
    l.id = id;
    l.cells.solid.fill(0);
    if (id === "A") l.objects.push(checkpoint);
    return l;
  });
}
const session = (graphics: object = { cameraPitch: 12 }) => makeSession({ levels: levels(), graphics: graphics as never });

describe("setCameraPitch / getCameraPitch (session)", () => {
  it("starts at Camera pitch, and a build gets no call until something tilts", async () => {
    const { s, fake } = await session({ cameraPitch: 20 });
    await s.ready;
    expect(s.getCameraPitch()).toBe(20);
    await s.rebuild();
    expect(fake.calls.setCameraPitch).toEqual([]);
    s.destroy();
  });

  it("clamps both ways and applies at once, taking no turn", async () => {
    const { s, fake } = await session();
    await s.ready;
    const turn = s.getState().turn;
    const turns: unknown[] = [];
    s.on("turn", (e) => turns.push(e));
    s.setCameraPitch(500);
    expect(s.getCameraPitch()).toBe(60);
    s.setCameraPitch(-500);
    expect(s.getCameraPitch()).toBe(-45);
    s.setCameraPitch(7.5);
    expect(fake.calls.setCameraPitch).toEqual([[60], [-45], [7.5]]);
    expect(s.getState().turn).toBe(turn);
    expect(turns).toEqual([]);
    s.destroy();
    s.setCameraPitch(10); // after destroy: only stored
    expect(s.getCameraPitch()).toBe(10);
    expect(fake.calls.setCameraPitch).toHaveLength(3);
  });

  it("uses the project's limits, widened to include Camera pitch", async () => {
    const { s } = await session({ cameraPitch: 90, lookUpLimit: 10, lookDownLimit: 20 });
    await s.ready;
    expect(s.getCameraPitch()).toBe(90);
    s.setCameraPitch(-80);
    expect(s.getCameraPitch()).toBe(-10);
    s.setCameraPitch(80);
    expect(s.getCameraPitch()).toBe(80);
    s.destroy();
  });

  it("throws a readable Error unless given a finite number, changing nothing", async () => {
    const { s, fake } = await session();
    await s.ready;
    for (const bad of [NaN, Infinity, "10", null, undefined]) {
      expect(() => s.setCameraPitch(bad as never)).toThrow(/^Roguelike: setCameraPitch\(degrees\) needs a finite number/);
    }
    expect(fake.calls.setCameraPitch).toEqual([]);
    expect(s.getCameraPitch()).toBe(12);
    s.destroy();
  });

  it("works while paused and with the input off", async () => {
    const { s, fake } = await session({ lookControls: false });
    await s.ready;
    s.pause();
    s.setCameraPitch(30);
    expect(fake.calls.setCameraPitch).toEqual([[30]]);
    s.destroy();
  });

  it("is given to later builds: before the first one, on rebuild() and on a level change", async () => {
    const { s, fake } = await session();
    s.setCameraPitch(25);
    await s.ready;
    expect(fake.calls.setCameraPitch).toEqual([[25]]);
    await s.rebuild();
    await s.teleport("B", 1, 1);
    expect(fake.built).toHaveLength(3);
    expect(fake.calls.setCameraPitch).toEqual([[25], [25], [25]]);
    expect(s.getCameraPitch()).toBe(25);
    s.destroy();
  });

  it("recentres on restart()", async () => {
    const { s, fake } = await session();
    await s.ready;
    s.setCameraPitch(40);
    await s.restart();
    expect(s.getCameraPitch()).toBe(12);
    expect(fake.calls.setCameraPitch).toEqual([[40]]);
    s.destroy();
  });

  it("recentres on a checkpoint restore, but not on one that fails validation", async () => {
    const { s, fake } = await session();
    await s.ready;
    await s.act("moveForward");
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    s.setCameraPitch(40);
    await expect(s.restoreCheckpoint({} as never)).rejects.toThrow(/^Roguelike/);
    expect(s.getCameraPitch()).toBe(40);
    await s.restoreCheckpoint();
    expect(s.getCameraPitch()).toBe(12);
    expect(fake.calls.setCameraPitch).toEqual([[40]]);
    s.destroy();
  });

  it("keeps a tilt a handler makes during a restart", async () => {
    const { s, fake } = await session();
    await s.ready;
    s.setCameraPitch(40);
    s.on("levelchange", () => s.setCameraPitch(30));
    await s.restart();
    expect(s.getCameraPitch()).toBe(30);
    expect(fake.calls.setCameraPitch[fake.calls.setCameraPitch.length - 1]).toEqual([30]);
    s.destroy();
  });
});

describe("built-in look input (session wiring)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** A stand-in document and window, so the session attaches its input. */
  function dom() {
    const listeners: [string, (e: unknown) => void][] = [];
    const frames: ((now: number) => void)[] = [];
    const target = {
      addEventListener: (type: string, fn: (e: unknown) => void) => { listeners.push([type, fn]); },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        const i = listeners.findIndex(([t, f]) => t === type && f === fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    };
    vi.stubGlobal("document", target);
    vi.stubGlobal("window", target);
    vi.stubGlobal("requestAnimationFrame", (cb: (now: number) => void) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => { frames.length = 0; });
    const key = (code: string) => { for (const [t, fn] of listeners) if (t === "keydown") fn({ code, target: null, preventDefault() {} }); };
    return { listeners, frames, key, frame: (now: number) => frames.shift()?.(now) };
  }

  it("tilts from Page Down, recentres on Home, stops at pause and lets go on destroy()", async () => {
    const d = dom();
    const { s } = await makeSession({ graphics: {} as never, keys: {} }); // keys: the look keys are on
    await s.ready;
    d.key("PageDown");
    d.frame(0);
    d.frame(100);
    expect(s.getCameraPitch()).toBeCloseTo(21);
    s.pause();
    expect(d.frames).toHaveLength(0);
    d.key("Home"); // ignored while paused
    expect(s.getCameraPitch()).toBeCloseTo(21);
    s.resume();
    expect(d.frames).toHaveLength(0);
    d.key("Home");
    expect(s.getCameraPitch()).toBe(12);
    s.destroy();
    expect(d.listeners.filter(([t]) => t.startsWith("pointer") || t === "contextmenu")).toEqual([]); // atomic-core keeps its own key listeners
  });

  it("attaches nothing with graphics.lookControls false", async () => {
    const d = dom();
    const { s } = await makeSession({ graphics: { lookControls: false } as never });
    await s.ready;
    expect(d.listeners).toEqual([]);
    s.destroy();
  });
});

describe("load() look settings", () => {
  it("rejects bad graphics overrides", async () => {
    const container = {} as HTMLElement;
    const go = (graphics: object) => load({} as never, { container, graphics: graphics as never });
    await expect(go({ lookControls: 1 })).rejects.toThrow(/^Roguelike\.load: graphics\.lookControls must be true or false \(got number\)$/);
    await expect(go({ lookUpLimit: NaN })).rejects.toThrow(/^Roguelike\.load: graphics\.lookUpLimit must be a number from 0 to 90 \(got NaN\)$/);
    await expect(go({ lookDownLimit: "60" })).rejects.toThrow(/^Roguelike\.load: graphics\.lookDownLimit must be a number from 0 to 90 \(got string\)$/);
  });
});
