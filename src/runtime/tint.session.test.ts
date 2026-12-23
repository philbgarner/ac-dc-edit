import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType, paramsFor } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import type { CheckpointState } from "./checkpoint";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const items = [{ id: "gem", name: "gem", sprite: "", kind: "treasure" as const, valueTier: 1 as const, slots: 1 }];

/** A: open 8x8, a tinted monster, a floor decal, a placed gem, the player start, a checkpoint one step north. B: open. */
function levels(): Level[] {
  const a = createLevel("A", 8, 8);
  a.id = "A";
  a.cells.solid.fill(0);
  a.objects.push(
    { id: "m", kind: "monster", x: 5, z: 5, props: { ...defaultProps(paramsFor("monster")), behaviour: "static", tint: "#ff0000" } } as PlacedObject,
    { id: "rug", kind: "decoration", x: 6, z: 6, props: { display: "floor" } } as PlacedObject,
    { id: "banner", kind: "decoration", x: 1, z: 6, props: { display: "wall", tint: "#00ff00" } } as PlacedObject,
    { id: "lamp", kind: "decoration", x: 4, z: 4, props: { display: "ceiling" } } as PlacedObject,
    { id: "gate", kind: "trap", trapType: "gateAnd", x: 3, z: 6, props: {} } as PlacedObject,
    { id: "door", kind: "trap", trapType: "door", x: 3, z: 7, props: {} } as PlacedObject,
    { id: "gem", kind: "item", x: 2, z: 2, props: { itemId: "gem" } } as PlacedObject,
    { id: "ps", kind: "playerStart", x: 2, z: 2, props: { sprite: "hero" } } as PlacedObject,
    { id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 1, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } } as PlacedObject,
  );
  const b = createLevel("B", 8, 8);
  b.id = "B";
  b.cells.solid.fill(0);
  return [a, b];
}

type Fake = Awaited<ReturnType<typeof makeSession>>["fake"];
const lastTint = (fake: Fake) => fake.calls.setObjectTint[fake.calls.setObjectTint.length - 1];

describe("setTint (session)", () => {
  it("returns true for a billboard and false for an unknown id or a bad colour; calls setObjectTint", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.setTint("m", "#00FF00")).toBe(true);
    expect(lastTint(fake)).toEqual(["m", { tint: "#00ff00", strength: 1 }]);
    expect(s.setTint("m", "#00ff00", 0.4)).toBe(true);
    expect(lastTint(fake)).toEqual(["m", { tint: "#00ff00", strength: 0.4 }]);
    expect(s.setTint("m", "#0000ff")).toBe(true); // only the colour changes: the strength stays
    expect(lastTint(fake)).toEqual(["m", { tint: "#0000ff", strength: 0.4 }]);
    expect(s.setTint("m", "#0000ff", 9)).toBe(true);
    expect(lastTint(fake)![1]).toEqual({ tint: "#0000ff", strength: 1 });
    const calls = fake.calls.setObjectTint.length;
    for (const bad of ["red", "#fff", "#12345", "", "javascript:1"]) expect(s.setTint("m", bad)).toBe(false);
    expect(s.setTint("nope", "#00ff00")).toBe(false);
    expect(s.setTint("ps", "#00ff00")).toBe(true); // the party sprite
    expect(lastTint(fake)![0]).toBe("party:sprite");
    expect(fake.calls.setObjectTint.length).toBe(calls + 1);
    warn.mockRestore();
    s.destroy();
  });

  it("tints wall, floor and ceiling decals, not doors or logic gates", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const id of ["rug", "banner", "lamp"]) {
      expect(s.setTint(id, "#ff0000", 0.5)).toBe(true);
      expect(lastTint(fake)).toEqual([id, { tint: "#ff0000", strength: 0.5 }]);
    }
    const calls = fake.calls.setObjectTint.length;
    expect(s.setTint("door", "#ff0000")).toBe(false);
    expect(s.setTint("gate", "#ff0000")).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/no tintable object "door"/));
    expect(fake.calls.setObjectTint.length).toBe(calls);
    await s.teleport("B", 1, 1);
    expect(s.setTint("rug", "#ff0000")).toBe(false); // on another level
    warn.mockRestore();
    s.destroy();
  });

  it("a decal tint is saved in checkpoints, survives a revisit, null restores, restart forgets", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    s.setTint("rug", "#ff0000", 0.5);
    expect(await s.act("moveForward")).toBe(true); // the checkpoint
    await settle();
    expect(s.getLastCheckpoint()!.levels.A!.tints).toEqual([["rug", "#ff0000", 0.5]]);
    await s.teleport("B", 1, 1);
    fake.calls.setObjectTint.length = 0;
    await s.teleport("A", 2, 2);
    expect(fake.calls.setObjectTint).toContainEqual(["rug", { tint: "#ff0000", strength: 0.5 }]);
    expect(s.setTint("rug", null)).toBe(true);
    expect(lastTint(fake)).toEqual(["rug", null]);
    s.setTint("rug", "#ff0000");
    await s.restart();
    await settle();
    fake.calls.setObjectTint.length = 0;
    await s.teleport("B", 1, 1);
    await s.teleport("A", 2, 2);
    expect(fake.calls.setObjectTint.filter((c) => c[0] === "rug" && c[1] !== null)).toEqual([]);
    s.destroy();
  });

  it("throws a readable Error for wrong argument types", async () => {
    const { s } = await makeSession({ levels: levels(), items });
    await s.ready;
    expect(() => s.setTint(5 as never, "#00ff00")).toThrow(/needs an object id/);
    expect(() => s.setTint("m", 5 as never)).toThrow(/"#rrggbb" string or null/);
    expect(() => s.setTint("m", undefined as never)).toThrow(/string or null/);
    expect(() => s.setTint("m", "#00ff00", "1" as never)).toThrow(/strength to be a number/);
    expect(() => s.setTint("m", "#00ff00", NaN)).toThrow(/strength to be a number/);
    s.destroy();
  });

  it("null restores the authored tint and ignores a strength", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    s.setTint("m", "#00ff00", 0.5);
    expect(s.setTint("m", null, 0.3)).toBe(true);
    expect(lastTint(fake)).toEqual(["m", null]);
    s.setTint("m", "#0000ff"); // a fresh tint starts at strength 1 again
    expect(lastTint(fake)).toEqual(["m", { tint: "#0000ff", strength: 1 }]);
    s.destroy();
  });

  it("a runtime tint survives leaving and re-entering a level", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    s.setTint("m", "#00ff00", 0.6);
    await s.teleport("B", 1, 1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.setTint("m", "#00ff00")).toBe(false); // not on this level
    warn.mockRestore();
    fake.calls.setObjectTint.length = 0;
    await s.teleport("A", 2, 2);
    expect(fake.calls.setObjectTint).toContainEqual(["m", { tint: "#00ff00", strength: 0.6 }]);
    s.destroy();
  });

  it("round-trips through a checkpoint; an old checkpoint without tints restores; restart clears", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    s.setTint("m", "#00ff00", 0.6);
    expect(await s.act("moveForward")).toBe(true); // the checkpoint
    await settle();
    const saved = s.getLastCheckpoint()!;
    expect(saved.levels.A!.tints).toEqual([["m", "#00ff00", 0.6]]);
    s.setTint("m", null);
    fake.calls.setObjectTint.length = 0;
    await s.restoreCheckpoint();
    expect(fake.calls.setObjectTint).toContainEqual(["m", { tint: "#00ff00", strength: 0.6 }]);

    const old = structuredClone(saved) as CheckpointState;
    delete old.levels.A!.tints;
    fake.calls.setObjectTint.length = 0;
    await s.restoreCheckpoint(old);
    expect(fake.calls.setObjectTint.filter((c) => c[1] !== null)).toEqual([]);

    // A hand-edited checkpoint: bad entries are dropped, the strength is clamped.
    const odd = structuredClone(saved) as CheckpointState;
    odd.levels.A!.tints = [["m", "#ABCDEF", 7], ["x", "red", 1], [5, "#00ff00", 1], ["y"]] as never;
    fake.calls.setObjectTint.length = 0;
    await s.restoreCheckpoint(odd);
    expect(fake.calls.setObjectTint).toContainEqual(["m", { tint: "#abcdef", strength: 1 }]);
    expect(fake.calls.setObjectTint.some((c) => c[0] === "x" || c[0] === "y")).toBe(false);

    s.setTint("m", "#00ff00");
    await s.restart();
    fake.calls.setObjectTint.length = 0;
    await s.teleport("B", 1, 1);
    await s.teleport("A", 2, 2);
    expect(fake.calls.setObjectTint).toEqual([]);
    s.destroy();
  });

  it("a placed item takes a tint on the floor; picking it up drops the entry", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    const uid = s.floorItems()[0]!.item.uid;
    const target = `item:${uid}`;
    expect(s.setTint(target, "#00ff00")).toBe(true);
    expect(lastTint(fake)![0]).toBe(target);
    s.pickUp([uid]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.setTint(target, "#00ff00")).toBe(false);
    warn.mockRestore();
    s.destroy();
  });
});
