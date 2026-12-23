import { describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** Open 8x8; the party starts at 2,2 facing north. A checkpoint one step ahead (2,1); a lethal needle two steps ahead (2,0). */
function level(): Level {
  const l = createLevel("A", 8, 8);
  l.cells.solid.fill(0);
  l.objects.push(
    trap("cp", "checkpoint", 2, 1, { range: 0 }),
    trap("kill", "needle", 2, 0, { damage: "99", saveVs: "none", lethal: true, rearm: "always" }),
  );
  return l;
}

describe("respawn and restoring from death", () => {
  it("restoreCheckpoint revives the dead party at the saved cell with the saved HP, without a second death", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    const saved = s.getLastCheckpoint()!;
    const savedHp = s.getState().hp;
    expect(await s.act("moveForward")).toBe(true);
    s.setHp(0);
    expect(s.getState().dead).toBe(true);
    expect(await s.act("moveBackward")).toBe(false);
    const deaths: unknown[] = [], reasons: string[] = [];
    s.on("death", (e) => deaths.push(e));
    s.on("levelchange", (e) => reasons.push(e.reason));
    await s.restoreCheckpoint();
    expect(deaths).toHaveLength(0);
    expect(reasons).toContain("checkpoint");
    const st = s.getState();
    expect(st.dead).toBe(false);
    expect(st.hp).toBe(savedHp);
    expect({ x: st.x, z: st.z, facing: st.facing }).toEqual({ x: saved.at.x, z: saved.at.z, facing: saved.at.facing });
    expect(await s.act("turnLeft")).toBe(true);
    s.destroy();
  });

  it("rolls everything back: tokens and turn", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    const turn = s.getState().turn;
    const tokens = s.getTokens();
    s.setToken("gems", 3);
    s.setToken("flag", true);
    expect(await s.act("wait")).toBe(true);
    s.setHp(0);
    expect(s.getState().dead).toBe(true);
    expect(await s.respawn()).toBe("checkpoint");
    expect(s.getState().turn).toBe(turn);
    expect(s.getTokens()).toEqual(tokens);
    expect(s.getState().dead).toBe(false);
    s.destroy();
  });

  it("respawn() restarts when there is no checkpoint, fresh and after restart()", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    expect(await s.respawn()).toBe("restart");
    expect(s.getState()).toMatchObject({ x: 2, z: 2, turn: 0, dead: false });
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    s.setHp(0);
    await s.restart();
    expect(s.getLastCheckpoint()).toBeNull();
    s.setHp(0);
    expect(s.getState().dead).toBe(true);
    expect(await s.respawn()).toBe("restart");
    const st = s.getState();
    expect(st).toMatchObject({ x: 2, z: 2, turn: 0, dead: false });
    expect(st.hp).toBe(st.maxHp);
    s.destroy();
  });

  it("respawn() called from a death handler works and leaves the session idle", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    expect(await s.act("moveForward")).toBe(true); // checkpoint
    await settle();
    let result: Promise<string> | null = null;
    s.on("death", () => { result = s.respawn(); });
    expect(await s.act("moveForward")).toBe(true); // onto the lethal needle
    expect(result).not.toBeNull();
    expect(await result).toBe("checkpoint");
    const st = s.getState();
    expect(st.dead).toBe(false);
    expect(st.busy).toBe(false);
    expect({ x: st.x, z: st.z }).toEqual({ x: 2, z: 1 });
    expect(await s.act("turnRight")).toBe(true);
    s.destroy();
  });

  it("restoreCheckpoint waits for a running action; a bad state still throws at once", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    const saved = s.getLastCheckpoint()!;
    const move = s.act("moveForward");
    expect(s.getState().busy).toBe(true);
    const done = s.restoreCheckpoint();
    await move;
    await done;
    expect(s.getState().busy).toBe(false);
    expect({ x: s.getState().x, z: s.getState().z }).toEqual({ x: saved.at.x, z: saved.at.z });
    const bad = s.act("moveForward");
    await expect(s.restoreCheckpoint({ nope: 1 } as never)).rejects.toThrow(/Roguelike/);
    await bad;
    s.destroy();
  });

  it("respawn() from a death handler with no checkpoint waits for the killing action before restarting", async () => {
    const l = createLevel("A", 8, 8);
    l.cells.solid.fill(0);
    l.objects.push(trap("kill", "needle", 2, 1, { damage: "99", saveVs: "none", lethal: true, rearm: "always" }));
    const { s } = await makeSession({ levels: [l] });
    await s.ready;
    let result: Promise<string> | null = null;
    let busyThen = false;
    s.on("death", () => { busyThen = s.getState().busy; result = s.respawn(); });
    await s.act("moveForward"); // straight onto the needle
    expect(busyThen).toBe(true);
    expect(await result).toBe("restart");
    expect(s.getState()).toMatchObject({ x: 2, z: 2, turn: 0, dead: false, busy: false });
    expect(await s.act("turnLeft")).toBe(true);
    s.destroy();
  });

  it("a restore waiting on an action restores the checkpoint it was called with, and drops queued input", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    await s.act("turnRight");
    await settle();
    expect(s.getLastCheckpoint()).toBeNull();
    s.setToken("marker", 1);
    // Save a first checkpoint by hand-restoring nothing: walk past the checkpoint, then go back.
    await s.act("turnLeft");
    expect(await s.act("moveForward")).toBe(true);
    await settle();
    const first = s.getLastCheckpoint()!;
    await s.act("moveBackward");
    const move = s.act("moveForward"); // back onto the checkpoint cell: a newer save once it settles
    const queued = s.act("turnRight");
    const done = s.restoreCheckpoint();
    await move;
    expect(await queued).toBe(false);
    await done;
    expect(s.getState().turn).toBe(first.turn);
    s.destroy();
  });

  it("respawn() on a destroyed session rejects", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    s.destroy();
    await expect(s.respawn()).rejects.toThrow(/destroyed/);
  });

  it("the same rng-dependent action rolls the same after a respawn", async () => {
    const l = level();
    l.objects.push(trap("t", "needle", 2, 1, { damage: "1", saveVs: "poison", saveTarget: 12, lethal: false, rearm: "always" }));
    const { s } = await makeSession({ levels: [l] });
    await s.ready;
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint (and the needle)
    await settle();
    const rolls: (number | undefined)[] = [];
    s.on("skillcheck", (e) => rolls.push(e.roll));
    s.fire("t");
    s.setHp(0);
    expect(await s.respawn()).toBe("checkpoint");
    s.fire("t");
    expect(rolls).toHaveLength(2);
    expect(rolls[1]).toBe(rolls[0]);
    s.destroy();
  });
});
