import { describe, expect, it, vi } from "vitest";
import type { Level, Link, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const link = (id: string, from: string, to: string, event: Link["event"], action: Link["action"] = "activate"): Link => ({ id, from, to, event, action });

/** Two levers into an AND gate, whose on/off links open/close a door. */
function level(): Level {
  const l = createLevel("A", 8, 8);
  l.cells.solid.fill(0);
  l.objects.push(
    trap("a", "lever", 1, 1, { name: "Left lever" }),
    trap("b", "lever", 3, 1),
    trap("g", "gateAnd", 6, 6),
    trap("door", "door", 5, 5),
  );
  l.links.push(link("l1", "a", "g", "any"), link("l2", "b", "g", "any"), link("l3", "g", "door", "on", "open"), link("l4", "g", "door", "off", "close"));
  return l;
}

describe("logic gates in a session", () => {
  it("inspect() lists the gate with its inputs; an AND drives a door through on/off links", async () => {
    const { s } = await makeSession({ levels: [level()] });
    await s.ready;
    expect(await s.act("wait")).toBe(true); // the first step boots the gates
    const gateOf = () => s.inspect().traps.find((t) => t.id === "g")!;
    const doorOf = () => s.inspect().traps.find((t) => t.id === "door")!.door!;
    expect(gateOf().gate).toEqual({ op: "and", inputs: [{ from: "a", name: "Left lever", on: false }, { from: "b", name: "Lever", on: false }] });
    expect(gateOf().state.on).toBe(false);
    expect(s.inspect().traps.find((t) => t.id === "a")!.gate).toBeUndefined();

    s.fire("a");
    expect(doorOf().open).toBe(false);
    s.fire("b");
    expect(gateOf().state.on).toBe(true);
    expect(gateOf().gate!.inputs.map((i) => i.on)).toEqual([true, true]);
    expect(doorOf().open).toBe(true);

    expect(await s.act("wait")).toBe(true);
    s.fire("a"); // flips the left lever off
    expect(gateOf().state.on).toBe(false);
    expect(doorOf().open).toBe(false);
    s.destroy();
  });
});
