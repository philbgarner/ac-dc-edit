/** Furniture that gives light, in the simulator: links, destruction and snapshots. */
import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { Link, PlacedObject } from "../model/types";
import { createSimulator, type SimEvent } from "./simulate";
import { defaultProps, getTrapType, paramsFor } from "./registry";

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), ...props } });
const torch = (props: Record<string, unknown> = {}): PlacedObject =>
  ({ id: "torch", kind: "decoration", x: 5, z: 5, props: { ...defaultProps(paramsFor("decoration")), type: "torch", light: true, ...props } });
const link = (from: string, to: string, action: Link["action"], event?: Link["event"]): Link => ({ id: `${from}-${to}-${action}`, from, to, action, ...(event ? { event } : {}) });

function build(objects: PlacedObject[], links: Link[], from?: unknown) {
  const level = createLevel("T", 10, 10);
  level.cells.solid.fill(0);
  level.objects = objects;
  level.links = links;
  return createSimulator(level, makeRng(1), [], from === undefined ? {} : { from });
}
const here = { x: 1, z: 1 };
const switched = (evs: SimEvent[]) => evs.filter((e) => e.light).map((e) => e.light);

describe("lights in the simulator", () => {
  it("starts as authored; undefined for what isn't a light", () => {
    expect(build([torch()], []).lightOn("torch")).toBe(true);
    expect(build([torch({ lightStartsOn: false })], []).lightOn("torch")).toBe(false);
    const sim = build([torch({ light: false })], []);
    expect(sim.lightOn("torch")).toBeUndefined();
    expect(sim.setLight("torch", true, 1)).toEqual([]);
  });

  it("a lever toggles it", () => {
    const sim = build([trap("lever", "lever", 2, 2), torch({ name: "old lamp" })], [link("lever", "torch", "toggle")]);
    const off = sim.fire("lever", 1, here);
    expect(switched(off)).toEqual([{ id: "torch", on: false, by: "link" }]);
    expect(off.find((e) => e.light)).toMatchObject({ kind: "state", sourceId: "torch", text: "Old lamp: goes out" });
    const on = sim.fire("lever", 2, here);
    expect(on.find((e) => e.light)!.text).toBe("Old lamp: lit");
    expect(sim.lightOn("torch")).toBe(true);
  });

  it("a plate's enter and leave links light it and put it out", () => {
    const sim = build([trap("plate", "pressurePlate", 3, 1), torch({ lightStartsOn: false })], [link("plate", "torch", "enable", "enter"), link("plate", "torch", "disable", "leave")]);
    const step = (turn: number, x: number, px: number) => switched(sim.step({ turn, player: { x, z: 1 }, prev: { x: px, z: 1 } }));
    expect(step(1, 2, 1)).toEqual([]);
    expect(step(2, 3, 2)).toEqual([{ id: "torch", on: true, by: "link" }]);
    expect(step(3, 4, 3)).toEqual([{ id: "torch", on: false, by: "link" }]);
  });

  it("setLight reports a change once, by the host", () => {
    const sim = build([torch()], []);
    expect(sim.setLight("torch", true, 1)).toEqual([]);
    expect(switched(sim.setLight("torch", false, 4))).toEqual([{ id: "torch", on: false, by: "host" }]);
    expect(sim.setLight("torch", false, 5)).toEqual([]);
  });

  it("destroyed, it is out and ignores links", () => {
    const sim = build([trap("lever", "lever", 2, 2), torch({ destructible: true, hp: 1 })], [link("lever", "torch", "enable")]);
    expect(switched(sim.damageFurniture("torch", 5, 1, here))).toEqual([]);
    expect(sim.lightOn("torch")).toBe(false);
    expect(switched(sim.fire("lever", 2, here))).toEqual([]);
    expect(sim.setLight("torch", true, 3)).toEqual([]);
  });

  it("a link into plain furniture still does nothing", () => {
    const sim = build([trap("lever", "lever", 2, 2), torch({ light: false })], [link("lever", "torch", "toggle")]);
    expect(sim.fire("lever", 1, here).filter((e) => e.sourceId === "torch")).toEqual([]);
  });

  it("furniture that starts giving light mid-game can be lit, put out and linked to", () => {
    const o = torch({ light: false });
    const sim = build([trap("lever", "lever", 2, 2), o], [link("lever", "torch", "toggle")]);
    o.props.light = true;
    expect(sim.lightOn("torch")).toBe(true);
    expect(switched(sim.setLight("torch", false, 1))).toEqual([{ id: "torch", on: false, by: "host" }]);
    expect(switched(sim.fire("lever", 2, here))).toEqual([{ id: "torch", on: true, by: "link" }]);
    o.props.light = false;
    expect(sim.lightOn("torch")).toBeUndefined();
    expect(switched(sim.fire("lever", 3, here))).toEqual([]);
  });

  it("a snapshot keeps the state; one without lights starts as authored; a bad one throws", () => {
    const sim = build([torch()], []);
    sim.setLight("torch", false, 1);
    const snap = JSON.parse(JSON.stringify(sim.snapshot()));
    expect(build([torch()], [], snap).lightOn("torch")).toBe(false);
    const old = build([torch({ light: false })], []).snapshot() as Record<string, unknown>;
    delete old.lights;
    expect(build([torch()], [], old).lightOn("torch")).toBe(true);
    const text = JSON.stringify(snap);
    expect(text).toContain('"on":false');
    expect(() => build([torch()], [], JSON.parse(text.replace('"on":false', '"on":"no"')))).toThrow(/wrong type/);
  });
});
