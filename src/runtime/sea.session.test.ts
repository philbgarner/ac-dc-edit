/**
 * The sea in a session: Sea objects on arrival, switched by links and as a tide, the host's
 * setSea/resetSea/getSea, the "seachange" event, and seas in checkpoints (version 6).
 */
import { describe, expect, it, vi } from "vitest";
import type { FluidField } from "atomic-core";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { Level, Link, PlacedObject } from "../model/types";
import type { SessionEvents } from "./session";
import type { CheckpointState } from "./checkpoint";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { defaultProps, getTrapType } = await import("../traps/registry");

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const link = (from: string, to: string, action: Link["action"]): Link => ({ id: `${from}-${to}-${action}`, from, to, action });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const W = 8;

/** A walled 8×3 beach, row z = 1: floors 1 (x 1, 2: the party's), 0, -1, -2, -4 (x 6), with a checkpoint at 2,1 (range 0). */
function beach(id: string, objects: PlacedObject[] = [], links: Link[] = []): Level {
  const l = createLevel(id, W, 3);
  l.id = id;
  l.cells.solid.fill(1);
  l.cells.floorH.fill(0);
  [1, 1, 0, -1, -2, -4].forEach((f, i) => { l.cells.solid[W + 1 + i] = 0; l.cells.floorH[W + 1 + i] = f; });
  l.objects.push(trap("cp", "checkpoint", 2, 1, { range: 0 }), ...objects);
  l.links.push(...links);
  return l;
}

type SeaCall = [FluidField, { easeMs?: number; sea?: { surface: number; mask: Uint8Array } | null }];

async function setup(levels: Level[], over: MakeSessionOptions = {}) {
  const r = await makeSession({ levels, start: { x: 1, z: 1, facing: 1 }, party: { maxHp: 40, stats: { ac: 30 } }, ...over });
  await r.s.ready;
  const log: string[] = [];
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => { out.push(e); log.push(k); });
    return out;
  };
  return { ...r, on, log, drawn: () => r.fake.calls.setFluid as unknown as SeaCall[] };
}
type S = Awaited<ReturnType<typeof setup>>["s"];
const row = (s: S) => [1, 2, 3, 4, 5, 6].map((x) => s.getFluidAt(x, 1)?.level ?? 0);
const waits = async (s: S, n: number) => { for (let i = 0; i < n; i++) await s.act("wait"); };

describe("Sea objects", () => {
  it("a sea that starts on is full when the level is first shown, drawn at once with no events, and then rests", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)])]);
    const sea = a.on("seachange"), fluid = a.on("fluidchange");
    expect(row(a.s)).toEqual([0, 0, 0, 7, 14, 28]);
    expect(a.s.getSea()).toEqual({ type: "water", height: 0, target: 0, levelsPerTurn: 7, sourceId: "sea", host: false });
    expect(a.drawn()).toHaveLength(1);
    expect(a.drawn()[0][1]).toMatchObject({ easeMs: 0, sea: { surface: 0 } });
    expect([...a.drawn()[0][1].sea!.mask.slice(W, 2 * W)]).toEqual([0, 0, 0, 0, 1, 1, 1, 0]);
    await waits(a.s, 3);
    expect(sea).toHaveLength(0);
    expect(fluid).toHaveLength(0);
    expect(a.drawn()).toHaveLength(1); // nothing moved: nothing redrawn
    a.s.destroy();
  });

  it("a level without a sea builds no fluid world and has no sea", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, { startsOpen: false })])]);
    await waits(a.s, 2);
    expect(a.s.getSea()).toBeNull();
    expect(a.drawn()).toHaveLength(0);
    a.s.destroy();
  });

  it("a lever turns it off: it falls per turn from that turn on, with events, until it has gone", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1), trap("lv", "wallButton", 1, 1)], [link("lv", "sea", "close")])]);
    const sea = a.on("seachange"), fluid = a.on("fluidchange");
    a.s.fire("lv");
    await waits(a.s, 6);
    expect(sea.map((e) => e.height)).toEqual([-1, -2, -3, null]);
    expect(sea[0]).toMatchObject({ levelId: "A", type: "water", target: null, sourceId: "sea" });
    expect(sea[3]).toMatchObject({ type: "water", target: null, sourceId: "sea" });
    expect(fluid.map((e) => e.reason)).toEqual(["sea", "sea", "sea", "sea"]);
    expect(a.log.slice(0, 4)).toEqual(["fluidchange", "seachange", "fluidchange", "seachange"]);
    expect(row(a.s)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(a.s.getSea()).toBeNull();
    expect(a.drawn()[a.drawn().length - 1][1].sea).toBeNull();
    a.s.destroy();
  });

  it("two seas make a tide: switching the high one off and on moves the level between them", async () => {
    const a = await setup([beach("A", [trap("low", "sea", 1, 1, { height: -2 }), trap("high", "sea", 1, 1, { height: 0 }), trap("lv", "wallButton", 1, 1)], [link("lv", "high", "toggle")])]);
    expect(a.s.getSea()).toMatchObject({ height: 0, sourceId: "high" });
    a.s.fire("lv");
    await waits(a.s, 1);
    expect(a.s.getSea()).toMatchObject({ height: -1, target: -2, sourceId: "low" });
    await waits(a.s, 3);
    expect(row(a.s)).toEqual([0, 0, 0, 0, 0, 14]);
    a.s.fire("lv");
    await waits(a.s, 4);
    expect(row(a.s)).toEqual([0, 0, 0, 7, 14, 28]);
    a.s.destroy();
  });

  it("a Water source that runs into it reports \"flood\", then \"drain\" once it stops, and the sea stays", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1), trap("src", "fluidSource", 3, 1, { levelsPerTurn: 7, runTurns: 3 })])]);
    const fluid = a.on("fluidchange"), sea = a.on("seachange");
    await waits(a.s, 30);
    expect(fluid.slice(0, 3).map((e) => e.reason)).toEqual(["flood", "flood", "flood"]);
    expect(fluid.slice(3).every((e) => e.reason === "drain" || e.reason === "flow")).toBe(true);
    expect(sea).toHaveLength(0);
    expect(row(a.s)).toEqual([0, 0, 0, 7, 14, 28]);
    a.s.destroy();
  });

  it("a Water source under it doesn't use up its Run for (turns)", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1), trap("src", "fluidSource", 5, 1, { runTurns: 2 })])]);
    await waits(a.s, 5);
    expect(a.s.inspect().traps.find((t) => t.id === "src")!.state).toMatchObject({ open: true, poured: 0 });
    a.s.destroy();
  });

  it("each level has its own; one left behind doesn't move until the party is back", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1), trap("lv", "wallButton", 1, 1)], [link("lv", "sea", "close")]), beach("B", [trap("sea", "sea", 1, 1, { fluid: "acid", height: -2 })])]);
    a.s.fire("lv");
    await waits(a.s, 1);
    await a.s.teleport("B", 1, 1);
    expect(a.s.getSea()).toMatchObject({ type: "acid", height: -2 });
    await waits(a.s, 5);
    await a.s.teleport("A", 1, 1);
    expect(a.s.getSea()).toMatchObject({ height: -1, target: null });
    a.s.destroy();
  });
});

describe("setSea, resetSea and getSea", () => {
  it("overrides the placed sea from the next turn; null holds it off; resetSea hands back", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, { height: -2 })])]);
    const sea = a.on("seachange");
    a.s.setSea({ height: 0.5, type: "acid", levelsPerTurn: 10, drowns: "2d4" });
    expect(a.s.getSea()).toEqual({ type: "water", height: -2, target: 4 / 7, levelsPerTurn: 7, sourceId: "sea", host: true });
    expect(sea).toHaveLength(0);
    await waits(a.s, 3);
    expect(sea.map((e) => e.height)).toEqual([-4 / 7, 4 / 7]);
    expect(sea[0]).toMatchObject({ type: "acid", sourceId: "fluid", target: 4 / 7 });
    expect(a.s.getFluidAt(3, 1)).toMatchObject({ type: "acid", level: 4 });
    a.s.setSea(null);
    await waits(a.s, 6);
    expect(a.s.getSea()).toBeNull();
    await waits(a.s, 2);
    expect(a.s.getSea()).toBeNull();
    a.s.resetSea();
    await waits(a.s, 5);
    expect(a.s.getSea()).toMatchObject({ type: "water", height: -2, target: -2, sourceId: "sea", host: false });
    a.s.destroy();
  });

  it("levelsPerTurn 0 is drawn at once, with fluidchange (host) and seachange; the same again does nothing", async () => {
    const a = await setup([beach("A")]);
    const sea = a.on("seachange"), fluid = a.on("fluidchange");
    a.s.setSea({ height: 1, levelsPerTurn: 0 });
    expect(row(a.s)).toEqual([0, 0, 7, 14, 21, 35]);
    expect(a.drawn()).toHaveLength(1);
    expect(fluid).toMatchObject([{ reason: "host", wetCells: 4 }]);
    expect(sea).toMatchObject([{ height: 1, target: 1, type: "water", sourceId: "fluid" }]);
    a.s.setSea({ height: 1, levelsPerTurn: 0 });
    await waits(a.s, 1);
    expect(sea).toHaveLength(1);
    a.s.destroy();
  });

  it("throws a readable Error for bad input, changing nothing, and with no level loaded", async () => {
    const a = await setup([beach("A")]);
    for (const [v, m] of [[{ height: NaN }, /height/], [{ height: 101 }, /height/], [{ height: 0, type: "sand" }, /flowing fluid ids/], [{ height: 0, levelsPerTurn: 1.5 }, /levelsPerTurn/], [{ height: 0, drowns: "x" }, /drowns/], [undefined, /an object/]] as const)
      expect(() => a.s.setSea(v as never)).toThrow(m);
    await waits(a.s, 1);
    expect(a.s.getSea()).toBeNull();
    a.s.destroy();
    expect(() => a.s.setSea(null)).toThrow(/no level loaded/);
    expect(() => a.s.resetSea()).toThrow(/no level loaded/);
    expect(() => a.s.getSea()).toThrow(/no level loaded/);
  });

  it("restart forgets the override", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)])]);
    a.s.setSea(null);
    await waits(a.s, 6);
    expect(a.s.getSea()).toBeNull();
    await a.s.restart();
    expect(a.s.getSea()).toMatchObject({ height: 0, host: false });
    a.s.destroy();
  });
});

describe("seas in checkpoints (version 6)", () => {
  /** Step onto the checkpoint at 2,1 and return the save, as JSON. */
  async function save(a: Awaited<ReturnType<typeof setup>>) {
    await a.s.act("moveForward");
    await settle();
    const saved = a.s.getLastCheckpoint();
    expect(saved).not.toBeNull();
    return JSON.parse(JSON.stringify(saved)) as CheckpointState;
  }

  it("a moving sea comes back where it was, with no events, and goes on", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1), trap("lv", "wallButton", 1, 1)], [link("lv", "sea", "close")])]);
    a.s.fire("lv");
    const saved = await save(a);
    expect(saved.version).toBe(6);
    expect(saved.levels.A!.fluid!.sea).toMatchObject({ surface: -7, falling: true });
    await waits(a.s, 5);
    expect(a.s.getSea()).toBeNull();
    const sea = a.on("seachange");
    await a.s.restoreCheckpoint(saved);
    expect(sea).toHaveLength(0);
    expect(a.s.getSea()).toMatchObject({ height: -1, target: null });
    await waits(a.s, 1);
    expect(sea).toMatchObject([{ height: -2 }]);
    a.s.destroy();
  });

  it("keeps the host's override while it moves", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)])]);
    a.s.setSea({ height: 1, levelsPerTurn: 2 });
    const saved = await save(a);
    await a.s.restart();
    await a.s.restoreCheckpoint(saved);
    expect(a.s.getSea()).toEqual({ type: "water", height: 2 / 7, target: 1, levelsPerTurn: 2, sourceId: "fluid", host: true });
    a.s.destroy();
  });

  it("keeps it held off, also on a level that is otherwise dry", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)])]);
    a.s.setSea(null);
    await waits(a.s, 6);
    const saved = await save(a);
    expect(saved.levels.A!.fluid!.seaHost).toBeNull();
    await a.s.restart();
    expect(a.s.getSea()).not.toBeNull();
    await a.s.restoreCheckpoint(saved);
    await waits(a.s, 2);
    expect(a.s.getSea()).toBeNull();
    a.s.resetSea();
    await waits(a.s, 1);
    expect(a.s.getSea()).not.toBeNull();
    a.s.destroy();
  });

  it("a level not visited since a restore keeps its sea and override in the next save", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)]), beach("B")]);
    a.s.setSea({ height: 1, levelsPerTurn: 1 });
    await waits(a.s, 1);
    await a.s.teleport("B", 1, 1);
    const first = await save(a);
    await a.s.restoreCheckpoint(first);
    await a.s.act("moveBackward");
    const second = await save(a);
    expect(second.levels.A!.fluid).toEqual(first.levels.A!.fluid);
    expect(second.levels.A!.fluid).toMatchObject({ sea: { surface: 1 }, seaHost: { surface: 7 } });
    a.s.destroy();
  });

  it("a version 5 checkpoint loads: a sea that is on is there from the start", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)])]);
    const saved = await save(a);
    saved.version = 5;
    delete saved.levels.A!.fluid;
    await a.s.restoreCheckpoint(saved);
    expect(a.s.getSea()).toMatchObject({ height: 0 });
    a.s.destroy();
  });

  it("a version 5 checkpoint with water on the level still shows the whole sea at once", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)])]);
    a.s.addFluid(1, 1, "water", 0.5);
    const saved = await save(a);
    saved.version = 5;
    delete saved.levels.A!.fluid!.sea;
    delete saved.levels.A!.fluid!.seaSeen;
    const sea = a.on("seachange");
    await a.s.restoreCheckpoint(saved);
    expect(a.s.getSea()).toMatchObject({ height: 0 });
    await waits(a.s, 1);
    expect(sea).toHaveLength(0);
    a.s.destroy();
  });

  it("a sea that is on but hasn't started to rise doesn't come back full", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1)])]);
    a.s.setSea(null);
    await waits(a.s, 6);
    a.s.resetSea(); // no turn passes before the save
    await a.s.teleport("A", 2, 1);
    await settle();
    const saved = JSON.parse(JSON.stringify(a.s.getLastCheckpoint())) as CheckpointState;
    expect(saved.levels.A).toBeDefined();
    await a.s.restoreCheckpoint(saved);
    expect(a.s.getSea()).toBeNull();
    await waits(a.s, 1);
    expect(a.s.getSea()).toMatchObject({ height: -3 });
    a.s.destroy();
  });
});

describe("terrain changes in a resting sea", () => {
  it("a door opened under water fills and fires fluidchange once, no seachange", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1), trap("door", "door", 5, 1), trap("lv", "wallButton", 1, 1)], [link("lv", "door", "open")])]);
    expect(row(a.s)).toEqual([0, 0, 0, 7, 0, 28]);
    const fluid = a.on("fluidchange"), sea = a.on("seachange");
    a.s.fire("lv");
    await waits(a.s, 3);
    expect(row(a.s)).toEqual([0, 0, 0, 7, 14, 28]);
    expect(fluid.map((e) => [e.reason, e.wetCells])).toEqual([["flow", 3]]);
    expect(sea).toHaveLength(0);
    a.s.destroy();
  });
});

describe("a Sea with a tide", () => {
  const TIDE = { tide: true, height: 0, lowHeight: -2, lowTurns: 3, risingTurns: 2, highTurns: 3, fallingTurns: 2 };
  const heights = async (s: S, n: number) => {
    const out: (number | undefined)[] = [];
    for (let i = 0; i < n; i++) { await s.act("wait"); out.push(s.getSea()?.height); }
    return out;
  };

  it("rises and falls by itself, says when it turns, and getTide follows it", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, TIDE)])]);
    const turned = a.on("tidechange");
    expect(a.s.getSea()).toMatchObject({ height: -2, target: -2 });
    expect(a.s.getTide()).toEqual({ phase: "low", part: 0, turnsLeft: 3, sourceId: "sea" });
    // Turn 1, 2 low; 3, 4 rising; 5-7 high; 8, 9 falling; 10 low.
    expect(await heights(a.s, 10)).toEqual([-2, -2, -2, -1, 0, 0, 0, 0, -1, -2]);
    expect(turned.map((e) => [e.turn, e.phase])).toEqual([[3, "rising"], [5, "high"], [8, "falling"], [10, "low"]]);
    expect(turned[0]).toEqual({ levelId: "A", turn: 3, phase: "rising", sourceId: "sea" });
    a.s.destroy();
  });

  it("keeps its quest token up to date without a line in the log, and a trigger on it opens a door the same turn", async () => {
    const level = beach("A", [
      trap("sea", "sea", 1, 1, TIDE), trap("when", "tokenTrigger", 1, 1, { condition: "tide=high" }), trap("src", "fluidSource", 1, 1, { startsOpen: false }),
    ], [{ ...link("when", "src", "open"), event: "on" }, { ...link("when", "src", "close"), event: "off" }]);
    const a = await setup([level]);
    const lines: string[] = [];
    a.s.on("log", (l) => lines.push(l.text));
    const open = () => a.s.inspect().traps.find((t) => t.id === "src")!.state.open;
    expect(a.s.getToken("tide")).toBe("low");
    await waits(a.s, 4);
    expect([a.s.getToken("tide"), open()]).toEqual(["rising", false]);
    await waits(a.s, 1);
    expect([a.s.getToken("tide"), open()]).toEqual(["high", true]);
    await waits(a.s, 3);
    expect([a.s.getToken("tide"), open()]).toEqual(["falling", false]);
    expect(lines.filter((l) => l.startsWith("Quest:"))).toEqual([]);
    a.s.setToken("other", 1);
    expect(lines).toContain("Quest: other = 1");
    a.s.destroy();
  });

  it("goes on while the party is on another level, and is where it should be on the way back", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, TIDE)]), beach("B")]);
    await waits(a.s, 1);
    await a.s.teleport("B", 1, 1);
    expect(a.s.getTide()).toBeNull();
    await waits(a.s, 4); // turn 5: high
    const moved = a.on("seachange"), turned = a.on("tidechange");
    await a.s.teleport("A", 1, 1);
    expect(a.s.getSea()).toMatchObject({ height: 0 });
    expect(a.s.getToken("tide")).toBe("high");
    expect([moved.length, turned.length]).toEqual([0, 0]);
    a.s.destroy();
  });

  it("restarts, restores and gives way to setSea", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, TIDE)])]);
    await a.s.act("moveForward"); // onto the checkpoint, turn 1
    await settle();
    await waits(a.s, 4);
    expect(a.s.getTide()!.phase).toBe("high");
    await a.s.restoreCheckpoint();
    expect([a.s.getTide()!.phase, a.s.getToken("tide"), a.s.getSea()!.height]).toEqual(["low", "low", -2]);
    await waits(a.s, 4);
    await a.s.restart();
    expect([a.s.getTide()!.turnsLeft, a.s.getToken("tide"), a.s.getSea()!.height]).toEqual([3, "low", -2]);
    a.s.setSea({ height: 1, levelsPerTurn: 0 });
    expect(a.s.getTide()).toBeNull();
    a.s.resetSea();
    expect(a.s.getTide()!.phase).toBe("low");
    a.s.destroy();
  });

  it("never moves faster than Levels per turn", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, { ...TIDE, levelsPerTurn: 1 })])]);
    const h = (await heights(a.s, 8)).map((x) => Math.round(x! * 7));
    expect(h).toEqual([-14, -14, -14, -13, -12, -11, -10, -9]);
    a.s.destroy();
  });

  it("keeps its phase and token while another sea is higher", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, TIDE), trap("floor", "sea", 1, 1, { height: -1 })])]);
    const turned = a.on("tidechange");
    expect(a.s.getSea()).toMatchObject({ height: -1, sourceId: "floor" });
    expect([a.s.getTide()?.phase, a.s.getToken("tide")]).toEqual(["low", "low"]);
    expect(await heights(a.s, 10)).toEqual([-1, -1, -1, -1, 0, 0, 0, 0, -1, -1]);
    expect(turned.map((e) => e.phase)).toEqual(["rising", "high", "falling", "low"]);
    expect(a.s.getToken("tide")).toBe("low");
    a.s.destroy();
  });

  it("doesn't jump when the party teleports within the level", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, { ...TIDE, levelsPerTurn: 1 })])]);
    await waits(a.s, 5); // high tide, the water far behind
    const before = a.s.getSea()!.height;
    expect(before).toBeLessThan(-1);
    await a.s.teleport("A", 3, 1);
    expect(a.s.getSea()!.height).toBe(before);
    a.s.destroy();
  });

  it("has set its token by the time levelchange is heard", async () => {
    const a = await setup([beach("A", [trap("sea", "sea", 1, 1, TIDE)]), beach("B")]);
    await a.s.teleport("B", 1, 1);
    await waits(a.s, 5);
    const heard: unknown[] = [];
    a.s.on("levelchange", () => heard.push([a.s.getTide()?.phase, a.s.getToken("tide")]));
    await a.s.teleport("A", 1, 1);
    await a.s.restart();
    expect(heard).toEqual([["high", "high"], ["low", "low"]]);
    a.s.destroy();
  });
});
