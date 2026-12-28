/** A Light placed on the map: links switch it, nothing else does, and its state is saved. */
import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { spriteForObject } from "../engine/placeholderAtlas";
import { lightOf } from "../model/lights";
import { createLevel } from "../model/ops";
import type { Link, PlacedObject } from "../model/types";
import { asLeft } from "../runtime/asLeft";
import { defaultProps, getTrapType, TRAP_TYPES } from "./registry";
import { createSimulator, type SimEvent } from "./simulate";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const lamp = (props: Record<string, unknown> = {}) => trap("lamp", "light", 5, 5, props);
const link = (from: string, to: string, action: Link["action"], event: Link["event"] = "any"): Link => ({ id: `${from}-${to}-${action}`, from, to, action, event });

function build(objects: PlacedObject[], links: Link[] = [], from?: unknown) {
  const level = createLevel("T", 10, 10);
  level.cells.solid.fill(0);
  level.objects = objects;
  level.links = links;
  return { level, sim: createSimulator(level, makeRng(1), [], from === undefined ? {} : { from }) };
}
const here = { x: 1, z: 1 };
const switched = (evs: SimEvent[]) => evs.filter((e) => e.light).map((e) => e.light);

describe("a placed Light", () => {
  it("is offered in the palette, with a light's defaults and no trap settings", () => {
    const def = TRAP_TYPES.find((t) => t.id === "light")!;
    expect(def.deprecated).toBeUndefined();
    expect(lightOf(lamp())).toEqual({ colour: "#ffaa55", brightness: 1, radius: 4 });
    expect(lightOf(lamp({ lightColour: "#00FF00", lightBrightness: 9, lightRadius: 2 }))).toEqual({ colour: "#00ff00", brightness: 2, radius: 2 });
    for (const key of ["hidden", "magical", "startsEnabled", "disarmChance", "rearm"]) expect(def.params.some((p) => p.key === key), key).toBe(false);
  });

  it("starts as authored and every link action does its part", () => {
    expect(build([lamp()]).sim.lightOn("lamp")).toBe(true);
    for (const [action, from, to] of [
      ["activate", true, false], ["activate", false, true], ["toggle", true, false], ["toggle", false, true],
      ["enable", false, true], ["open", false, true], ["unlock", false, true],
      ["disable", true, false], ["close", true, false], ["lock", true, false],
    ] as const) {
      const { sim } = build([trap("b", "wallButton", 2, 2), lamp({ lightStartsOn: from })], [link("b", "lamp", action)]);
      expect(switched(sim.fire("b", 1, here)), `${action} from ${from}`).toEqual([{ id: "lamp", on: to, by: "link" }]);
      expect(sim.lightOn("lamp")).toBe(to);
    }
    const { sim } = build([trap("b", "wallButton", 2, 2), lamp()], [link("b", "lamp", "enable")]);
    expect(switched(sim.fire("b", 1, here))).toEqual([]);
  });

  it("a plate lights it only while it is held", () => {
    const { sim } = build([trap("plate", "pressurePlate", 3, 1), lamp({ lightStartsOn: false })], [link("plate", "lamp", "enable", "enter"), link("plate", "lamp", "disable", "leave")]);
    const step = (turn: number, x: number, px: number) => switched(sim.step({ turn, player: { x, z: 1 }, prev: { x: px, z: 1 } }));
    expect(step(1, 3, 2)).toEqual([{ id: "lamp", on: true, by: "link" }]);
    expect(step(2, 4, 3)).toEqual([{ id: "lamp", on: false, by: "link" }]);
  });

  it("a logic gate switches it", () => {
    const { sim } = build([trap("l", "lever", 2, 2), trap("g", "gateNot", 4, 4), lamp()], [link("l", "g", "activate"), link("g", "lamp", "enable", "on"), link("g", "lamp", "disable", "off")]);
    sim.step({ turn: 1, player: here, prev: here });
    sim.fire("l", 2, here);
    sim.step({ turn: 3, player: here, prev: here });
    expect(sim.lightOn("lamp")).toBe(false);
  });

  it("walking over an unlinked one does nothing", () => {
    const { sim } = build([lamp()]);
    const evs = sim.step({ turn: 1, player: { x: 5, z: 5 }, prev: { x: 4, z: 5 } });
    expect(evs.filter((e) => e.sourceId === "lamp")).toEqual([]);
    expect(sim.lightOn("lamp")).toBe(true);
  });

  it("the host switches it, and the log has its name", () => {
    const { sim } = build([lamp({ name: "beacon" })]);
    expect(sim.setLight("lamp", false, 4)).toMatchObject([{ kind: "state", text: "Beacon: goes out", light: { id: "lamp", on: false, by: "host" } }]);
    expect(sim.setLight("lamp", false, 5)).toEqual([]);
  });

  it("a snapshot and the drawn level keep its state", () => {
    const { sim } = build([lamp()]);
    sim.setLight("lamp", false, 1);
    const again = build([lamp()], [], JSON.parse(JSON.stringify(sim.snapshot())));
    expect(again.sim.lightOn("lamp")).toBe(false);
    expect(asLeft(again.level, again.sim).objects[0].props.lightStartsOn).toBe(false);
  });

  it("draws nothing by default, one sprite for both looks, or one for each", () => {
    expect(spriteForObject(lamp())).toBeNull();
    expect(spriteForObject(lamp(), undefined, undefined, { editor: true })).toBe("SB_TRAP_light");
    const one = lamp({ sprite: "art/lamp" });
    expect([spriteForObject(one, true), spriteForObject(one, false)]).toEqual(["art/lamp", "art/lamp"]);
    const two = lamp({ sprite: "art/out", onSprite: "art/lit" });
    expect([spriteForObject(two), spriteForObject(two, false)]).toEqual(["art/lit", "art/out"]);
    expect(spriteForObject(lamp({ sprite: "art/out", onSprite: "art/lit", lightStartsOn: false }))).toBe("art/out");
  });
});
