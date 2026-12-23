/** Pressure plate tints in a session: the look follows the sim's `held` flag. */
import { describe, expect, it, vi } from "vitest";
import { makeSession } from "./testing/fakeLive";
import type { Level, PlacedObject } from "../model/types";
import type { CheckpointState } from "./checkpoint";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const { createLevel } = await import("../model/ops");
const { defaultProps, getTrapType } = await import("../traps/registry");

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const UP = { tint: "#0000ff", strength: 1 };
const DOWN = { tint: "#ff0000", strength: 0.5 };
const tinted = { tintUp: "#0000ff", tintDown: "#ff0000", tintDownStrength: 0.5 };

/** Open 8x8, the party at 2,2 facing north, a plate at 2,1 with `props`, a checkpoint on the same cell. */
function level(props: Record<string, unknown>, extra: PlacedObject[] = []): Level {
  const l = createLevel("A", 8, 8);
  l.id = "A";
  l.cells.solid.fill(0);
  l.objects.push(trap("plate", "pressurePlate", 2, 1, props), trap("cp", "checkpoint", 2, 1, { range: 0 }), ...extra);
  return l;
}
type Fake = Awaited<ReturnType<typeof makeSession>>["fake"];
const calls = (fake: Fake) => fake.calls.setObjectStateTint.filter((c) => c[0] === "plate").map((c) => c[1]);

describe("pressure plate tints (session)", () => {
  it("steps on: pressed tint; off: up tint, with no leave link; no repeat calls when nothing changes", async () => {
    const { s, fake } = await makeSession({ levels: [level(tinted)], start: { x: 2, z: 2 } });
    await s.ready;
    expect(calls(fake)).toEqual([]); // built on the up tint
    await s.act("moveForward");
    expect(calls(fake)).toEqual([DOWN]);
    await s.act("wait");
    await s.act("wait");
    expect(calls(fake)).toEqual([DOWN]);
    await s.act("moveBackward");
    expect(calls(fake)).toEqual([DOWN, UP]);
    s.destroy();
  });

  it("a plate with both colours None never gets a state tint", async () => {
    const { s, fake } = await makeSession({ levels: [level({})], start: { x: 2, z: 2 } });
    await s.ready;
    await s.act("moveForward");
    await s.act("moveBackward");
    expect(fake.calls.setObjectStateTint).toEqual([]);
    s.destroy();
  });

  it("only a pressed colour: leaving returns to no state tint (null)", async () => {
    const { s, fake } = await makeSession({ levels: [level({ tintDown: "#ff0000" })], start: { x: 2, z: 2 } });
    await s.ready;
    await s.act("moveForward");
    await s.act("moveBackward");
    expect(calls(fake)).toEqual([{ tint: "#ff0000", strength: 1 }, null]);
    s.destroy();
  });

  it("a spent (rearm once) plate stays on the up tint after a second step", async () => {
    const { s, fake } = await makeSession({ levels: [level({ ...tinted, rearm: "once" })], start: { x: 2, z: 2 } });
    await s.ready;
    await s.act("moveForward");
    await s.act("moveBackward");
    expect(calls(fake)).toEqual([DOWN, UP]);
    await s.act("moveForward");
    await s.act("moveBackward");
    expect(calls(fake)).toEqual([DOWN, UP]);
    s.destroy();
  });

  it("a hidden plate shows its tint once it is held (it stays hidden, so it is only told, not drawn)", async () => {
    const { s, fake } = await makeSession({ levels: [level({ ...tinted, hidden: true })], start: { x: 2, z: 2 } });
    await s.ready;
    await s.act("moveForward");
    expect(calls(fake)).toEqual([DOWN]);
    s.destroy();
  });

  it("a held plate shows the pressed tint on a revisit and after a checkpoint restore", async () => {
    const other = createLevel("B", 8, 8);
    other.id = "B";
    other.cells.solid.fill(0);
    const { s, fake } = await makeSession({ levels: [level(tinted), other], start: { x: 2, z: 2 } });
    await s.ready;
    await s.act("moveForward");
    await settle();
    const saved = JSON.parse(JSON.stringify(s.getLastCheckpoint()!)) as CheckpointState;
    await s.teleport("B", 1, 1);
    fake.calls.setObjectStateTint.length = 0;
    await s.teleport("A", 2, 1);
    expect(calls(fake)).toEqual([DOWN]);
    fake.calls.setObjectStateTint.length = 0;
    await s.act("moveBackward");
    await s.restoreCheckpoint(saved);
    expect(calls(fake)[calls(fake).length - 1]).toEqual(DOWN);
    s.destroy();
  });

  it("host setTint is separate: it calls setObjectTint, and the state tint is unaffected", async () => {
    const { s, fake } = await makeSession({ levels: [level(tinted)], start: { x: 2, z: 2 } });
    await s.ready;
    expect(s.setTint("plate", "#00ff00")).toBe(true);
    await s.act("moveForward");
    expect(calls(fake)).toEqual([DOWN]);
    expect(s.setTint("plate", null)).toBe(true);
    expect(fake.calls.setObjectTint[fake.calls.setObjectTint.length - 1]).toEqual(["plate", null]);
    s.destroy();
  });

  it("a water plate follows wet and dry", async () => {
    const l = level({ ...tinted, who: "water", waterLevel: 1, rearm: "always" });
    const { s, fake } = await makeSession({ levels: [l], start: { x: 5, z: 5 } });
    await s.ready;
    s.addFluid(1, 1, "water", 1);
    s.addFluid(2, 1, "water", 1);
    await s.act("wait");
    expect(calls(fake)).toEqual([DOWN]);
    s.destroy();
  });
});
