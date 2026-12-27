/** Rest points in a session: resting over turns, interrupts, refusals, uses, ambushes and checkpoints. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Level, Link, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession, type MakeSessionOptions } from "./testing/fakeLive";
import type { SessionEvents } from "./session";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const goblin = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "monster", x, z, props: { type: "goblin", hitDice: "1d1", dormant: "absent", ...props } });
const link = (from: string, to: string): Link => ({ id: `${from}-${to}`, from, to, action: "activate" });
type Rest = SessionEvents["rest"];

/**
 * An open 12×12 level "A" (walled round the edge); the party starts at (2, 2) facing north, the rest
 * point "rp" in front of it at (2, 1).
 */
function room(rp: Record<string, unknown> = {}, extra: PlacedObject[] = [], links: Link[] = []): Level {
  const l = createLevel("A", 12, 12);
  l.id = "A";
  l.cells.solid.fill(0);
  for (let z = 0; z < 12; z++) for (let x = 0; x < 12; x++) if (x === 0 || z === 0 || x === 11 || z === 11) l.cells.solid[z * 12 + x] = 1;
  l.objects.push(trap("rp", "restPoint", 2, 1, rp), ...extra);
  l.links.push(...links);
  return l;
}

async function setup(levels: Level[], over: MakeSessionOptions = {}) {
  const r = await makeSession({ levels, start: { x: 2, z: 2, facing: 0 }, party: { maxHp: 10, hp: 4, stats: { ac: 30 } }, ...over });
  await r.s.ready;
  const rests: Rest[] = [];
  r.s.on("rest", (e) => rests.push(e));
  const logs: string[] = [];
  r.s.on("log", (e) => logs.push(e.text));
  return { ...r, rests, logs };
}
const hp = (s: { getState(): { hp: number } }) => s.getState().hp;

afterEach(() => { vi.useRealTimers(); });

describe("resting", () => {
  it("heals fully over the turns (1 HP a turn), then ends complete; ticks run in turn-based mode too", async () => {
    vi.useFakeTimers();
    const { s, rests, logs } = await setup([room({ turnMs: 0 })], { mode: "turnBased", tickMs: 50 });
    expect(await s.act("interact")).toBe(true);
    expect(rests.map((e) => e.phase)).toEqual(["start"]);
    expect(rests[0]).toMatchObject({ id: "rp", name: "Rest point", x: 2, z: 1, done: 0, turns: 6, total: 0, usesLeft: null });
    expect(logs).toContain("You settle down to rest.");
    await vi.advanceTimersByTimeAsync(50 * 6 + 10);
    expect(hp(s)).toBe(10);
    expect(rests.filter((e) => e.phase === "turn").map((e) => e.healed)).toEqual([1, 1, 1, 1, 1, 1]);
    const end = rests[rests.length - 1];
    expect(end).toMatchObject({ phase: "end", reason: "complete", total: 6, done: 6 });
    expect(logs).toContain("You finish resting (+6 HP).");
    // No more ticks in turn-based mode once the rest is over.
    const n = rests.length;
    await vi.advanceTimersByTimeAsync(500);
    expect(rests).toHaveLength(n);
    s.destroy();
  });

  it("turns pass at the rest point's own turn time in every mode, then idle turns go back to the tick length", async () => {
    for (const mode of ["turnBased", "realtime", "auto"] as const) {
      vi.useFakeTimers();
      const { s, rests } = await setup([room({ turns: 30, turnMs: 1000 })], { mode, tickMs: 50 });
      const turns = () => rests.filter((e) => e.phase === "turn").length;
      await s.act("interact");
      await vi.advanceTimersByTimeAsync(900);
      expect(turns()).toBe(0);
      await vi.advanceTimersByTimeAsync(200);
      expect(turns()).toBe(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(turns()).toBe(3);
      await s.act("interact"); // gets up, using no turn
      expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "input", turns: 30 });
      const before = s.getState().turn;
      await vi.advanceTimersByTimeAsync(220);
      if (mode === "turnBased") expect(s.getState().turn).toBe(before);
      else expect(s.getState().turn - before).toBeGreaterThanOrEqual(3);
      s.destroy();
      vi.useRealTimers();
    }
  });

  it("the party turns to the rest point's Facing when the rest starts, in first person only, using no turn", async () => {
    const facing = (s: { getState(): { facing: number } }) => s.getState().facing;
    for (const f of [0, 1, 2, 3] as const) {
      const l = room();
      l.objects.find((o) => o.id === "rp")!.facing = f;
      const { s, rests } = await setup([l]);
      const turn = s.getState().turn;
      await s.act("interact");
      expect(facing(s)).toBe(f);
      expect(s.getState().turn).toBe(turn + 1); // the interact's own
      expect(rests.map((e) => e.phase)).toEqual(["start"]);
      s.destroy();
    }
    const l = room();
    l.objects.find((o) => o.id === "rp")!.facing = 2;
    const back = await setup([l], { graphics: { cameraOffsetZ: 2 } as never });
    await back.s.act("interact");
    expect(facing(back.s)).toBe(0);
    back.s.destroy();
    // A refused rest turns nobody: used up by the first one, then faced again.
    const m = room({ uses: 1 });
    m.objects.find((o) => o.id === "rp")!.facing = 2;
    const refused = await setup([m]);
    await refused.s.act("interact");
    await refused.s.act("turnLeft");
    await refused.s.act("turnLeft");
    refused.rests.length = 0;
    await refused.s.act("interact");
    expect(refused.rests.map((e) => e.phase)).toEqual(["refused"]);
    expect(facing(refused.s)).toBe(0);
    refused.s.destroy();
  });

  it("a dice heal is rolled once and shared over the turns", async () => {
    const { s, rests } = await setup([room({ heal: "3", turns: 2 })], { pausedKeys: "step" });
    await s.act("interact");
    s.pause();
    await s.step("wait");
    await s.step("wait");
    expect(rests.filter((e) => e.phase === "turn").map((e) => e.healed)).toEqual([1, 2]);
    expect(hp(s)).toBe(7);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "complete", total: 3 });
    s.destroy();
  });

  it("a key press gets up and keeps the HP; interact only gets up", async () => {
    const { s, rests, logs } = await setup([room()]);
    await s.act("interact");
    s.pause();
    await s.step("wait");
    await s.step("wait");
    s.resume();
    expect(hp(s)).toBe(6);
    expect(await s.act("interact")).toBe(true);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "input", total: 2 });
    expect(logs).toContain("You get up (+2 HP).");
    expect(rests.filter((e) => e.phase === "start")).toHaveLength(1); // it didn't start again
    expect(hp(s)).toBe(6);
    // A movement key gets up too.
    await s.act("interact");
    expect(rests[rests.length - 1].phase).toBe("start");
    await s.act("turnLeft");
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "input" });
    s.destroy();
  });

  it("restinterrupt: cancel() keeps the rest and drops the input, whatever it was", async () => {
    vi.useFakeTimers();
    const { s, rests } = await setup([room({ turns: 20, turnMs: 1000 })], { mode: "turnBased" });
    const asked: SessionEvents["restinterrupt"][] = [];
    s.on("restinterrupt", (e) => { asked.push(e); e.cancel(); });
    await s.act("interact");
    await vi.advanceTimersByTimeAsync(1100);
    const { x, z, facing } = s.getState();
    for (const action of ["moveBackward", "turnLeft", "interact", "wait"] as const) expect(await s.act(action)).toBe(false);
    expect(await s.detectMagic()).toEqual({ ok: false, reason: "busy" });
    expect(s.pickUp([])).toEqual([]);
    expect(asked).toHaveLength(6);
    expect(asked[0]).toMatchObject({ id: "rp", x: 2, z: 1, done: 1, turns: 20, by: "input" });
    expect(s.getState()).toMatchObject({ x, z, facing });
    expect(rests.filter((e) => e.phase === "end")).toEqual([]);
    // It goes on, and a cancel() that comes too late does nothing.
    await vi.advanceTimersByTimeAsync(1000);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "turn", done: 2 });
    s.destroy();
  });

  it("restinterrupt without cancel() ends the rest; endRest() ends it without asking, also while paused", async () => {
    const { s, rests } = await setup([room({ turns: 20, turnMs: 1000 })], { mode: "turnBased" });
    let asked = 0;
    s.on("restinterrupt", () => { asked++; });
    expect(s.endRest()).toBe(false);
    await s.act("interact");
    expect(asked).toBe(0);
    expect(await s.act("turnLeft")).toBe(true);
    expect(asked).toBe(1);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "input" });
    await s.act("turnRight");
    await s.act("interact");
    s.pause();
    expect(s.endRest()).toBe(true);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "input" });
    expect(asked).toBe(1);
    s.destroy();
  });

  it("restinterrupt isn't fired by what the player doesn't choose", async () => {
    vi.useFakeTimers();
    const { s, rests } = await setup([room({ turns: 20, turnMs: 1000 })], { mode: "turnBased" });
    s.on("restinterrupt", (e) => e.cancel());
    await s.act("interact");
    s.setHp(hp(s) - 1);
    await vi.advanceTimersByTimeAsync(1100);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "damaged" });
    s.destroy();
  });

  it("host damage between turns interrupts (damaged), keeping the HP gained", async () => {
    const { s, rests } = await setup([room()]);
    await s.act("interact");
    s.pause();
    await s.step("wait");
    s.setHp(3);
    await s.step("wait");
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "damaged", total: 1 });
    expect(hp(s)).toBe(3);
    s.destroy();
  });

  it("a monster swing interrupts (attacked)", async () => {
    // An awake hostile goblin next to the rest point's row, out of the way, chasing.
    const { s, rests } = await setup([room({}, [goblin("g", 5, 2, { dormant: "no", behaviour: "chase", attackBonus: -20 })])], { party: { maxHp: 100, hp: 50, stats: { ac: 30 } } });
    // Rest before it closes in (it starts unengaged: far enough to rest).
    await s.act("interact");
    const started = rests.some((e) => e.phase === "start");
    if (started) {
      s.pause();
      for (let i = 0; i < 8 && rests[rests.length - 1].phase !== "end"; i++) await s.step("wait");
      expect(rests[rests.length - 1].phase).toBe("end");
      expect(["attacked", "combat"]).toContain(rests[rests.length - 1].reason);
    } else {
      expect(rests[0]).toMatchObject({ phase: "refused", reason: "combat" });
    }
    s.destroy();
  });

  it("restart and a checkpoint restore end the rest (reason reset), with no log line", async () => {
    const l = room({}, [trap("cp", "checkpoint", 2, 3, { range: 2 })]);
    const { s, rests, logs } = await setup([l]);
    await s.act("wait"); // the checkpoint in range is saved
    expect(s.getLastCheckpoint()).not.toBeNull();
    await s.act("interact");
    await s.restoreCheckpoint();
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "reset" });
    await s.act("interact");
    await s.restart();
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "reset" });
    expect(logs.some((t) => t.startsWith("Your rest is interrupted"))).toBe(false);
    s.destroy();
  });
});

describe("refusals and uses", () => {
  it("at full HP the party can still rest: every turn passes, nothing heals, and it spends a use", async () => {
    const { s, rests, logs } = await setup([room({ uses: 1, turns: 3 })], { party: { maxHp: 10, stats: { ac: 30 } } });
    await s.act("interact");
    expect(rests).toEqual([expect.objectContaining({ phase: "start", usesLeft: 0, turns: 3 })]);
    s.pause();
    for (let i = 0; i < 3; i++) await s.step("wait");
    expect(rests.filter((e) => e.phase === "turn").map((e) => [e.done, e.healed])).toEqual([[1, 0], [2, 0], [3, 0]]);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "complete", done: 3, total: 0 });
    expect(logs).toContain("You finish resting.");
    expect(hp(s)).toBe(10);
    s.destroy();
  });

  it("reaching full HP partway doesn't end the rest", async () => {
    const { s, rests } = await setup([room({ heal: "20", turns: 4 })]); // 5 a turn, 6 missing
    await s.act("interact");
    s.pause();
    for (let i = 0; i < 4; i++) await s.step("wait");
    expect(rests.filter((e) => e.phase === "turn").map((e) => e.healed)).toEqual([5, 1, 0, 0]);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "end", reason: "complete", done: 4, total: 6 });
    s.destroy();
  });

  it("a use is spent when the rest starts; with none left the rest is refused", async () => {
    const { s, rests, logs } = await setup([room({ uses: 1, turns: 1 })]);
    await s.act("interact");
    expect(rests[0]).toMatchObject({ phase: "start", usesLeft: 0 });
    s.pause();
    await s.step("wait");
    s.resume();
    expect(rests.find((e) => e.phase === "turn")).toMatchObject({ healed: 6, usesLeft: 0 });
    s.setHp(5);
    await s.act("interact");
    expect(rests[rests.length - 1]).toMatchObject({ phase: "refused", reason: "used", usesLeft: 0 });
    expect(logs).toContain("You can't rest here again");
    s.destroy();
  });

  it("a rest interrupted before any HP still spends its use (no farming ambushes)", async () => {
    const { s, rests } = await setup([room({ uses: 1 })]);
    await s.act("interact");
    await s.act("turnLeft"); // up before any rest turn
    await s.act("turnRight");
    await s.act("interact");
    expect(rests[rests.length - 1]).toMatchObject({ phase: "refused", reason: "used", usesLeft: 0 });
    s.destroy();
  });

  it("refused with a hostile monster engaged", async () => {
    const { s, rests, logs } = await setup([room({}, [goblin("g", 3, 2, { dormant: "no", behaviour: "chase", attackBonus: -20 })])], { party: { maxHp: 100, hp: 50, stats: { ac: 30 } } });
    for (let i = 0; i < 3 && !s.inspect().engaged.length; i++) await s.act("wait");
    expect(s.inspect().engaged).toEqual(["g"]);
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); // the fight's opening turn settles
    expect(await s.act("interact")).toBe(true);
    expect(rests[rests.length - 1]).toMatchObject({ phase: "refused", reason: "combat" });
    expect(logs).toContain("You can't rest with enemies upon you");
    s.destroy();
  });
});

describe("ambushes", () => {
  it("a failed roll raises a failed skillcheck, spawns a copy of each template and ends the rest with them", async () => {
    const l = room({ ambushChance: 6 }, [goblin("g", 9, 9), goblin("h", 9, 8, { name: "Snik" })], [link("rp", "g"), link("rp", "h")]);
    const { s, rests, logs, fake } = await setup([l]);
    const checks: SessionEvents["skillcheck"][] = [];
    s.on("skillcheck", (e) => checks.push(e));
    await s.act("interact");
    s.pause();
    await s.step("wait");
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ check: "ambush", success: false, actor: "party", dice: "d6", direction: "over", target: 7, sourceId: "rp" });
    const end = rests[rests.length - 1];
    expect(end).toMatchObject({ phase: "end", reason: "ambush", total: 0 });
    expect(end.monsters!.map((m) => [m.id, m.templateId, m.name])).toEqual([["g~spawn1", "g", "goblin"], ["h~spawn2", "h", "Snik"]]);
    expect(logs).toContain("Something attacks your camp!");
    expect(hp(s)).toBe(4); // no heal on the ambush turn
    const added = fake.calls.addObject.map((c) => (c[0] as PlacedObject).id);
    expect(added).toEqual(expect.arrayContaining(["g~spawn1", "h~spawn2"]));
    const inspected = s.inspect().monsters.map((m) => m.id);
    expect(inspected).toEqual(expect.arrayContaining(["g~spawn1", "h~spawn2"]));
    s.destroy();
  });

  it("a passed roll raises a passed skillcheck and the rest goes on; no templates or chance 0 roll nothing", async () => {
    const safe = room({ ambushChance: 0 }, [goblin("g", 9, 9)], [link("rp", "g")]);
    const none = room({ ambushChance: 6 });
    for (const l of [safe, none]) {
      const { s, rests } = await setup([l]);
      const checks: unknown[] = [];
      s.on("skillcheck", (e) => checks.push(e));
      await s.act("interact");
      s.pause();
      await s.step("wait");
      expect(checks).toEqual([]);
      expect(rests[rests.length - 1].phase).toBe("turn");
      s.destroy();
    }
    // Chance 1: some turns pass (1 in 6 fails).
    const { s, rests } = await setup([room({ ambushChance: 1, turns: 24 }, [goblin("g", 9, 9)], [link("rp", "g")])], { party: { maxHp: 100, hp: 1, stats: { ac: 30 } } });
    const checks: SessionEvents["skillcheck"][] = [];
    s.on("skillcheck", (e) => checks.push(e));
    await s.act("interact");
    s.pause();
    for (let i = 0; i < 24 && rests[rests.length - 1].phase !== "end"; i++) await s.step("wait");
    expect(checks.length).toBeGreaterThan(0);
    for (const c of checks) expect(c.success).toBe(c.roll! >= 2);
    const passed = checks.filter((c) => c.success).length;
    expect(rests.filter((e) => e.phase === "turn")).toHaveLength(passed);
    s.destroy();
  });

  it("a checkpoint with a living copy restores it; the same rest replays the same rolls", async () => {
    const l = room({ ambushChance: 3 }, [goblin("g", 9, 9), trap("cp", "checkpoint", 2, 3, { range: 2 })], [link("rp", "g")]);
    const { s, rests } = await setup([l]);
    await s.act("wait"); // saved here
    const saved = s.getLastCheckpoint()!;
    const rolls: number[] = [];
    s.on("skillcheck", (e) => rolls.push(e.roll!));
    const play = async () => {
      await s.act("interact");
      s.pause();
      for (let i = 0; i < 6 && rests[rests.length - 1].phase !== "end"; i++) await s.step("wait");
      s.resume();
    };
    await play();
    const first = rolls.splice(0);
    await s.restoreCheckpoint(saved);
    await play();
    expect(rolls).toEqual(first);
    s.destroy();
  });

  it("a copy saved in a checkpoint comes back where it stood", async () => {
    const l = room({ ambushChance: 6 }, [goblin("g", 9, 9), trap("cp", "checkpoint", 2, 5, { range: 2 })], [link("rp", "g")]);
    const { s } = await setup([l], { party: { maxHp: 100, hp: 50, stats: { ac: 30 } } });
    await s.act("interact");
    s.pause();
    await s.step("wait");
    s.resume();
    const copy = s.inspect().monsters.find((m) => m.id === "g~spawn1")!;
    expect(copy).toBeDefined();
    // Calm it down (a debugger patch) so no fight holds the checkpoint back.
    s.patchMonster("g~spawn1", { hostile: false, alerted: false, engaged: false });
    // Turn round and take one step into the checkpoint's range. One only: the copy appears in a random cell, never
    // next to the party, so it can stand in the way of a second step.
    await s.act("turnLeft");
    await s.act("turnLeft");
    expect(s.getLastCheckpoint()).toBeNull();
    expect(await s.act("moveForward")).toBe(true);
    const saved = s.getLastCheckpoint();
    expect(saved).not.toBeNull();
    const at = s.inspect().monsters.find((m) => m.id === "g~spawn1")!.state;
    expect(saved!.version).toBe(6);
    await s.restart();
    expect(s.inspect().monsters.some((m) => m.id === "g~spawn1")).toBe(false);
    await s.restoreCheckpoint(saved!);
    const back = s.inspect().monsters.find((m) => m.id === "g~spawn1")!;
    expect(back.state).toMatchObject({ x: at.x, z: at.z });
    s.destroy();
  });

  it("a slain copy stays gone on a revisit", async () => {
    const l = room({ ambushChance: 6 }, [goblin("g", 9, 9)], [link("rp", "g")]);
    const b = createLevel("B", 6, 6);
    b.id = "B";
    b.cells.solid.fill(0);
    const { s, fake } = await setup([l, b]);
    await s.act("interact");
    s.pause();
    await s.step("wait");
    s.resume();
    s.patchMonster("g~spawn1", { hp: 0 });
    await s.teleport("B", 2, 2);
    await s.teleport("A", 2, 2);
    const built = fake.built[fake.built.length - 1];
    expect(built.level.objects.some((o) => o.id === "g~spawn1")).toBe(false);
    expect(s.inspect().monsters.find((m) => m.id === "g~spawn1")?.state.dead).toBe(true);
    s.destroy();
  });
});
