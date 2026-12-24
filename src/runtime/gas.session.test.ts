/**
 * Gas clouds in a session: the per-turn gas step and exposure, doors,
 * gas in checkpoints (version 5), restart, and no new click or hover targets.
 */
import { describe, expect, it, vi } from "vitest";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { Level, PlacedObject } from "../model/types";
import type { SessionEvents } from "./session";
import type { CheckpointState } from "./checkpoint";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { defaultProps, getTrapType } = await import("../traps/registry");

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const gasTrap = (x: number, z: number, props: Record<string, unknown> = {}) =>
  trap("g", "gas", x, z, { gas: "poison", damage: "3", saveVs: "none", rearm: "once", ...props });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** A walled `w`×3 level (id "A") open along row z = 1 from x 1 to w - 2. */
function corridor(w: number, objects: PlacedObject[]): Level {
  const l = createLevel("A", w, 3);
  l.id = "A";
  l.cells.solid.fill(1);
  for (let x = 1; x <= w - 2; x++) l.cells.solid[w + x] = 0;
  l.cells.floorH.fill(0);
  l.objects.push(...objects);
  return l;
}

/** A walled room open at x 1..5, z 1..3 (7×5, id "A") with a checkpoint at 5,3 (range 0). */
function room(objects: PlacedObject[]): Level {
  const l = createLevel("A", 7, 5);
  l.id = "A";
  l.cells.solid.fill(1);
  for (let z = 1; z <= 3; z++) for (let x = 1; x <= 5; x++) l.cells.solid[z * 7 + x] = 0;
  l.cells.floorH.fill(0);
  l.objects.push(trap("cp", "checkpoint", 5, 3, { range: 0 }), ...objects);
  return l;
}

async function setup(levels: Level[], over: MakeSessionOptions = {}) {
  const r = await makeSession({ levels, start: { x: 2, z: 2 }, party: { maxHp: 400, stats: { ac: 30 } }, ...over });
  await r.s.ready;
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => out.push(e));
    return out;
  };
  return { ...r, on };
}

describe("gas in a session", () => {
  it("hurts the party each turn it ends in the cloud, stops once it walks out, and is gone after Fades over", async () => {
    const { s, on } = await setup([corridor(16, [gasTrap(1, 1, { cloudSize: 1, fadeTurns: 12 })])], { start: { x: 1, z: 1, facing: 1 } });
    const dmg = on("damage");
    s.fire("g");
    expect(dmg).toHaveLength(0); // it puffs now and hurts at the end of the next turn
    await s.act("wait");
    await s.act("wait");
    expect(dmg.map((d) => [d.sourceId, d.amount])).toEqual([["g", 3], ["g", 3]]);
    for (let i = 0; i < 9; i++) await s.act("moveForward"); // east, out of the cloud, to x 10
    expect(s.getState().x).toBe(10);
    const n = dmg.length;
    await s.act("wait");
    expect(dmg).toHaveLength(n);
    // The cloud is gone after its 12 turns: back on the trap's cell nothing happens.
    await s.teleport("A", 1, 1);
    await s.act("wait");
    await s.act("wait");
    expect(dmg).toHaveLength(n);
    s.destroy();
  });

  it("a Fades over 1 trap still hurts the party once (the turn it goes off counts)", async () => {
    const { s, on } = await setup([corridor(16, [gasTrap(1, 1, { cloudSize: 1, fadeTurns: 1 })])], { start: { x: 1, z: 1, facing: 1 } });
    const dmg = on("damage");
    s.fire("g");
    await s.act("wait");
    await s.act("wait");
    await s.act("wait");
    expect(dmg.map((d) => d.sourceId)).toEqual(["g"]);
    s.destroy();
  });

  it("a closed door holds the gas back until it opens", async () => {
    const l = corridor(9, [gasTrap(1, 1, { cloudSize: 20, fadeTurns: 40 }), trap("d", "door", 4, 1, { startsOpen: false })]);
    const { s, on } = await setup([l], { start: { x: 6, z: 1 } });
    const dmg = on("damage");
    s.fire("g");
    for (let i = 0; i < 6; i++) await s.act("wait");
    expect(dmg).toHaveLength(0);
    s.patchObject("d", { open: true });
    for (let i = 0; i < 4; i++) await s.act("wait");
    expect(dmg.some((d) => d.sourceId === "g")).toBe(true);
    s.destroy();
  });

  it("hover and clicks on a gassy cell behave as without gas", async () => {
    const { s, fake } = await setup([room([gasTrap(1, 1, { cloudSize: 30, fadeTurns: 40 })])]);
    fake.pick = () => ({ cx: 3.5, cz: 2.5 });
    const hover = s.hoverAt(1, 1);
    s.fire("g");
    await s.act("wait");
    expect(s.hoverAt(1, 1)).toEqual(hover);
    expect(s.clickAt(1, 1)).toBe(false);
    s.destroy();
  });
});

describe("gas in checkpoints", () => {
  /** Puff a big, long cloud over the room, then walk to the checkpoint at 5,3 (taking it mid-cloud). */
  async function midCloud(level = room([gasTrap(1, 2, { cloudSize: 30, fadeTurns: 30, damage: "1d6" })])) {
    const r = await setup([level], { start: { x: 5, z: 1 } });
    r.s.fire("g");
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

  it("saves the level's gas (version 5); restoring gives the same damage rolls as playing on", async () => {
    const a = await midCloud();
    expect(a.saved.version).toBe(6);
    expect(a.saved.levels.A!.gas).toBeDefined();
    const dmgA = a.on("damage");
    for (let i = 0; i < 6; i++) await a.s.act("wait");
    const rollsA = dmgA.map((d) => d.amount);
    expect(rollsA.length).toBe(6);
    await a.s.restoreCheckpoint(a.saved);
    const dmgB = a.on("damage");
    for (let i = 0; i < 6; i++) await a.s.act("wait");
    expect(dmgB.map((d) => d.amount)).toEqual(rollsA);
    a.s.destroy();
  });

  it("restoring after the gas trap was deleted from the level: no throw, no gas", async () => {
    const a = await midCloud();
    a.s.destroy();
    const edited = room([]);
    const b = await setup([edited], { start: { x: 5, z: 1 } });
    const dmg = b.on("damage");
    await b.s.restoreCheckpoint(a.saved);
    for (let i = 0; i < 3; i++) await b.s.act("wait");
    expect(dmg).toEqual([]);
    b.s.destroy();
  });

  it("restart clears the gas", async () => {
    const a = await midCloud();
    await a.s.restart();
    const dmg = a.on("damage");
    for (let i = 0; i < 3; i++) await a.s.act("wait");
    expect(dmg).toEqual([]);
    a.s.destroy();
  });
});
