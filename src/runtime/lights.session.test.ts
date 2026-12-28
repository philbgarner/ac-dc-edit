/** Placed lights in a session: what the renderer is handed, setLight/getLights and the "light" event. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, PlacedObject } from "../model/types";
import { defaultProps, getTrapType, paramsFor } from "../traps/registry";
import type { CheckpointState } from "./checkpoint";
import type { SessionEvents } from "./session";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const deco = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "decoration", x, z, props: { ...defaultProps(paramsFor("decoration")), type: "torch", light: true, ...props } });
const checkpoint: PlacedObject = { id: "cp", kind: "trap", trapType: "checkpoint", x: 2, z: 3, props: { ...defaultProps(getTrapType("checkpoint")!.params), hidden: false, range: 0 } };
const open = (id: string, objects: PlacedObject[] = []): Level => {
  const l = createLevel(id, 8, 8);
  l.id = id;
  l.cells.solid.fill(0);
  l.objects = objects;
  return l;
};

/** The party stands on A (2,2) facing north. */
async function setup(objects: PlacedObject[]) {
  const r = await makeSession({ levels: [open("A", objects), open("B")] });
  const seen: SessionEvents["light"][] = [];
  r.s.on("light", (e) => { seen.push(e); });
  await r.s.ready;
  /** The cells the renderer was last told to light. */
  const shining = () => (r.fake.calls.setLights[r.fake.calls.setLights.length - 1]?.[0] as { x: number; z: number }[]).map((l) => [l.x, l.z]);
  return { ...r, seen, shining };
}

describe("lights (session)", () => {
  it("a built level hands over the lit ones only; a level with no lights hands over nothing", async () => {
    const { s, fake } = await setup([deco("a", 5, 5, { lightColour: "#ff0000", lightRadius: 3 }), deco("b", 6, 6, { lightStartsOn: false }), deco("c", 1, 1, { light: false })]);
    expect(fake.calls.setLights).toEqual([[[{ x: 5, z: 5, color: [1, 0, 0], brightness: 1, radius: 3 }]]]);
    await s.teleport("B", 1, 1);
    expect(fake.calls.setLights).toHaveLength(1);
    expect(s.getLights()).toEqual([]);
    s.destroy();
  });

  it("setLight switches it, fires one event and passes no turn", async () => {
    const { s, seen, shining } = await setup([deco("a", 5, 5, { name: "lamp" })]);
    const turn = s.getState().turn;
    expect(s.setLight("a", false)).toBe(true);
    expect(shining()).toEqual([]);
    expect(s.setLight("a", false)).toBe(true);
    expect(seen).toEqual([{ levelId: "A", turn, id: "a", name: "lamp", x: 5, z: 5, on: false, by: "host", text: "Lamp: goes out" }]);
    expect(s.getState().turn).toBe(turn);
    expect(s.getLights()).toEqual([{ id: "a", name: "lamp", x: 5, z: 5, on: false, colour: "#ffaa55", brightness: 1, radius: 4 }]);
    s.destroy();
  });

  it("setLight: wrong types throw; unknown, unlit furniture and no level return false", async () => {
    const { s } = await setup([deco("a", 5, 5), deco("plain", 6, 6, { light: false })]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of [undefined, null, 5, ""]) expect(() => s.setLight(bad as never, true)).toThrow(/^Roguelike: setLight\(id, on\) needs a light's id/);
    for (const bad of [undefined, 1, "on"]) expect(() => s.setLight("a", bad as never)).toThrow(/^Roguelike: setLight\(id, on\) needs on/);
    expect(s.setLight("nope", true)).toBe(false);
    expect(s.setLight("plain", true)).toBe(false);
    s.destroy();
    expect(s.setLight("a", true)).toBe(false);
    expect(s.getLights()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it("a link switches it (by link)", async () => {
    const lever: PlacedObject = { id: "lever", kind: "trap", trapType: "lever", x: 6, z: 1, props: defaultProps(getTrapType("lever")!.params) };
    const a = open("A", [lever, deco("a", 5, 5)]);
    a.links = [{ id: "l", from: "lever", to: "a", action: "toggle" }];
    const { s, fake } = await makeSession({ levels: [a] });
    const by: string[] = [];
    s.on("light", (e) => { by.push(`${e.by} ${e.on}`); });
    await s.ready;
    s.fire("lever");
    expect(by).toEqual(["link false"]);
    expect(fake.calls.setLights.map((c) => (c[0] as unknown[]).length)).toEqual([1, 0]);
    s.destroy();
  });

  it("a pushed light takes its light with it", async () => {
    const { s, shining } = await setup([deco("a", 2, 1, { blocksMove: false, pushable: true })]);
    expect(shining()).toEqual([[2, 1]]);
    await s.act("moveForward");
    expect(shining()).toEqual([[2, 0]]);
    expect(s.getLights()[0]).toMatchObject({ x: 2, z: 0 });
    s.destroy();
  });

  it("destroyed, it goes out without a light event and leaves getLights", async () => {
    const { s, shining, seen } = await setup([deco("a", 5, 5, { destructible: true, hp: 1 })]);
    await s.applyDamage("a", 5);
    expect(shining()).toEqual([]);
    expect(seen).toEqual([]);
    expect(s.getLights()).toEqual([]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(s.setLight("a", true)).toBe(false);
    warn.mockRestore();
    s.destroy();
  });

  it("the state survives leaving the level and a checkpoint; restart() resets it", async () => {
    const { s, shining } = await setup([deco("a", 5, 5), checkpoint]);
    s.setLight("a", false);
    await s.act("moveBackward"); // onto the checkpoint: saved with the light out
    await new Promise<void>((r) => setTimeout(r, 0));
    const saved = JSON.parse(JSON.stringify(s.getLastCheckpoint())) as CheckpointState;
    await s.teleport("B", 1, 1);
    await s.teleport("A", 3, 3);
    expect(shining()).toEqual([]);
    s.setLight("a", true);
    expect(shining()).toEqual([[5, 5]]);
    await s.restoreCheckpoint(saved);
    expect(s.getLights()[0].on).toBe(false);
    expect(shining()).toEqual([]);
    await s.restart();
    expect(s.getLights()[0].on).toBe(true);
    expect(shining()).toEqual([[5, 5]]);
    s.destroy();
  });

  it("a placed Light: shines, switches its sprite, is listed, and survives a revisit and patchObject", async () => {
    const lamp: PlacedObject = { id: "lamp", kind: "trap", trapType: "light", x: 4, z: 6, props: { ...defaultProps(getTrapType("light")!.params), sprite: "art/out", onSprite: "art/lit", lightRadius: 2 } };
    const { s, fake, seen, shining } = await setup([lamp]);
    const lastSprite = () => fake.calls.setObjectSprite[fake.calls.setObjectSprite.length - 1];
    expect(shining()).toEqual([[4, 6]]);
    expect(s.setLight("lamp", false)).toBe(true);
    expect(shining()).toEqual([]);
    expect(lastSprite()).toEqual(["lamp", "art/out"]);
    expect(seen).toMatchObject([{ id: "lamp", name: "Light", x: 4, z: 6, on: false, by: "host", text: "Light: goes out" }]);
    await s.teleport("B", 1, 1);
    await s.teleport("A", 2, 2);
    expect(s.getLights()).toEqual([{ id: "lamp", name: "Light", x: 4, z: 6, on: false, colour: "#ffaa55", brightness: 1, radius: 2 }]);
    s.patchObject("lamp", { on: true });
    expect(shining()).toEqual([[4, 6]]);
    expect(lastSprite()).toEqual(["lamp", "art/lit"]);
    s.destroy();
  });
});
