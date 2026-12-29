/**
 * Fluid gameplay in a session: drowning and acid hit the party's pool,
 * fluidchange, the host fluid API, and fluid in checkpoints (version 3).
 */
import { describe, expect, it, vi } from "vitest";
import type { FluidField } from "atomic-core";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { Level, PlacedObject } from "../model/types";
import type { SessionEvents } from "./session";
import type { CheckpointState } from "./checkpoint";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { defaultProps, getTrapType } = await import("../traps/registry");

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * A walled room, open at x 1..5, z 1..3 (7×5 level, id "A"), with a checkpoint at 5,3 (range 0).
 */
function room(): Level {
  const l = createLevel("A", 7, 5);
  l.id = "A";
  l.cells.solid.fill(1);
  for (let z = 1; z <= 3; z++) for (let x = 1; x <= 5; x++) l.cells.solid[z * 7 + x] = 0;
  l.cells.floorH.fill(0);
  l.objects.push(trap("cp", "checkpoint", 5, 3, { range: 0 }));
  return l;
}

async function setup(levels: Level[], over: MakeSessionOptions = {}) {
  const r = await makeSession({ levels, start: { x: 2, z: 2 }, party: { maxHp: 40, stats: { ac: 30 } }, ...over });
  await r.s.ready;
  const log: string[] = [];
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => { out.push(e); log.push(k); });
    return out;
  };
  return { ...r, on, log };
}

/** Fill the whole room one step deep with `fluid`, drowning `drowns`. */
const fill = (s: { addFluid(x: number, z: number, type: string, amount?: number, opts?: { radius?: number; drowns?: string }): number }, fluid = "water", drowns = "2") =>
  s.addFluid(3, 2, fluid, 1, { radius: 8, drowns });

const plateState = (s: { inspect(): { traps: { id: string; state: unknown }[] } }) => s.inspect().traps.find((t) => t.id === "plate")!.state;
const lastField = (calls: unknown[][]) => (calls[calls.length - 1] as [FluidField])[0];

describe("drowning", () => {
  it("a full room drowns the party each turn: drowning, then damage (drowning, the trap's dice), a flash and a number", async () => {
    const { s, fake, on, log } = await setup([room()]);
    const drown = on("drowning");
    const dmg = on("damage");
    fill(s);
    await s.act("wait");
    expect(drown).toHaveLength(1);
    expect(drown[0]).toMatchObject({ levelId: "A", x: 2, z: 2, type: "water", level: 7, amount: 2, sourceId: "fluid" });
    expect(drown[0].depth).toBeCloseTo(1, 3);
    expect(dmg).toHaveLength(1);
    expect(dmg[0]).toMatchObject({ amount: 2, lost: 2, damageType: "drowning", sourceId: "fluid", text: "You are drowning!", hp: 38 });
    expect(log.indexOf("drowning")).toBeLessThan(log.indexOf("damage"));
    expect(fake.calls.flashParty.length).toBeGreaterThan(0);
    expect(fake.calls.showFloatingText.some(([, text]) => text === "2")).toBe(true);
    await s.act("wait");
    await s.act("wait");
    expect(drown).toHaveLength(3);
    expect(s.getState().hp).toBe(34);
    s.destroy();
  });

  it("not before the cell is full: a slow source drowns only once the level reaches 7", async () => {
    const l = room();
    for (let z = 1; z <= 3; z++) for (let x = 1; x <= 5; x++) if (!(x === 2 && z === 2) && !(x === 5 && z === 3)) l.cells.solid[z * 7 + x] = 1;
    l.objects.push(trap("src", "fluidSource", 2, 2, { levelsPerTurn: 2, drowns: "2" }));
    const { s, on } = await setup([l]);
    const drown = on("drowning");
    const levels: number[] = [];
    for (let i = 0; i < 4; i++) { await s.act("wait"); levels.push(s.getFluidAt(2, 2)?.level ?? 0); }
    expect(levels.slice(0, 3).every((v) => v < 7)).toBe(true);
    expect(levels[3]).toBe(7);
    expect(drown).toHaveLength(1);
    expect(drown[0]).toMatchObject({ sourceId: "src" });
    s.destroy();
  });

  it("death by drowning goes the normal way (death event, party removed)", async () => {
    const { s, on } = await setup([room()]);
    const deaths = on("death");
    fill(s, "water", "50");
    await s.act("wait");
    expect(deaths).toHaveLength(1);
    expect(deaths[0]).toMatchObject({ sourceId: "fluid" });
    expect(s.getState().dead).toBe(true);
    s.destroy();
  });

  it("an open drain on the party's cell stops the drowning after enough turns", async () => {
    const l = room();
    // A drain works on its own cell only: a floor drain under the party keeps that cell dry.
    l.objects.push(trap("dr", "drain", 2, 2, { levelsPerTurn: 7, startsOpen: false, display: "floor" }));
    const { s, on } = await setup([l]);
    const drown = on("drowning");
    fill(s);
    await s.act("wait");
    expect(drown).toHaveLength(1);
    s.patchObject("dr", { open: true });
    for (let i = 0; i < 20; i++) await s.act("wait");
    const n = drown.length;
    await s.act("wait");
    expect(drown).toHaveLength(n);
    expect(s.getFluidAt(2, 2)?.level ?? 0).toBeLessThan(7); // water flowing in from the rest of the room overshoots until the next turn
    s.destroy();
  });

  it("a damage handler that teleports the party stops the rest of the turn's fluid damage", async () => {
    const { s, on } = await setup([room()]);
    const dmg = on("damage");
    s.on("damage", () => { void s.teleport("A", 5, 1); });
    fill(s, "acid");
    await s.act("wait");
    expect(dmg).toHaveLength(1); // drowning only; the acid's contact damage is skipped
    expect(dmg[0].damageType).toBe("drowning");
    s.destroy();
  });
});

describe("drowning in every fluid", () => {
  it.each(["sand", "mud"])("full %s reports drowning", async (fluid) => {
    const { s, on } = await setup([room()]);
    const dmg = on("damage");
    fill(s, fluid);
    await s.act("wait");
    expect(dmg.map((d) => d.damageType)).toEqual(["drowning"]);
    s.destroy();
  });
});

describe("acid", () => {
  it("shallow acid burns (contact damage, acid) without drowning", async () => {
    const { s, on } = await setup([room()]);
    const drown = on("drowning");
    const dmg = on("damage");
    s.addFluid(2, 2, "acid", 0.3);
    await s.act("wait");
    expect(drown).toHaveLength(0);
    expect(dmg).toHaveLength(1);
    expect(dmg[0]).toMatchObject({ damageType: "acid", sourceId: "fluid", text: "The acid burns!" });
    expect(dmg[0].amount).toBeGreaterThanOrEqual(1);
    expect(dmg[0].amount).toBeLessThanOrEqual(4);
    s.destroy();
  });

  it("deep acid hurts twice per turn, drowning first", async () => {
    const { s, on } = await setup([room()]);
    const dmg = on("damage");
    fill(s, "acid");
    await s.act("wait");
    expect(dmg.map((d) => d.damageType)).toEqual(["drowning", "acid"]);
    s.destroy();
  });

  it("a fluid type's damage type comes from the Fluids settings", async () => {
    const { s, on } = await setup([room()], { fluids: [{ id: "water", damage: "1", damageType: "cold" }] as never });
    const dmg = on("damage");
    s.addFluid(2, 2, "water", 0.3);
    await s.act("wait");
    expect(dmg[0]).toMatchObject({ amount: 1, damageType: "cold", text: "The water burns!" });
    s.destroy();
  });

  it("monsters wade unharmed", async () => {
    const l = room();
    l.objects.push({ id: "m", kind: "monster", x: 4, z: 3, props: { type: "goblin", hitDice: "2", hp: 5, behaviour: "idle" } });
    const { s, on } = await setup([l]);
    const hurt = on("monster");
    fill(s, "acid");
    for (let i = 0; i < 3; i++) await s.act("wait");
    expect(hurt).toHaveLength(0);
    s.destroy();
  });
});

describe("fluidchange", () => {
  it("fires while the water moves (flood first), then stops once it rests", async () => {
    const l = room();
    l.cells.floorH[3 * 7 + 5] = -1;
    l.objects.push(trap("src", "fluidSource", 1, 3, { levelsPerTurn: 7, drowns: "0" }));
    const { s, on } = await setup([l], { start: { x: 1, z: 3 } });
    const changes = on("fluidchange");
    await s.act("wait");
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ levelId: "A", reason: "flood", party: { type: "water" } });
    expect(changes[0].wetCells).toBeGreaterThan(0);
    await s.act("wait");
    s.patchObject("src", { open: false });
    for (let i = 0; i < 80; i++) await s.act("wait");
    expect(changes.length).toBeGreaterThan(1);
    expect(changes.slice(2).every((c) => c.reason === "flow")).toBe(true);
    const n = changes.length;
    await s.act("wait");
    await s.act("wait");
    expect(changes).toHaveLength(n);
    s.destroy();
  });
});

describe("host fluid API", () => {
  it("addFluid, getFluidAt and removeFluid", async () => {
    const { s, fake, on } = await setup([room()]);
    const changes = on("fluidchange");
    expect(s.getFluidAt(3, 2)).toBeNull();
    expect(s.addFluid(3, 2, "water", 1, { radius: 1 })).toBe(5);
    expect(fake.calls.setFluid.length).toBe(1);
    expect(changes).toEqual([expect.objectContaining({ reason: "host", wetCells: 5, party: expect.objectContaining({ type: "water", level: 7 }) })]);
    expect(s.getFluidAt(3, 2)).toEqual({ type: "water", depth: 1, level: 7 });
    expect(s.getFluidAt(0, 0)).toBeNull();
    expect(s.removeFluid(3, 2)).toBe(1);
    expect(s.getFluidAt(3, 2)).toBeNull();
    expect(s.removeFluid()).toBe(4);
    expect(lastField(fake.calls.setFluid).mass.every((m) => m === 0)).toBe(true);
    expect(s.removeFluid()).toBe(0);
    expect(changes).toHaveLength(3);
    s.destroy();
  });

  it("host drowning dice and its source id", async () => {
    const { s, on } = await setup([room()]);
    const drown = on("drowning");
    s.addFluid(3, 2, "water", 1, { radius: 8, drowns: "3" }); // the whole room, so it stays full
    await s.act("wait");
    expect(drown[0]).toMatchObject({ amount: 3, sourceId: "fluid" });
    s.destroy();
  });

  it("throws readable errors on bad input", async () => {
    const { s } = await setup([room()]);
    expect(() => s.addFluid(2, 2, "lava")).toThrow(/addFluid.*type to be one of this game's fluid ids \(water, sand, mud, acid\)/);
    expect(() => s.addFluid(99, 2, "water")).toThrow(/addFluid.*needs a cell on the level/);
    expect(() => s.addFluid(0, 0, "water")).toThrow(/cell \(0, 0\) is solid/);
    expect(s.addFluid(1, 1, "water", 0.5, { radius: 1 })).toBe(3); // with a radius, walls are skipped
    expect(() => s.addFluid(2, 2, "water", 0)).toThrow(/amount/);
    expect(() => s.addFluid(2, 2, "water", Number.NaN)).toThrow(/amount/);
    expect(() => s.addFluid(2, 2, "water", 1, { radius: 9 })).toThrow(/radius/);
    expect(() => s.addFluid(2, 2, "water", 1, { radius: 1.5 })).toThrow(/radius/);
    expect(() => s.addFluid(2, 2, "water", 1, { drowns: "lots" })).toThrow(/drowns/);
    expect(() => s.removeFluid(2)).toThrow(/removeFluid.*needs a cell/);
    expect(() => s.removeFluid(2, 2, -1)).toThrow(/radius/);
    expect(() => s.getFluidAt(-1, 0)).toThrow(/getFluidAt.*needs a cell/);
    s.destroy();
  });
});

describe("starting water", () => {
  /** The room with water standing on x 1 (`levels` deep on each of its 3 cells). */
  function pool(levels: number): Level {
    const l = room();
    for (let z = 1; z <= 3; z++) l.cells.water[z * 7 + 1] = levels;
    l.cells.water[0] = 7; // rock: ignored
    return l;
  }

  it("stands where it was painted on arrival, then flows out and levels with none lost", async () => {
    const { s, fake } = await setup([pool(14)]);
    expect(fake.calls.setFluid).toHaveLength(1);
    expect(s.getFluidAt(1, 1)).toMatchObject({ type: "water", level: 14 });
    expect(s.getFluidAt(2, 2)).toBeNull();
    for (let i = 0; i < 30; i++) await s.act("wait");
    expect(s.getFluidAt(5, 3)).not.toBeNull();
    expect(lastField(fake.calls.setFluid).mass.reduce((a, m) => a + m, 0)).toBeCloseTo(6, 2);
    s.destroy();
  });

  it("drowns like any other full cell", async () => {
    const l = room();
    for (let z = 1; z <= 3; z++) for (let x = 1; x <= 5; x++) l.cells.water[z * 7 + x] = 7;
    const { s, on } = await setup([l]);
    const drown = on("drowning");
    await s.act("wait");
    expect(drown).toHaveLength(1);
    s.destroy();
  });

  it("under a sea put there on arrival, all of it is left when the sea has gone", async () => {
    const l = pool(14);
    for (let z = 1; z <= 3; z++) for (let x = 1; x <= 5; x++) l.cells.floorH[z * 7 + x] = -4;
    const { s, fake } = await setup([l]);
    s.setSea({ height: 1, levelsPerTurn: 0, drowns: "" });
    expect(s.getFluidAt(5, 3)).toMatchObject({ level: 35 });
    s.setSea(null);
    for (let i = 0; i < 15; i++) await s.act("wait");
    expect(lastField(fake.calls.setFluid).mass.reduce((a, m) => a + m, 0)).toBeCloseTo(6, 2);
    s.destroy();
  });

  it("setDrowning turns its drowning off, for a game with rules of its own", async () => {
    const l = room();
    for (let z = 1; z <= 3; z++) for (let x = 1; x <= 5; x++) l.cells.water[z * 7 + x] = 7;
    const { s, on } = await setup([l]);
    const drown = on("drowning");
    s.setDrowning("water", "");
    await s.act("wait");
    expect(drown).toHaveLength(0);
    s.setDrowning("water", "2");
    await s.act("wait");
    expect(drown.map((d) => d.amount)).toEqual([2]);
    expect(() => s.setDrowning("lava", "")).toThrow(/setDrowning.*water, sand, mud, acid/);
    expect(() => s.setDrowning("water", "lots")).toThrow(/setDrowning.*dice/);
    s.destroy();
  });

  it("is poured once: water taken away stays away on a restore, and a restart brings it back", async () => {
    const { s } = await setup([pool(7)], { start: { x: 5, z: 1 } });
    s.removeFluid();
    await s.act("turnRight");
    await s.act("turnRight");
    await s.act("moveForward");
    await s.act("moveForward"); // onto the checkpoint, dry
    await settle();
    await s.restoreCheckpoint(JSON.parse(JSON.stringify(s.getLastCheckpoint()!)) as CheckpointState);
    expect(s.getFluidAt(1, 1)).toBeNull();
    await s.restart();
    expect(s.getFluidAt(1, 1)).toMatchObject({ level: 7 });
    s.destroy();
  });
});

describe("fluid in checkpoints", () => {
  /** Let three sources pour, then walk to the checkpoint at 5,3 (taking it mid-flood). */
  async function midFlood() {
    const l = room();
    l.objects.push(...([[1, 1], [3, 2], [5, 2]] as const).map(([x, z], i) => trap(`src${i}`, "fluidSource", x, z, { levelsPerTurn: 7, drowns: "1d6" })));
    const r = await setup([l], { start: { x: 5, z: 1 }, party: { maxHp: 400, stats: { ac: 30 } } });
    await r.s.act("wait");
    await r.s.act("turnRight");
    await r.s.act("turnRight"); // facing south
    await r.s.act("moveForward");
    await r.s.act("moveForward"); // onto the checkpoint
    await settle();
    const saved = r.s.getLastCheckpoint()!;
    expect(saved).not.toBeNull();
    return { ...r, saved: JSON.parse(JSON.stringify(saved)) as CheckpointState };
  }

  it("saves the level's fluid (version 3) and restores it exactly, continuing with the same masses and damage rolls", async () => {
    const a = await midFlood();
    expect(a.saved.version).toBe(6);
    expect(a.saved.levels.A!.fluid).toBeDefined();
    const dmgA = a.on("damage");
    for (let i = 0; i < 20; i++) await a.s.act("wait");
    const massA = [...lastField(a.fake.calls.setFluid).mass];
    const rollsA = dmgA.map((d) => d.amount);
    expect(rollsA.length).toBeGreaterThan(0);

    await a.s.restoreCheckpoint(a.saved);
    const restored = lastField(a.fake.calls.setFluid);
    expect(a.s.getFluidAt(5, 3)).not.toBeNull();
    const dmgB = a.on("damage");
    for (let i = 0; i < 20; i++) await a.s.act("wait");
    const massB = [...lastField(a.fake.calls.setFluid).mass];
    expect(restored).toBeDefined();
    expect(massB).toEqual(massA);
    expect(dmgB.map((d) => d.amount)).toEqual(rollsA);
    a.s.destroy();
  });

  it("restoring brings the water back before the first turn; a version 2 checkpoint restores dry", async () => {
    const a = await midFlood();
    const n = a.fake.calls.setFluid.length;
    await a.s.restoreCheckpoint(a.saved);
    expect(a.fake.calls.setFluid.length).toBe(n + 1); // drawn at once on the rebuilt level
    const v2 = JSON.parse(JSON.stringify(a.saved)) as CheckpointState;
    v2.version = 2;
    delete v2.levels.A!.fluid;
    await a.s.restoreCheckpoint(v2);
    expect(a.s.getFluidAt(5, 3)).toBeNull();
    a.s.destroy();
  });

  it("a wet water plate stays wet across a restore (no leave on the first turn after)", async () => {
    const l = room();
    l.objects.push(trap("plate", "pressurePlate", 3, 1, { who: "water", level: 1, rearm: "always" }));
    const { s, on } = await setup([l], { start: { x: 5, z: 2 } });
    const sims = on("sim");
    fill(s, "water", "0");
    await s.act("wait");
    expect(plateState(s)).toMatchObject({ wet: true });
    await s.act("turnRight");
    await s.act("turnRight");
    await s.act("moveForward"); // facing south onto the checkpoint at 5,3
    await settle();
    const saved = JSON.parse(JSON.stringify(s.getLastCheckpoint()!)) as CheckpointState;
    await s.restoreCheckpoint(saved);
    const before = sims.length;
    await s.act("wait");
    const plateEvents = sims.slice(before).filter((e) => e.event.sourceId === "plate");
    expect(plateEvents).toHaveLength(0);
    expect(plateState(s)).toMatchObject({ wet: true });
    s.destroy();
  });

  it("restart clears the water and the restored fluid", async () => {
    const a = await midFlood();
    await a.s.restart();
    expect(a.s.getFluidAt(2, 2)).toBeNull();
    a.s.destroy();
  });
});

describe("drowning in a sea", () => {
  /** The room with its floor at `floor` and a sea at 0. */
  const flooded = (floor: number, props: Record<string, unknown> = {}): Level => {
    const l = room();
    l.cells.floorH.fill(floor);
    l.objects.push(trap("sea", "sea", 1, 1, { height: 0, drowns: "3", ...props }));
    return l;
  };

  it("drowns at 28 levels (the default eye), with its own dice and id, and not at 27", async () => {
    const { s, on } = await setup([flooded(-4)]);
    const drown = on("drowning"), dmg = on("damage");
    s.setSea({ height: -1 / 7, levelsPerTurn: 0, drowns: "2" });
    await s.act("wait");
    expect(s.getFluidAt(2, 2)!.level).toBe(27);
    expect(drown).toHaveLength(0);
    s.resetSea();
    await s.act("wait");
    expect(drown).toMatchObject([{ level: 28, depth: 4, amount: 3, sourceId: "sea", type: "water" }]);
    expect(dmg).toMatchObject([{ amount: 3, damageType: "drowning", sourceId: "sea" }]);
    s.destroy();
  });

  it("a raised camera needs more", async () => {
    const graphics = { cameraOffsetX: 0, cameraOffsetY: 0.3, cameraOffsetZ: 0 } as never; // eye at 0.96 cells: 41 levels
    for (const [floor, drowned] of [[-5, 0], [-6, 1]] as const) {
      const { s, on } = await setup([flooded(floor)], { graphics });
      const drown = on("drowning");
      await s.act("wait");
      expect(drown, `floor ${floor}`).toHaveLength(drowned);
      s.destroy();
    }
  });

  it("other fluid still drowns at 7 on a level with a sea", async () => {
    const { s, on } = await setup([flooded(0, { height: -1 })]);
    const drown = on("drowning");
    fill(s);
    await s.act("wait");
    expect(drown).toMatchObject([{ level: 7, amount: 2, sourceId: "fluid" }]);
    s.destroy();
  });

  it("an acid sea burns at 1 level and doesn't drown there", async () => {
    const { s, on } = await setup([flooded(0, { startsOpen: false })]);
    const drown = on("drowning"), dmg = on("damage");
    s.setSea({ height: 1 / 7, type: "acid", levelsPerTurn: 0 });
    await s.act("wait");
    expect(s.getFluidAt(2, 2)!.level).toBe(1);
    expect(dmg).toMatchObject([{ damageType: "acid", sourceId: "fluid" }]);
    expect(drown).toHaveLength(0);
    s.destroy();
  });
});
