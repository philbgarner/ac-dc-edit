import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType, paramsFor } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import type { CheckpointState } from "./checkpoint";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { PARTY_SPRITE_ID } = await import("../engine/liveLevel");

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const outline = { id: "fx1", type: "outline", enabled: true, params: { width: 2, colour: "#ff0000" } };
const items = [{ id: "gem", name: "gem", sprite: "", kind: "treasure" as const, valueTier: 1 as const, slots: 1 }];

/** A: open 8x8 (party at 2,2 facing north), a monster with an authored outline, a floor decal, a placed gem with an outline, the player start, a checkpoint one step north. B: open. */
function levels(): Level[] {
  const a = createLevel("A", 8, 8);
  a.id = "A";
  a.cells.solid.fill(0);
  a.objects.push(
    { id: "m", kind: "monster", x: 5, z: 5, props: { ...defaultProps(paramsFor("monster")), behaviour: "static", effects: [outline] } } as PlacedObject,
    { id: "rug", kind: "decoration", x: 6, z: 6, props: { display: "floor" } } as PlacedObject,
    { id: "gem", kind: "item", x: 2, z: 2, props: { itemId: "gem", effects: [outline] } } as PlacedObject,
    { id: "ps", kind: "playerStart", x: 2, z: 2, props: { sprite: "hero", effects: [outline] } } as PlacedObject,
    { id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 1, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } } as PlacedObject,
  );
  const b = createLevel("B", 8, 8);
  b.id = "B";
  b.cells.solid.fill(0);
  return [a, b];
}

type Fake = Awaited<ReturnType<typeof makeSession>>["fake"];
const lastFx = (fake: Fake) => fake.calls.setObjectEffects[fake.calls.setObjectEffects.length - 1];

describe("sprite effects (session)", () => {
  it("getEffects returns the authored stack as a copy, null for an unknown target", async () => {
    const { s } = await makeSession({ levels: levels(), items });
    await s.ready;
    const got = s.getEffects("m")!;
    expect(got).toEqual([outline]);
    got.length = 0;
    expect(s.getEffects("m")).toEqual([outline]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.getEffects("nope")).toBeNull();
    expect(s.getEffects("rug")).toBeNull(); // a floor decal can't carry a stack
    expect(s.getEffects("cp")).toEqual([]); // a checkpoint drawn as a billboard can
    warn.mockRestore();
    expect(() => s.getEffects(5 as never)).toThrow(/needs an object id/);
    s.destroy();
  });

  it("addEffect appends or inserts, returns ids, and fails on unknown targets, types and full stacks", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    expect(s.addEffect("m", { type: "glow" })).toBe("fx2");
    expect(s.addEffect("m", { type: "flicker", id: "torch" }, 0)).toBe("torch");
    expect(s.addEffect("m", { type: "wobble", id: "torch" }, -9)).toBe("fx3"); // a used id gets a fresh one; index clamped
    expect(s.getEffects("m")!.map((e) => e.id)).toEqual(["fx3", "torch", "fx1", "fx2"]);
    expect(lastFx(fake)).toEqual(["m", s.getEffects("m")]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.addEffect("m", { type: "laser" })).toBeNull();
    expect(s.addEffect("ghost", { type: "glow" })).toBeNull();
    for (let i = 0; i < 4; i++) s.addEffect("m", { type: "flicker" });
    expect(s.getEffects("m")).toHaveLength(8);
    expect(s.addEffect("m", { type: "flicker" })).toBeNull();
    warn.mockRestore();
    expect(() => s.addEffect("m", null as never)).toThrow(/effect object/);
    expect(() => s.addEffect("m", { type: "glow" }, "1" as never)).toThrow(/index/);
    s.destroy();
  });

  it("params are clamped, and remove / move / enable / patch work by id", async () => {
    const { s } = await makeSession({ levels: levels(), items });
    await s.ready;
    s.addEffect("m", { type: "glow", params: { radius: 500, colour: "#ABCDEF", evil: "x" } });
    expect(s.getEffects("m")![1]!.params).toMatchObject({ radius: 16, colour: "#abcdef" });
    expect(s.getEffects("m")![1]!.params).not.toHaveProperty("evil");
    expect(s.moveEffect("m", "fx2", 0)).toBe(true);
    expect(s.getEffects("m")!.map((e) => e.id)).toEqual(["fx2", "fx1"]); // ids stay stable
    expect(s.moveEffect("m", "fx2", 99)).toBe(true);
    expect(s.getEffects("m")!.map((e) => e.id)).toEqual(["fx1", "fx2"]);
    expect(s.setEffectEnabled("m", "fx1", false)).toBe(true);
    expect(s.getEffects("m")![0]!.enabled).toBe(false);
    expect(s.patchEffect("m", "fx2", { strength: 1.5, colour: "bad", nope: 1 })).toBe(true);
    expect(s.getEffects("m")![1]!.params).toMatchObject({ strength: 1.5, colour: "#abcdef" });
    expect(s.removeEffect("m", "fx1")).toBe(true);
    expect(s.getEffects("m")!.map((e) => e.id)).toEqual(["fx2"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.removeEffect("m", "fx1")).toBe(false);
    expect(s.moveEffect("m", "zz", 0)).toBe(false);
    expect(s.setEffectEnabled("ghost", "fx2", true)).toBe(false);
    expect(s.patchEffect("m", "zz", {})).toBe(false);
    warn.mockRestore();
    expect(() => s.moveEffect("m", "fx2", "0" as never)).toThrow(/toIndex/);
    expect(() => s.setEffectEnabled("m", "fx2", 1 as never)).toThrow(/true or false/);
    expect(() => s.patchEffect("m", "fx2", null as never)).toThrow(/params/);
    expect(() => s.removeEffect("m", 3 as never)).toThrow(/effect id/);
    s.destroy();
  });

  it("setEffects replaces and cleans the stack; null restores the authored stack", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.setEffects("m", [{ type: "dissolve", params: { amount: 0.5 } }, { type: "bogus" }])).toBe(true);
    warn.mockRestore();
    expect(s.getEffects("m")).toEqual([{ id: "fx1", type: "dissolve", enabled: true, params: { amount: 0.5, edgeColour: "#ff5555", edgeWidth: 0.05, play: "none", durationMs: 1000 } }]);
    expect(s.setEffects("m", [])).toBe(true);
    expect(s.getEffects("m")).toEqual([]);
    expect(lastFx(fake)).toEqual(["m", []]);
    expect(s.setEffects("m", null)).toBe(true);
    expect(s.getEffects("m")).toEqual([outline]);
    expect(lastFx(fake)).toEqual(["m", null]);
    expect(() => s.setEffects("m", "x" as never)).toThrow(/array of effects or null/);
    s.destroy();
  });

  it("a runtime stack survives leaving and re-entering a level", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    s.addEffect("m", { type: "glow" });
    const stack = s.getEffects("m");
    await s.teleport("B", 1, 1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.getEffects("m")).toBeNull(); // not on this level
    warn.mockRestore();
    fake.calls.setObjectEffects.length = 0;
    await s.teleport("A", 2, 2);
    expect(s.getEffects("m")).toEqual(stack);
    expect(fake.calls.setObjectEffects).toContainEqual(["m", stack]);
    s.destroy();
  });

  it("round-trips through a checkpoint; an old checkpoint without effects restores; restart clears", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    s.addEffect("m", { type: "glow" });
    const stack = s.getEffects("m");
    expect(await s.act("moveForward")).toBe(true); // the checkpoint
    await settle();
    const saved = s.getLastCheckpoint()!;
    expect(saved.levels.A!.effects).toEqual([["m", stack]]);
    s.setEffects("m", []);
    await s.restoreCheckpoint();
    expect(s.getEffects("m")).toEqual(stack);
    expect(fake.calls.setObjectEffects).toContainEqual(["m", stack]);

    const old = structuredClone(saved) as CheckpointState;
    delete old.levels.A!.effects;
    s.setEffects("m", []);
    await s.restoreCheckpoint(old);
    expect(s.getEffects("m")).toEqual([outline]);

    s.setEffects("m", []);
    await s.restart();
    expect(s.getEffects("m")).toEqual([outline]);
    s.destroy();
  });

  it("a placed item keeps its stack on the floor; picking it up drops its entry", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items });
    await s.ready;
    const uid = s.floorItems()[0]!.item.uid;
    const target = `item:${uid}`;
    expect(s.getEffects(target)).toEqual([outline]);
    s.addEffect(target, { type: "glow" });
    expect(lastFx(fake)[0]).toBe(target);
    s.pickUp([uid]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.getEffects(target)).toBeNull();
    warn.mockRestore();
    // Dropped on another cell: no authored stack (it left its placed cell, like its scale) and no runtime one.
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    await s.dropItem(uid);
    await settle();
    expect(s.getEffects(target)).toEqual([]);
    s.destroy();
  });

  it("the party target (the player start id) reaches the party placement", async () => {
    const { s, fake } = await makeSession({ levels: levels(), items, partySprite: { normal: "hero", hurtThreshold: 0.5, effects: [outline as never] } });
    await s.ready;
    expect(s.getEffects("ps")).toEqual([outline]);
    expect(s.addEffect("ps", { type: "glow" })).toBe("fx2");
    expect(lastFx(fake)![0]).toBe(PARTY_SPRITE_ID);
    // The party target also works on a level without the player start.
    await s.teleport("B", 1, 1);
    expect(s.getEffects("ps")).toEqual([outline]);
    expect(s.setEffects("ps", [])).toBe(true);
    expect(lastFx(fake)).toEqual([PARTY_SPRITE_ID, []]);
    s.destroy();
  });
});
