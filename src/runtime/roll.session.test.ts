import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlacedObject } from "../model/types";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { DEFAULT_DROPPED_FURNITURE, defaultProps, getTrapType } = await import("../traps/registry");

const PIECE = "blk~seal";
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });

/** An open level A with the block at (1, 3) rolling east one cell a turn, and an open level B. The party starts at (6, 6). */
async function session(props: Record<string, unknown> = {}, extra: PlacedObject[] = [], over: MakeSessionOptions = {}) {
  const a = createLevel("A", 10, 8), b = createLevel("B", 8, 8);
  for (const lv of [a, b]) lv.cells.solid.fill(0);
  const furniture = { ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder", ...(props.furniture as object | undefined) };
  a.objects.push(
    trap("blk", "fallingBlock", 1, 3, { damage: "1", saveVs: "none", rearm: "always", rollEnergy: 4, rollDirection: "east", ...props, furniture }),
    ...extra,
  );
  const { s, fake } = await makeSession({ levels: [a, b], start: { x: 6, z: 6 }, ...over });
  const moves: SessionEvents["furnituremove"][] = [], log: string[] = [];
  s.on("furnituremove", (e) => moves.push(e));
  s.on("log", (e) => log.push(e.text));
  await s.ready;
  const cells = () => moves.map((e) => (e.stopped ? e.stopped : e.x));
  const wait = async (n = 1) => { for (let i = 0; i < n; i++) await s.act("wait"); };
  const land = async () => { s.fire("blk"); await settle(); };
  const party = () => { const { x, z } = fake.player()!; return { x, z }; };
  const built = () => fake.built[fake.built.length - 1].level.objects.find((o) => o.id === PIECE);
  return { s, fake, a, b, moves, log, cells, wait, land, party, built };
}

afterEach(() => { vi.useRealTimers(); });

describe("a rolling piece in a session", () => {
  it("furnituremove once per cell, then the stop; rollObject to match; only the stop is logged", async () => {
    const r = await session({ rollSpeed: 3 });
    await r.land();
    expect(r.moves).toEqual([]);
    await r.wait(3);
    expect(r.cells()).toEqual([2, 3, 4, 5, "energy"]);
    expect(r.moves[0]).toEqual({
      levelId: r.a.id, turn: expect.any(Number), id: PIECE, name: "Boulder", sourceId: "blk", x: 2, z: 3, fromX: 1, fromZ: 3,
      cause: "roll", energy: 3, stopped: null, text: expect.stringContaining("rolls on"),
    });
    expect(r.moves[4]).toMatchObject({ x: 5, z: 3, fromX: 5, fromZ: 3, energy: 0, stopped: "energy" });
    expect(r.fake.calls.rollObject).toEqual([2, 3, 4, 5].map((x) => [PIECE, x, 3]));
    expect(r.log.filter((t) => t.includes("rolls on"))).toEqual([]);
    expect(r.log.filter((t) => t.includes("comes to rest"))).toHaveLength(1);
    r.s.destroy();
  });

  it("shoves the party into a side cell without setting off the plate there, and blocks the cell it took", async () => {
    // Heading east, right of travel is south: (4, 4).
    const r = await session({}, [trap("pp", "pressurePlate", 4, 4, { who: "any" }), trap("bc", "broadcast", 8, 1, { channel: "x" })]);
    r.a.links.push({ id: "l", from: "pp", to: "bc", action: "activate", event: "enter" });
    let sent = 0;
    r.s.on("broadcast", () => sent++);
    await r.s.teleport(r.a.id, 4, 3);
    await r.land();
    const hp = r.s.getState().hp;
    await r.wait(3);
    expect(r.party()).toEqual({ x: 4, z: 4 });
    expect(r.s.getState().hp).toBe(hp - 1);
    expect(r.cells()).toEqual([2, 3, 4]);
    expect(r.fake.calls.setObjectBlocking).toEqual([[PIECE, true]]);
    await r.wait();
    expect(sent).toBe(0);
    r.s.destroy();
  });

  it("two boulders side by side shove the party twice in one turn: it ends clear of both", async () => {
    const furniture = { ...structuredClone(DEFAULT_DROPPED_FURNITURE), name: "Boulder" };
    const r = await session({}, [trap("blk2", "fallingBlock", 1, 4, { damage: "1", saveVs: "none", rearm: "always", rollEnergy: 4, rollDirection: "east", furniture })]);
    await r.s.teleport(r.a.id, 3, 3);
    // As the live level does: a boulder's cell is blocked the moment it rolls in.
    r.s.on("furnituremove", (e) => { r.fake.blocked.delete(`${e.fromX},${e.fromZ}`); r.fake.blocked.add(`${e.x},${e.z}`); });
    r.s.fire("blk");
    r.s.fire("blk2");
    await settle();
    await r.wait(2);
    expect(r.party()).toEqual({ x: 3, z: 5 });
    expect(r.fake.calls.setObjectBlocking).toEqual([[PIECE, true], ["blk2~seal", true]]);
    r.s.destroy();
  });

  it("a shove whose cell was taken meanwhile goes to another open cell, not inside the boulder", async () => {
    const r = await session();
    await r.s.teleport(r.a.id, 2, 3);
    await r.land();
    r.s.on("furnituremove", (e) => { if (!e.stopped) { r.fake.blocked.add("2,4"); r.fake.blocked.add(`${e.x},${e.z}`); } }); // (2, 4) shuts as it rolls in
    await r.wait();
    expect(r.cells()).toEqual([2]);
    expect(r.party()).toEqual({ x: 2, z: 2 });
    r.s.destroy();
  });

  it("an action asked for while a shove is still being played starts from the party's new cell", async () => {
    // Block 2 lands on the party at (3, 4) and shoves it north onto (3, 3), just as the boulder gets there.
    const r = await session({}, [trap("blk2", "fallingBlock", 3, 4, { damage: "1", saveVs: "none", rearm: "always", furniture: structuredClone(DEFAULT_DROPPED_FURNITURE) })]);
    await r.land();
    await r.wait(); // the boulder is on (2, 3)
    await r.s.teleport(r.a.id, 3, 4);
    let open = () => {};
    r.fake.moveGate = new Promise<void>((done) => { open = done; });
    r.s.fire("blk2"); // the shove north is still being played...
    const turn = r.s.act("wait"); // ...when the next turn is asked for: it waits
    await settle();
    expect(r.cells()).toEqual([2]);
    r.fake.moveGate = undefined;
    open();
    await turn;
    await settle();
    expect(r.cells()).toEqual([2, 3]); // the boulder reached (3, 3), hit the party there and shoved it on
    expect(r.party()).toEqual({ x: 3, z: 2 });
    r.s.destroy();
  });

  it("the party killed by the hit isn't moved", async () => {
    const r = await session({ damage: "500" });
    await r.s.teleport(r.a.id, 2, 3);
    await r.land();
    await r.wait();
    await settle();
    expect(r.s.getState().dead).toBe(true);
    expect(r.party()).toEqual({ x: 2, z: 3 });
    r.s.destroy();
  });

  it("a passed and a failed save both reach the host as skillcheck", async () => {
    for (const [rng, success] of [[() => 0.99, true], [() => 0, false]] as const) {
      const r = await session({ saveVs: "petrify" }, [], { rng });
      const checks: SessionEvents["skillcheck"][] = [];
      r.s.on("skillcheck", (e) => checks.push(e));
      await r.s.teleport(r.a.id, 2, 3);
      await r.land();
      await r.wait();
      expect(checks).toMatchObject([{ check: "save", actor: "party", success, sourceId: "blk" }]);
      r.s.destroy();
    }
  });

  it("a pushable piece can't be pushed while it rolls, and can once it has stopped", async () => {
    const r = await session({ furniture: { blocksMove: false } });
    const blocked: SessionEvents["blocked"][] = [];
    r.s.on("blocked", (e) => blocked.push(e));
    await r.land();
    await r.wait(2); // on (3, 3)
    await r.s.teleport(r.a.id, 3, 4, 0);
    await r.s.act("moveForward");
    expect(blocked).toMatchObject([{ id: PIECE, name: "Boulder", pushable: true, text: "The Boulder is rolling" }]);
    expect(r.party()).toEqual({ x: 3, z: 4 });
    expect(r.fake.calls.moveObject).toEqual([]);
    const at = r.moves.filter((m) => !m.stopped).length;
    await r.wait(4 - at);
    expect(r.cells()).toEqual([2, 3, 4, 5, "energy"]);
    await r.s.teleport(r.a.id, 5, 4, 0);
    await r.s.act("moveForward");
    expect(r.fake.calls.moveObject).toEqual([[PIECE, 5, 2]]);
    r.s.destroy();
  });

  it("leaving pauses it; it resumes from the same cell on return, and a restart forgets it", async () => {
    const r = await session();
    await r.land();
    await r.wait(2);
    await r.s.teleport(r.b.id, 1, 1);
    await r.wait(3);
    expect(r.cells()).toEqual([2, 3]);
    await r.s.teleport(r.a.id, 6, 6);
    expect(r.built()).toMatchObject({ x: 3, z: 3 });
    await r.wait(2);
    expect(r.cells()).toEqual([2, 3, 4, 5, "energy"]);
    r.moves.length = 0;
    await r.land();
    await r.s.restart();
    expect(r.built()).toBeUndefined();
    await r.wait(2);
    expect(r.moves).toEqual([]);
    r.s.destroy();
  });

  it("a checkpoint taken mid-roll finishes the same after a restore", async () => {
    const r = await session({}, [trap("cp", "checkpoint", 6, 5, { range: 0 })]);
    await r.land();
    await r.wait();
    await r.s.act("moveForward"); // onto the checkpoint, with the piece on (3, 3)
    await settle();
    const saved = JSON.parse(JSON.stringify(r.s.getLastCheckpoint()));
    await r.wait(3);
    expect(r.cells()).toEqual([2, 3, 4, 5, "energy"]);
    r.moves.length = 0;
    await r.s.restoreCheckpoint(saved);
    expect(r.built()).toMatchObject({ x: 3, z: 3 });
    await r.wait(3);
    expect(r.cells()).toEqual([4, 5, "energy"]);
    r.s.destroy();
  });

  it("a rebuild mid-roll builds the piece at its live cell, and it rolls on", async () => {
    const r = await session();
    await r.land();
    await r.wait(2);
    await r.s.rebuild();
    expect(r.built()).toMatchObject({ x: 3, z: 3 });
    await r.wait(2);
    expect(r.cells()).toEqual([2, 3, 4, 5, "energy"]);
    r.s.destroy();
  });

  it("the party's shove survives a rebuild asked for as the piece rolls in", async () => {
    const r = await session();
    await r.s.teleport(r.a.id, 2, 3);
    await r.land();
    let rebuilt: Promise<unknown> | undefined;
    r.s.on("furnituremove", () => { rebuilt ??= r.s.rebuild(); });
    await r.wait();
    await rebuilt;
    await settle();
    await settle();
    expect(r.party()).toEqual({ x: 2, z: 4 });
    r.s.destroy();
  });

  it("pause() holds it until step() or resume()", async () => {
    const r = await session({}, [], { mode: "realtime", tickMs: 100 });
    await r.land();
    r.s.pause();
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.moves).toEqual([]);
    await r.s.step("wait");
    expect(r.cells()).toEqual([2]);
    r.s.resume();
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.cells()).toEqual([2, 3, 4, 5, "energy"]);
    r.s.destroy();
  });
});
