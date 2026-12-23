import { afterEach, describe, expect, it, vi } from "vitest";
import { FALL_FROM_W, type FluidField } from "atomic-core";
import { makeSession } from "./testing/fakeLive";
import type { Level, PlacedObject } from "../model/types";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { defaultProps, getTrapType } = await import("../traps/registry");

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });

/** A walled 9×3 corridor (row z = 1): water poured on x 1..2 (see pourCorridor) beside a low cell at x 3, a closed door at x 4, the party at x 6. */
function corridor(): Level {
  const l = createLevel("A", 9, 3);
  l.cells.solid.fill(1);
  for (let x = 1; x <= 7; x++) l.cells.solid[9 + x] = 0;
  l.cells.floorH.fill(0);
  l.cells.floorH[9 + 3] = -1;
  l.objects.push(trap("d", "door", 4, 1, { startsOpen: false }));
  return l;
}

/** One step of water on x 1 and 2 (each add draws at once: two setFluid calls). */
const pourCorridor = (s: { addFluid(x: number, z: number, type: string, amount?: number): number }) => {
  s.addFluid(1, 1, "water", 1);
  s.addFluid(2, 1, "water", 1);
};

type FluidCall = [FluidField, { solidChanged?: boolean; easeMs?: number; types: { id: string }[]; falls?: Uint8Array }];
const fluidCalls = (calls: unknown[][]) => calls as unknown as FluidCall[];
const massAt = (f: FluidField, x: number, z: number) => f.mass[z * f.width + x];

afterEach(() => { vi.useRealTimers(); });

describe("water in a session", () => {
  it("poured water leads to setFluid calls over the turns until it settles; a closed door holds it, opening it lets it through", async () => {
    const { s, fake } = await makeSession({ levels: [corridor()], start: { x: 6, z: 1 } });
    await s.ready;
    pourCorridor(s);
    expect(fake.calls.setFluid).toHaveLength(2); // drawn at once
    await s.act("wait");
    const first = fluidCalls(fake.calls.setFluid);
    expect(first).toHaveLength(3);
    expect(first[0][1].types.map((t) => t.id)).toEqual(["water", "sand", "mud", "acid"]);
    for (let i = 0; i < 15; i++) await s.act("wait");
    const calls = fluidCalls(fake.calls.setFluid);
    expect(calls.length).toBeGreaterThan(1);
    const before = calls[calls.length - 1][0];
    expect(massAt(before, 5, 1)).toBe(0);
    expect(massAt(before, 1, 1) + massAt(before, 2, 1) + massAt(before, 3, 1)).toBeCloseTo(2, 3);
    expect(massAt(before, 3, 1)).toBeGreaterThan(massAt(before, 1, 1)); // the low cell fills first
    // Settled: further turns don't redraw.
    const settled = calls.length;
    for (let i = 0; i < 40 && fluidCalls(fake.calls.setFluid).length !== settled; i++) await s.act("wait");
    const n = fake.calls.setFluid.length;
    await s.act("wait");
    await s.act("wait");
    expect(fake.calls.setFluid).toHaveLength(n);

    s.patchObject("d", { open: true });
    await s.act("wait");
    const opened = fluidCalls(fake.calls.setFluid);
    expect(opened.length).toBe(n + 1);
    expect(opened[n][1].solidChanged).toBe(true);
    for (let i = 0; i < 20; i++) await s.act("wait");
    const after = fluidCalls(fake.calls.setFluid);
    expect(massAt(after[after.length - 1][0], 6, 1)).toBeGreaterThan(0);
    s.destroy();
  });

  it("realtime idle ticks also step the water", async () => {
    vi.useFakeTimers();
    const { s, fake } = await makeSession({ levels: [corridor()], start: { x: 6, z: 1 }, mode: "realtime", tickMs: 50 });
    await s.ready;
    pourCorridor(s);
    await vi.advanceTimersByTimeAsync(400);
    expect(fake.calls.setFluid.length).toBeGreaterThan(2);
    s.destroy();
  });

  it("restart clears the water", async () => {
    const { s, fake } = await makeSession({ levels: [corridor()], start: { x: 6, z: 1 } });
    await s.ready;
    pourCorridor(s);
    await s.act("wait");
    expect(fake.calls.setFluid).toHaveLength(3);
    await s.restart();
    for (let i = 0; i < 3; i++) await s.act("wait");
    expect(fake.calls.setFluid).toHaveLength(3);
    s.destroy();
  });

  it("the water is handed to the rebuilt level on a revisit", async () => {
    const a = corridor();
    const b = createLevel("B", 8, 8);
    b.cells.solid.fill(0);
    const { s, fake } = await makeSession({ levels: [a, b], start: { x: 6, z: 1 } });
    await s.ready;
    pourCorridor(s);
    await s.act("wait");
    await s.teleport(b.id, 2, 2);
    const n = fake.calls.setFluid.length;
    await s.teleport(a.id, 6, 1);
    const calls = fluidCalls(fake.calls.setFluid);
    expect(calls).toHaveLength(n + 1);
    expect(calls[n][1]).toMatchObject({ solidChanged: true, easeMs: 0 });
    s.destroy();
  });

  it("a water source floods its room over the turns, and a closing link stops it; an open drain empties it", async () => {
    const l = createLevel("A", 7, 3);
    l.cells.solid.fill(1);
    for (let x = 1; x <= 5; x++) l.cells.solid[7 + x] = 0;
    l.cells.floorH.fill(0);
    l.objects.push(trap("src", "fluidSource", 1, 1, { levelsPerTurn: 7 }), trap("dr", "drain", 5, 1, { levelsPerTurn: 2, startsOpen: false }));
    // A big pool: the party stands in the room as it fills (and drowns, 1d6 a turn, once it is full).
    const { s, fake } = await makeSession({ levels: [l], start: { x: 3, z: 1 }, party: { maxHp: 9999, stats: {} } });
    await s.ready;
    await s.act("wait");
    expect(fake.calls.setFluid.length).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) await s.act("wait");
    let calls = fluidCalls(fake.calls.setFluid);
    let f = calls[calls.length - 1][0];
    expect(massAt(f, 5, 1)).toBeGreaterThan(0.8); // the far end fills too
    s.patchObject("src", { open: false });
    s.patchObject("dr", { open: true });
    // The drain works on its own cell only: the pool drains as it flows into the drain's cell.
    for (let i = 0; i < 60; i++) await s.act("wait");
    calls = fluidCalls(fake.calls.setFluid);
    f = calls[calls.length - 1][0];
    let sum = 0;
    for (let x = 1; x <= 5; x++) sum += massAt(f, x, 1);
    // The last film, which the sim no longer moves, is cleared once the whole pool is under one level.
    expect(sum).toBe(0);
    for (let x = 1; x <= 5; x++) expect(s.getFluidAt(x, 1)).toBeNull();
    s.destroy();
  });

  it("a floor drain keeps its own cell low while its neighbours fill", async () => {
    const l = createLevel("A", 7, 3);
    l.cells.solid.fill(1);
    for (let x = 1; x <= 5; x++) l.cells.solid[7 + x] = 0;
    l.cells.floorH.fill(0);
    l.objects.push(trap("src", "fluidSource", 1, 1, { levelsPerTurn: 7 }), trap("dr", "drain", 5, 1, { levelsPerTurn: 7, startsOpen: true, display: "floor" }));
    const { s, fake } = await makeSession({ levels: [l], start: { x: 3, z: 1 }, party: { maxHp: 9999, stats: {} } });
    await s.ready;
    for (let i = 0; i < 30; i++) await s.act("wait");
    expect(s.getFluidAt(1, 1)?.level ?? 0).toBeGreaterThan(3);
    // Read after the turn's flow: what ran in this turn is removed from the drain's cell next turn.
    const calls = fluidCalls(fake.calls.setFluid);
    const f = calls[calls.length - 1][0];
    expect(massAt(f, 5, 1)).toBeLessThan(massAt(f, 4, 1));
    expect(massAt(f, 4, 1)).toBeLessThan(massAt(f, 1, 1));
    s.destroy();
  });

  it("a billboard drain holds its cell at half its height; closed, it fills; opened, it drops by Levels per turn to the cap", async () => {
    // A one-cell room at x 5 under a ceiling one floor step high: a billboard drain caps it at 3 levels.
    const l = createLevel("A", 7, 3);
    l.cells.solid.fill(1);
    for (const x of [1, 2, 3, 5]) l.cells.solid[7 + x] = 0;
    l.cells.floorH.fill(0);
    l.cells.ceilH[7 + 5] = 5;
    l.objects.push(trap("src", "fluidSource", 5, 1, { levelsPerTurn: 7 }), trap("dr", "drain", 5, 1, { levelsPerTurn: 2, startsOpen: true, display: "billboard" }));
    const { s } = await makeSession({ levels: [l], start: { x: 2, z: 1 } });
    await s.ready;
    const level = () => s.getFluidAt(5, 1)?.level ?? 0;
    for (let i = 0; i < 4; i++) await s.act("wait");
    expect(level()).toBe(3);
    s.patchObject("dr", { open: false });
    for (let i = 0; i < 3; i++) await s.act("wait");
    expect(level()).toBe(7);
    s.patchObject("src", { open: false });
    s.patchObject("dr", { open: true });
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) { await s.act("wait"); seen.push(level()); }
    expect(seen).toEqual([5, 3, 3, 3]);
    s.destroy();
  });

  it("a closed source and drains alone build no fluid world", async () => {
    const l = corridor();
    l.objects.push(trap("src", "fluidSource", 6, 1, { startsOpen: false }), trap("dr", "drain", 5, 1, { startsOpen: true }));
    const { s, fake } = await makeSession({ levels: [l], start: { x: 6, z: 1 } });
    await s.ready;
    for (let i = 0; i < 3; i++) await s.act("wait");
    expect(fake.calls.setFluid).toHaveLength(0);
    s.destroy();
  });
});

describe("foam: where water falls", () => {
  /** A walled 9×3 corridor (row z = 1): x 1..2 a platform one step up, x 3..7 the lower floor. */
  function ledge(): Level {
    const l = createLevel("A", 9, 3);
    l.id = "A";
    l.cells.solid.fill(1);
    for (let x = 1; x <= 7; x++) l.cells.solid[9 + x] = 0;
    l.cells.floorH.fill(0);
    l.cells.floorH[9 + 1] = 1;
    l.cells.floorH[9 + 2] = 1;
    return l;
  }
  const LANDING = 9 + 3;
  const anyFall = (c: FluidCall) => !!c[1].falls && c[1].falls.some((b) => b !== 0);

  it("setFluid gets the falls while a source pours over the ledge", async () => {
    const l = ledge();
    // A drain works on its own cell only: three drains keep the lower floor low enough to fall into.
    l.objects.push(trap("src", "fluidSource", 1, 1, { levelsPerTurn: 4 }), ...[5, 6, 7].map((x) => trap(`dr${x}`, "drain", x, 1, { levelsPerTurn: 3, startsOpen: true })));
    const { s, fake } = await makeSession({ levels: [l], start: { x: 6, z: 1 } });
    await s.ready;
    for (let i = 0; i < 14; i++) await s.act("wait");
    const calls = fluidCalls(fake.calls.setFluid);
    expect(calls.every((c) => c[1].falls instanceof Uint8Array && c[1].falls.length === 27)).toBe(true);
    expect(calls[calls.length - 1][1].falls![LANDING]).toBe(FALL_FROM_W);
    s.destroy();
  });

  it("once the water stops falling setFluid is called with zeroed falls (so the foam fades), then not again", async () => {
    const l = ledge();
    const { s, fake } = await makeSession({ levels: [l], start: { x: 7, z: 1 } });
    await s.ready;
    s.addFluid(1, 1, "water", 1);
    s.addFluid(2, 1, "water", 1);
    await s.act("wait");
    // Each add draws at once, without falls; the turn's call carries them.
    expect(anyFall(fluidCalls(fake.calls.setFluid)[2])).toBe(true);
    for (let i = 0; i < 60; i++) await s.act("wait");
    const calls = fluidCalls(fake.calls.setFluid);
    expect(anyFall(calls[calls.length - 1])).toBe(false);
    const n = calls.length;
    await s.act("wait");
    await s.act("wait");
    expect(fake.calls.setFluid).toHaveLength(n);
    s.destroy();
  });

  it("a checkpoint restore draws the water with zeroed falls", async () => {
    const l = ledge();
    // A source pouring over the ledge, with drains keeping the lower floor low enough to fall into.
    l.objects.push(trap("src", "fluidSource", 1, 1, { levelsPerTurn: 4 }), ...[4, 5].map((x) => trap(`dr${x}`, "drain", x, 1, { levelsPerTurn: 3, startsOpen: true })),
      trap("cp", "checkpoint", 6, 1, { range: 0, hidden: false }));
    const { s, fake } = await makeSession({ levels: [l], start: { x: 5, z: 1 }, party: { maxHp: 400, stats: { ac: 30 } } });
    await s.ready;
    for (let i = 0; i < 10; i++) await s.act("wait");
    await s.act("turnRight"); // facing east
    await s.act("moveForward"); // onto the checkpoint
    await new Promise<void>((r) => setTimeout(r, 0));
    const saved = s.getLastCheckpoint();
    expect(saved).not.toBeNull();
    for (let i = 0; i < 2; i++) await s.act("wait");
    const lastCall = () => fluidCalls(fake.calls.setFluid)[fake.calls.setFluid.length - 1];
    expect(anyFall(lastCall())).toBe(true);
    await s.restoreCheckpoint(JSON.parse(JSON.stringify(saved)));
    const last = lastCall();
    expect(last[1].falls).toBeInstanceOf(Uint8Array);
    expect(anyFall(last)).toBe(false);
    s.destroy();
  });

  describe("Run for (turns)", () => {
    /** A walled 9×3 corridor open along row z = 1 (x 1..7), flat. */
    const hall = (objects: PlacedObject[]): Level => {
      const l = createLevel("A", 9, 3);
      l.id = "A";
      l.cells.solid.fill(1);
      for (let x = 1; x <= 7; x++) l.cells.solid[9 + x] = 0;
      l.cells.floorH.fill(0);
      l.objects.push(...objects);
      return l;
    };
    const sum = (f: FluidField) => f.mass.reduce((a, b) => a + b, 0);
    const lastField = (calls: unknown[][]) => fluidCalls(calls)[calls.length - 1][0];
    const srcState = (s: { inspect(): { traps: { id: string; state: unknown }[] } }) =>
      s.inspect().traps.find((t) => t.id === "w")!.state as { open: boolean; poured: number };

    it("a source with Run for 3 pours three levels, then closes", async () => {
      const { s, fake } = await makeSession({ levels: [hall([trap("w", "fluidSource", 1, 1, { runTurns: 3, levelsPerTurn: 1 })])], start: { x: 6, z: 1 } });
      await s.ready;
      for (let i = 0; i < 20; i++) await s.act("wait");
      expect(sum(lastField(fake.calls.setFluid))).toBeCloseTo(3 / 7, 4);
      expect(srcState(s)).toMatchObject({ open: false, poured: 3 });
      s.destroy();
    });

    it("a source with an open floor drain on its cell never pours, so it stays open", async () => {
      const l = hall([trap("w", "fluidSource", 1, 1, { runTurns: 3 }), trap("dr", "drain", 1, 1, { startsOpen: true })]);
      const { s } = await makeSession({ levels: [l], start: { x: 6, z: 1 } });
      await s.ready;
      for (let i = 0; i < 10; i++) await s.act("wait");
      expect(srcState(s)).toMatchObject({ open: true, poured: 0 });
      s.destroy();
    });

    it("a checkpoint mid-dose restores the count; the dose then ends with the same water as an unrestored run", async () => {
      const { decode } = await import("./snapshotCodec");
      const l = hall([trap("w", "fluidSource", 1, 1, { runTurns: 6, levelsPerTurn: 1 }), trap("cp", "checkpoint", 6, 1, { range: 0, hidden: false })]);
      const { s, fake } = await makeSession({ levels: [l], start: { x: 5, z: 1 }, party: { maxHp: 400, stats: { ac: 30 } } });
      await s.ready;
      await s.act("wait");
      await s.act("turnRight"); // facing east
      await s.act("moveForward"); // onto the checkpoint
      await new Promise<void>((r) => setTimeout(r, 0));
      const saved = s.getLastCheckpoint()!;
      expect(saved).not.toBeNull();
      const savedPoured = (decode(saved.levels.A!.sim) as { state: Map<string, { poured: number }> }).state.get("w")!.poured;
      expect(savedPoured).toBeGreaterThan(0);
      expect(savedPoured).toBeLessThan(6);
      for (let i = 0; i < 20; i++) await s.act("wait");
      expect(srcState(s)).toMatchObject({ open: false, poured: 6 });
      const unrestored = sum(lastField(fake.calls.setFluid));
      expect(unrestored).toBeCloseTo(6 / 7, 4);
      await s.restoreCheckpoint(JSON.parse(JSON.stringify(saved)));
      expect(srcState(s)).toMatchObject({ open: true, poured: savedPoured });
      for (let i = 0; i < 20; i++) await s.act("wait");
      expect(srcState(s)).toMatchObject({ open: false, poured: 6 });
      expect(sum(lastField(fake.calls.setFluid))).toBeCloseTo(unrestored, 5);
      s.destroy();
    });
  });

  describe("source streams (pours)", () => {
    /** A walled 9×3 corridor open along row z = 1 (x 1..7), flat, ceiling height 0. */
    const hall = (objects: PlacedObject[]): Level => {
      const l = createLevel("A", 9, 3);
      l.id = "A";
      l.cells.solid.fill(1);
      for (let x = 1; x <= 7; x++) l.cells.solid[9 + x] = 0;
      l.cells.floorH.fill(0);
      l.cells.ceilH.fill(0);
      l.objects.push(...objects);
      return l;
    };
    type PourCall = [FluidField, { pours?: { cell: number; type: number; height: number; edge?: number }[] }];
    const poursOf = (calls: unknown[][], k = calls.length - 1) => (calls as unknown as PourCall[])[k]![1].pours;

    it("a ceiling source draws one pour at its cell, 42 levels up, after a turn", async () => {
      const { s, fake } = await makeSession({ levels: [hall([trap("w", "fluidSource", 1, 1, { display: "ceiling" })])], start: { x: 6, z: 1 } });
      await s.ready;
      await s.act("wait");
      expect(poursOf(fake.calls.setFluid)).toEqual([{ cell: 10, type: 1, height: 42, edge: 0 }]);
      s.destroy();
    });

    it("a floor source never draws a pour", async () => {
      const { s, fake } = await makeSession({ levels: [hall([trap("w", "fluidSource", 1, 1)])], start: { x: 6, z: 1 } });
      await s.ready;
      for (let i = 0; i < 4; i++) await s.act("wait");
      expect(fake.calls.setFluid.length).toBeGreaterThan(0);
      for (let k = 0; k < fake.calls.setFluid.length; k++) expect(poursOf(fake.calls.setFluid, k)).toEqual([]);
      s.destroy();
    });

    it("a ceiling source closed by the host draws no pour the next turn", async () => {
      const { s, fake } = await makeSession({ levels: [hall([trap("w", "fluidSource", 1, 1, { display: "ceiling" })])], start: { x: 6, z: 1 } });
      await s.ready;
      await s.act("wait");
      expect(poursOf(fake.calls.setFluid)).toHaveLength(1);
      s.patchObject("w", { open: false });
      const n = fake.calls.setFluid.length;
      await s.act("wait");
      expect(fake.calls.setFluid.length).toBeGreaterThan(n);
      expect(poursOf(fake.calls.setFluid)).toEqual([]);
      s.destroy();
    });

    it("Run for 1: the turn it pours (and closes) has the pour; the next has none", async () => {
      const { s, fake } = await makeSession({ levels: [hall([trap("w", "fluidSource", 1, 1, { display: "ceiling", runTurns: 1 })])], start: { x: 6, z: 1 } });
      await s.ready;
      await s.act("wait");
      expect(poursOf(fake.calls.setFluid)).toHaveLength(1);
      expect((s.inspect().traps.find((t) => t.id === "w")!.state as { open: boolean }).open).toBe(false);
      await s.act("wait");
      expect(poursOf(fake.calls.setFluid)).toEqual([]);
      s.destroy();
    });

    it("removeFluid() draws with no pours", async () => {
      const { s, fake } = await makeSession({ levels: [hall([trap("w", "fluidSource", 1, 1, { display: "ceiling" })])], start: { x: 6, z: 1 } });
      await s.ready;
      await s.act("wait");
      expect(poursOf(fake.calls.setFluid)).toHaveLength(1);
      const n = fake.calls.setFluid.length;
      expect(s.removeFluid()).toBeGreaterThan(0);
      expect(fake.calls.setFluid.length).toBe(n + 1);
      expect(poursOf(fake.calls.setFluid)).toEqual([]);
      s.destroy();
    });

    it("after a checkpoint restore nothing pours until the next turn", async () => {
      const l = hall([trap("w", "fluidSource", 1, 1, { display: "ceiling" }), trap("cp", "checkpoint", 6, 1, { range: 0, hidden: false })]);
      const { s, fake } = await makeSession({ levels: [l], start: { x: 5, z: 1 }, party: { maxHp: 400, stats: { ac: 30 } } });
      await s.ready;
      await s.act("wait");
      await s.act("turnRight"); // facing east
      await s.act("moveForward"); // onto the checkpoint
      await new Promise<void>((r) => setTimeout(r, 0));
      const saved = s.getLastCheckpoint()!;
      expect(saved).not.toBeNull();
      await s.act("wait");
      expect(poursOf(fake.calls.setFluid)).toHaveLength(1);
      const n = fake.calls.setFluid.length;
      await s.restoreCheckpoint(JSON.parse(JSON.stringify(saved)));
      expect(fake.calls.setFluid.length).toBeGreaterThan(n);
      for (let k = n; k < fake.calls.setFluid.length; k++) expect(poursOf(fake.calls.setFluid, k)).toEqual([]);
      await s.act("wait");
      expect(poursOf(fake.calls.setFluid)).toHaveLength(1);
      s.destroy();
    });
  });
});
