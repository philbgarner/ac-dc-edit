import { describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

function level(): Level {
  const l = createLevel("A", 8, 8);
  l.cells.solid.fill(0);
  l.objects.push(
    trap("t", "needle", 2, 1, { damage: "1", saveVs: "poison", saveTarget: 12, lethal: false, rearm: "always" }),
    trap("cp", "checkpoint", 2, 1, { range: 0 }),
  );
  return l;
}

describe("skillcheck event", () => {
  it("fires with levelId and turn before the damage event of the same action", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    expect(await s.act("moveForward")).toBe(true); // onto the needle's cell, so it can hurt the party
    await settle();
    const seen: string[] = [];
    let check: { levelId: string; turn: number; check: string } | undefined;
    s.on("skillcheck", (e) => { seen.push("skillcheck"); check = e; });
    s.on("damage", () => seen.push("damage"));
    s.fire("t");
    expect(seen[0]).toBe("skillcheck");
    expect(check).toMatchObject({ levelId: s.getState().levelId, check: "save", actor: "party", dice: "d20", target: 12 });
    expect(typeof check!.turn).toBe("number");
    s.destroy();
  });

  it("a checkpoint restore emits no skillcheck, and the same action rolls the same again", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    const rolls: (number | undefined)[] = [];
    s.on("skillcheck", (e) => rolls.push(e.roll));
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint: saved
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    rolls.length = 0;
    s.fire("t");
    expect(rolls).toHaveLength(1);
    const first = rolls[0];
    await s.restoreCheckpoint();
    expect(rolls).toHaveLength(1); // restoring itself rolled nothing
    s.fire("t");
    expect(rolls).toEqual([first, first]);
    s.destroy();
  });
});
