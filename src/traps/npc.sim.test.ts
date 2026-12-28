/** NPCs in the simulator: wandering bounds, speed, rng, blocking without being a target, pushes and snapshots. */
import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { CellRef, Level, PlacedObject } from "../model/types";
import { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } from "./registry";
import { createSimulator, type SimEvent, type Simulator } from "./simulate";
import type { Rng } from "./dice";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const npc = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "npc", x, z, props: { movement: "tether", leash: 2, speed: 1, ...props } });
const monster = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "8", armourClass: 7, damage: "1", sightRange: 12, leash: 0, behaviour: "chase", hostile: true, ...props } });

/** A 16×16 level with the cells listed dug out. */
function level(objects: PlacedObject[], cells: CellRef[]): Level {
  const l = createLevel("T", 16, 16);
  l.objects = objects;
  for (const c of cells) l.cells.solid[c.z * l.width + c.x] = 0;
  return l;
}
const rect = (x0: number, z0: number, x1: number, z1: number): CellRef[] => {
  const out: CellRef[] = [];
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push({ x, z });
  return out;
};
const far = { x: 14, z: 14 };
function steps(sim: Simulator, from: number, to: number, player: CellRef = far, extra: Record<string, unknown> = {}): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = from; t <= to; t++) out.push(...sim.step({ turn: t, player, prev: player, ...extra }));
  return out;
}
function counting(seed = 1): { rng: Rng; calls: () => number } {
  const r = makeRng(seed);
  let n = 0;
  return { rng: () => { n++; return r(); }, calls: () => n };
}

describe("NPC wandering", () => {
  it("a tether NPC stays within its leash over 200 steps (and does move)", () => {
    const l = level([npc("n", 6, 6, { leash: 2 })], rect(1, 1, 12, 12));
    l.cells.solid[far.z * l.width + far.x] = 0;
    const sim = createSimulator(l, makeRng(5));
    const seen = new Set<string>();
    for (let t = 1; t <= 200; t++) {
      sim.step({ turn: t, player: far, prev: far });
      const s = sim.npcState("n")!;
      expect(Math.max(Math.abs(s.x - 6), Math.abs(s.z - 6))).toBeLessThanOrEqual(2);
      seen.add(`${s.x},${s.z}`);
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it("a room NPC stays in its room", () => {
    const l = level([npc("n", 3, 3, { movement: "room", room: 1, leash: 0 })], rect(1, 1, 10, 6));
    for (const c of rect(1, 1, 5, 6)) l.cells.roomId[c.z * l.width + c.x] = 1;
    for (const c of rect(6, 1, 10, 6)) l.cells.roomId[c.z * l.width + c.x] = 2;
    const sim = createSimulator(l, makeRng(7));
    const seen = new Set<string>();
    for (let t = 1; t <= 200; t++) {
      sim.step({ turn: t, player: far, prev: far });
      const s = sim.npcState("n")!;
      expect(s.x).toBeLessThanOrEqual(5);
      seen.add(`${s.x},${s.z}`);
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it("speed 3 moves at most every 3 turns", () => {
    const sim = createSimulator(level([npc("n", 6, 6, { speed: 3, leash: 3 })], rect(1, 1, 12, 12)), makeRng(2));
    let last = -10;
    let moves = 0;
    for (let t = 1; t <= 60; t++) {
      const evs = sim.step({ turn: t, player: far, prev: far });
      if (evs.some((e) => e.move?.id === "n")) {
        expect(t - last).toBeGreaterThanOrEqual(3);
        last = t;
        moves++;
      }
    }
    expect(moves).toBeGreaterThan(2);
  });

  it("a stay NPC never moves and uses no rng", () => {
    const a = counting(3), b = counting(3);
    const withNpc = createSimulator(level([npc("n", 6, 6, { movement: "stay" })], rect(1, 1, 12, 12)), a.rng);
    const without = createSimulator(level([], rect(1, 1, 12, 12)), b.rng);
    const evs = steps(withNpc, 1, 30);
    steps(without, 1, 30);
    expect(evs.some((e) => e.move)).toBe(false);
    expect(withNpc.npcState("n")).toMatchObject({ x: 6, z: 6 });
    expect(a.calls()).toBe(b.calls());
  });

  it("doesn't move in combat sub-steps (input.only)", () => {
    const sim = createSimulator(level([npc("n", 6, 6, { leash: 3 })], rect(1, 1, 12, 12)), makeRng(1));
    const evs = steps(sim, 1, 30, far, { only: [] });
    expect(evs.some((e) => e.move)).toBe(false);
  });
});

describe("NPCs block but are never targets", () => {
  it("occupantAt returns it, monsterAt doesn't; npcAt finds it", () => {
    const sim = createSimulator(level([npc("n", 6, 6, { movement: "stay" })], rect(1, 1, 12, 12)), makeRng(1));
    expect(sim.occupantAt({ x: 6, z: 6 })).toBe("n");
    expect(sim.monsterAt({ x: 6, z: 6 })).toBeUndefined();
    expect(sim.npcAt({ x: 6, z: 6 })).toBe("n");
    expect(sim.npcAt({ x: 6, z: 5 })).toBeUndefined();
    expect(sim.npcState("nope")).toBeUndefined();
  });

  it("a chasing monster paths around it and never steps onto it", () => {
    const sim = createSimulator(level([npc("n", 5, 5, { movement: "stay" }), monster("g", 3, 5)], rect(1, 4, 10, 6)), makeRng(1));
    const party = { x: 8, z: 5 };
    let reached = false;
    for (let t = 1; t <= 12; t++) {
      sim.step({ turn: t, player: party, prev: party });
      const m = sim.monsterState("g")!;
      expect(m.x === 5 && m.z === 5).toBe(false);
      if (Math.abs(m.x - party.x) + Math.abs(m.z - party.z) === 1) reached = true;
    }
    expect(reached).toBe(true);
  });

  it("spikes on its cell don't hurt it", () => {
    const sim = createSimulator(level([npc("n", 5, 5, { movement: "stay" }), trap("sp", "spikes", 5, 5, { hidden: false, saveVs: "none" })], rect(1, 4, 10, 6)), makeRng(1));
    const evs = [...sim.fire("sp", 1, far), ...steps(sim, 2, 4)];
    expect(evs.some((e) => e.monster || e.combat)).toBe(false);
    expect(evs.filter((e) => e.text && /NPC/.test(e.text))).toEqual([]);
  });

  it("its moves don't fire who = monster or any plates", () => {
    const plateM = trap("pm", "pressurePlate", 6, 5, { who: "monster", rearm: "always" });
    const plateA = trap("pa", "pressurePlate", 5, 6, { who: "any", rearm: "always" });
    const sim = createSimulator(level([plateM, plateA, npc("n", 5, 5, { leash: 1 })], rect(4, 4, 6, 6)), makeRng(4));
    const visited = new Set<string>();
    const evs: SimEvent[] = [];
    for (let t = 1; t <= 80; t++) {
      evs.push(...sim.step({ turn: t, player: far, prev: far }));
      const s = sim.npcState("n")!;
      visited.add(`${s.x},${s.z}`);
    }
    expect(visited.has("6,5") || visited.has("5,6")).toBe(true);
    expect(evs.some((e) => e.kind === "trigger")).toBe(false);
  });
});

describe("a sealing block and an NPC", () => {
  const block = (x: number, z: number) => trap("blk", "fallingBlock", x, z, { saveVs: "none", damage: "1", hidden: false, furniture: structuredClone(DEFAULT_DROPPED_FURNITURE) });

  it("shoves it clear with a move event", () => {
    const sim = createSimulator(level([block(5, 5), npc("n", 5, 5, { movement: "stay" })], rect(2, 5, 8, 5)), makeRng(1));
    const evs = sim.fire("blk", 1, { x: 2, z: 5 });
    const mv = evs.find((e) => e.move?.id === "n");
    expect(mv?.move).toMatchObject({ from: { x: 5, z: 5 } });
    const s = sim.npcState("n")!;
    expect([4, 6]).toContain(s.x);
    expect(evs.some((e) => e.seal?.active)).toBe(true);
  });

  it("with nowhere to go, the passage doesn't seal", () => {
    const l = level([block(5, 5), npc("n", 5, 5, { movement: "stay" })], [{ x: 5, z: 5 }, { x: 4, z: 5 }]);
    const sim = createSimulator(l, makeRng(1));
    const evs = sim.fire("blk", 1, { x: 4, z: 5 });
    expect(evs.some((e) => e.seal)).toBe(false);
    expect(evs.some((e) => /can't seal/.test(e.text ?? ""))).toBe(true);
    expect(sim.npcState("n")).toMatchObject({ x: 5, z: 5 });
  });
});

describe("NPC snapshots", () => {
  const mk = () => level([npc("n", 6, 6, { leash: 3 })], rect(1, 1, 12, 12));

  it("markLineSeen plus snapshot, JSON and restore keep seen and the position", () => {
    const sim = createSimulator(mk(), makeRng(8));
    sim.markLineSeen("n", "l2");
    sim.markLineSeen("nope", "l1");
    steps(sim, 1, 20);
    const before = sim.npcState("n")!;
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const back = createSimulator(mk(), makeRng(1), [], { from: snap });
    expect(back.npcState("n")).toEqual(before);
    expect(back.npcState("n")!.seen).toEqual(["l2"]);
  });

  it("a removed NPC holds no cell and stays gone in a snapshot", () => {
    const sim = createSimulator(mk(), makeRng(8));
    expect(sim.removeNpc("n")).toBe(true);
    expect(sim.removeNpc("n")).toBe(false);
    expect(sim.removeNpc("nope")).toBe(false);
    const back = createSimulator(mk(), makeRng(1), [], { from: JSON.parse(JSON.stringify(sim.snapshot())) });
    for (const s of [sim, back]) {
      steps(s, 1, 20);
      expect(s.npcState("n")).toBeUndefined();
      expect([s.npcAt({ x: 6, z: 6 }), s.occupantAt({ x: 6, z: 6 })]).toEqual([undefined, undefined]);
    }
  });

  it("a snapshot without npcs restores fresh NPCs", () => {
    const sim = createSimulator(mk(), makeRng(8));
    sim.markLineSeen("n", "l1");
    steps(sim, 1, 20);
    const snap = JSON.parse(JSON.stringify(sim.snapshot())) as Record<string, unknown>;
    delete snap.npcs;
    const back = createSimulator(mk(), makeRng(1), [], { from: snap });
    expect(back.npcState("n")).toEqual({ x: 6, z: 6, seen: [] });
  });

  it("a snapshot that names an NPC deleted since the save still restores (its state is forgotten)", () => {
    const sim = createSimulator(level([npc("n", 6, 6, { leash: 3 }), npc("gone", 3, 3)], rect(1, 1, 12, 12)), makeRng(8));
    sim.markLineSeen("gone", "l1");
    steps(sim, 1, 10);
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    const back = createSimulator(mk(), makeRng(1), [], { from: snap });
    expect(back.npcState("gone")).toBeUndefined();
    expect(back.npcState("n")).toBeDefined();
  });
});
