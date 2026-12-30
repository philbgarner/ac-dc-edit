/** What the session gives the sound effects: SimEvent.fired, soundSource, soundObjects, and a Broadcast's Sound played once. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, Link, PlacedObject } from "../model/types";
import { defaultProps, getTrapType, paramsFor } from "../traps/registry";
import type { SimEvent } from "../traps/simulate";
import type { SessionEvents } from "./session";
import { createCueMapper, CUE_EVENTS, type SfxCue } from "./sfxCues";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const thing = (id: string, kind: "monster" | "decoration" | "npc", x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind, x, z, props: { ...defaultProps(paramsFor(kind)), ...props } });
const open = (objects: PlacedObject[], links: Link[] = []): Level => {
  const l = createLevel("A", 8, 8);
  l.id = "A";
  l.cells.solid.fill(0);
  l.objects = objects;
  l.links = links;
  return l;
};
const link = (from: string, to: string): Link => ({ id: `${from}-${to}`, from, to, action: "activate", event: "any" });

async function setup(objects: PlacedObject[], links: Link[] = []) {
  const playSound = vi.fn(async () => true);
  const { s } = await makeSession({ levels: [open(objects, links)], playSound, rng: () => 0.5 });
  const sim: SimEvent[] = [];
  const cues: SfxCue[] = [];
  const mapper = createCueMapper((id) => s.soundSource(id)?.trapType);
  for (const type of CUE_EVENTS) s.on(type, (e: SessionEvents[typeof type]) => { cues.push(...mapper.on(type, e)); });
  s.on("sim", (e) => { sim.push(e.event); });
  await s.ready;
  return { s, sim, cues, playSound };
}

it("a wall of flame has fired once, however long it burns", async () => {
  const { s, sim, cues } = await setup([trap("p", "pressurePlate", 2, 1), trap("f", "flameWall", 2, 1, { duration: 5, damage: "1", rearm: "once" })], [link("p", "f")]);
  s.setHp(20);
  await s.act("moveForward");
  for (let i = 0; i < 3; i++) await s.act("wait");
  expect(sim.filter((e) => e.sourceId === "f").length).toBeGreaterThan(1);
  expect(sim.filter((e) => e.fired).map((e) => e.sourceId)).toEqual(["f"]);
  expect(cues.filter((c) => c.event === "trap")).toEqual([{ event: "trap", objectId: "f" }]);
  expect(cues.filter((c) => c.event === "plate")).toHaveLength(1);
  s.destroy();
});

it("a Broadcast's Sound is played once by the session, and makes no cue", async () => {
  const { s, cues, playSound } = await setup([trap("p", "pressurePlate", 2, 0), trap("b", "broadcast", 5, 5, { sound: "horn.ogg", channel: "x" })], [link("p", "b")]);
  await s.act("moveForward");
  await s.act("moveForward"); // the first turn only says where the party is: the mapper came after the level
  expect(playSound.mock.calls).toEqual([["horn.ogg"]]);
  expect(cues.map((c) => c.event)).toEqual(["step", "plate"]);
  s.destroy();
});

describe("soundSource", () => {
  const sounds = { ambient: { sound: "a.ogg", range: 4 }, nope: 3 };
  it("follows a monster, also once it is dead, and knows its own sounds", async () => {
    const { s } = await setup([thing("m", "monster", 5, 5, { sounds, hp: 5 })]);
    expect(s.soundSource("m")).toEqual({ x: 5, z: 5, sounds: { ambient: { sound: "a.ogg", range: 4 } }, live: true });
    s.patchMonster("m", { x: 6, z: 5 });
    expect(s.soundSource("m")).toMatchObject({ x: 6, z: 5, live: true });
    s.dealDamage("m", 99);
    expect(s.soundSource("m")).toMatchObject({ x: 6, z: 5, live: false });
    s.destroy();
  });
  it("a removed NPC, an absent monster, broken furniture and a light that is out aren't live", async () => {
    const { s } = await setup([
      thing("n", "npc", 5, 5), thing("ghost", "monster", 6, 6, { dormant: "absent" }), thing("asleep", "monster", 6, 5, { dormant: "inert" }),
      thing("urn", "decoration", 1, 5, { destructible: true, hp: 1 }), thing("torch", "decoration", 1, 1, { light: true }),
      trap("lamp", "light", 3, 5, { lightStartsOn: false }), trap("d", "door", 4, 1),
    ]);
    const live = () => ["n", "ghost", "asleep", "urn", "torch", "lamp", "d"].filter((id) => s.soundSource(id)!.live);
    expect(live()).toEqual(["n", "asleep", "urn", "torch", "d"]);
    s.removeNpc("n");
    s.dealDamage("urn", 99);
    s.setLight("torch", false);
    s.setLight("lamp", true);
    expect(live()).toEqual(["asleep", "lamp", "d"]);
    expect(s.soundSource("d")!.trapType).toBe("door");
    expect(s.soundSource("nobody")).toBeNull();
    s.destroy();
  });
  it("lists the objects with an ambient sound", async () => {
    const { s } = await setup([thing("a", "decoration", 1, 1, { sounds }), thing("b", "decoration", 1, 2, { sounds: { lightOn: { sound: "x.ogg" } } }), thing("c", "decoration", 1, 3)]);
    expect(s.soundObjects()).toEqual(["a"]);
    s.destroy();
    expect(s.soundObjects()).toEqual([]);
  });
});
