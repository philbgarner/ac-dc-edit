/** The "door" and "doorlocked" events: every way a door changes in play, and none for a level that is only put back. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { Level, Link, PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import type { SessionEvents } from "./session";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const open = (id: string, objects: PlacedObject[] = [], links: Link[] = []): Level => {
  const l = createLevel(id, 8, 8);
  l.id = id;
  l.cells.solid.fill(0);
  l.objects = objects;
  l.links = links;
  return l;
};

/** The party stands on (2,2) facing the door at (2,1). */
async function setup(props: Record<string, unknown> = {}, more: PlacedObject[] = [], links: Link[] = [], hasItem?: (id: string) => boolean) {
  const { s } = await makeSession({ levels: [open("A", [trap("d", "door", 2, 1, { name: "Gate", ...props }), ...more], links), open("B")], hasItem });
  const doors: SessionEvents["door"][] = [];
  const locked: SessionEvents["doorlocked"][] = [];
  const order: string[] = [];
  s.on("door", (e) => { doors.push(e); order.push("door"); });
  s.on("doorlocked", (e) => { locked.push(e); order.push("doorlocked"); });
  s.on("turn", () => { order.push("turn"); });
  await s.ready;
  const short = () => doors.splice(0).map((e) => [e.change, e.open, e.locked, e.by]);
  return { s, doors, locked, order, short };
}

describe("door", () => {
  it("the party opens and closes it by hand, before that action's turn", async () => {
    const { s, doors, order } = await setup();
    const { turn } = s.getState();
    await s.act("interact");
    expect(doors).toEqual([{ levelId: "A", turn, id: "d", name: "Gate", x: 2, z: 1, change: "open", open: true, locked: false, by: "party", text: "" }]);
    expect(order).toEqual(["door", "turn"]);
    await s.act("interact");
    expect(doors[1]).toMatchObject({ change: "close", open: false, by: "party" });
    s.destroy();
  });
  it("a key makes it one open, not an unlock too", async () => {
    const { s, short, locked } = await setup({ startsLocked: true, keyItemIds: ["key"] }, [], [], (id) => id === "key");
    await s.act("moveForward");
    expect(short()).toEqual([["open", true, false, "party"]]);
    expect(locked).toEqual([]);
    s.destroy();
  });
  it("a link opens it", async () => {
    const { s, short } = await setup({}, [trap("b", "wallButton", 2, 2, { hidden: false })], [{ id: "l", from: "b", to: "d", action: "open", event: "any" }]);
    await s.teleport("A", 2, 2, 2);
    await s.act("interact");
    expect(short()).toEqual([["open", true, false, "link"]]);
    s.destroy();
  });
  it("patchObject is the host's: locking an open door closes it, and no change is no event", async () => {
    const { s, short } = await setup();
    s.patchObject("d", { open: true });
    s.patchObject("d", { open: true });
    s.patchObject("d", { locked: true });
    s.patchObject("d", { locked: false });
    s.patchObject("d", { locked: true });
    expect(short()).toEqual([["open", true, false, "host"], ["close", false, true, "host"], ["unlock", false, false, "host"], ["lock", false, true, "host"]]);
    s.destroy();
  });
  it("says nothing as a level is built, revisited, rebuilt, restored or restarted", async () => {
    const { s, doors, locked } = await setup({}, [trap("cp", "checkpoint", 2, 3, { range: 0 })]);
    await s.act("interact");
    await s.act("moveBackward");
    const saved = s.getLastCheckpoint();
    expect(saved).not.toBeNull();
    expect(doors.splice(0)).toHaveLength(1);
    await s.teleport("B", 1, 1);
    await s.teleport("A", 2, 2);
    await s.rebuild();
    await s.restoreCheckpoint(saved!);
    await s.restart();
    expect([doors, locked]).toEqual([[], []]);
    s.destroy();
  });
});

describe("doorlocked", () => {
  it("fires for using it and for walking into it, as the log says", async () => {
    const { s, locked, doors, order } = await setup({ startsLocked: true, name: "" });
    const log: string[] = [];
    s.on("log", (l) => { log.push(l.text); });
    await s.act("interact");
    await s.act("moveForward");
    expect(locked.map(({ id, x, z, text }) => [id, x, z, text])).toEqual([["d", 2, 1, "It's locked"], ["d", 2, 1, "It's locked"]]);
    expect(locked[0].name).toBe("Door");
    expect(log.filter((t) => t === "It's locked")).toHaveLength(2);
    expect(order).toEqual(["doorlocked", "turn", "doorlocked", "turn"]);
    expect(doors).toEqual([]);
    s.destroy();
  });
});
