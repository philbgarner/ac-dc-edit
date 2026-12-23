import { describe, expect, it } from "vitest";
import type { Level, Link, PlacedObject } from "../model/types";
import { feedsBack, gateInputs, gateOp, gateOrder, gateValue, gateWarnings, inputKind, isGate } from "./gates";

const obj = (id: string, trapType: string, props: Record<string, unknown> = {}): PlacedObject => ({ id, kind: "trap", trapType, x: 0, z: 0, props });
const link = (from: string, to: string, extra: Partial<Link> = {}): Link => ({ id: `${from}>${to}>${Math.random()}`, from, to, action: "activate", event: "any", ...extra });
const lv = (objects: PlacedObject[], links: Link[]): Pick<Level, "objects" | "links"> => ({ objects, links });

describe("isGate / gateOp", () => {
  it("knows the three gate types and nothing else", () => {
    expect(gateOp(obj("a", "gateAnd"))).toBe("and");
    expect(gateOp(obj("o", "gateOr"))).toBe("or");
    expect(gateOp(obj("n", "gateNot"))).toBe("not");
    expect(isGate(obj("t", "timer"))).toBe(false);
    expect(isGate({ kind: "decoration", trapType: "gateAnd" })).toBe(false);
    expect(isGate(undefined)).toBe(false);
    expect(gateOp(obj("p", "pressurePlate"))).toBeUndefined();
  });
});

describe("gateValue", () => {
  it("AND: all on, and false with no inputs", () => {
    expect(gateValue("and", [])).toBe(false);
    expect(gateValue("and", [true])).toBe(true);
    expect(gateValue("and", [true, false])).toBe(false);
    expect(gateValue("and", [true, true])).toBe(true);
  });
  it("OR: any on", () => {
    expect(gateValue("or", [])).toBe(false);
    expect(gateValue("or", [false, false])).toBe(false);
    expect(gateValue("or", [false, true])).toBe(true);
  });
  it("NOT / NOR: none on", () => {
    expect(gateValue("not", [])).toBe(true);
    expect(gateValue("not", [false])).toBe(true);
    expect(gateValue("not", [true])).toBe(false);
    expect(gateValue("not", [false, false])).toBe(true);
    expect(gateValue("not", [false, true])).toBe(false);
  });
});

describe("inputKind", () => {
  it("plates, areas, levers, gates and destructible furniture are level inputs; the rest pulse", () => {
    for (const t of ["pressurePlate", "areaTrigger", "lever", "gateAnd", "gateOr", "gateNot"]) expect(inputKind(obj("x", t)), t).toBe("level");
    for (const t of ["wallButton", "tripwire", "treasureTamper", "glyph", "timer", "receiver", "alarm", "spikes"]) expect(inputKind(obj("x", t)), t).toBe("pulse");
    expect(inputKind(obj("x", "tokenTrigger", { condition: "gems>=3" }))).toBe("level");
    expect(inputKind(obj("x", "tokenTrigger", { key: "gems", condition: " " }))).toBe("pulse");
    expect(inputKind({ kind: "decoration", props: { destructible: true } })).toBe("level");
    expect(inputKind({ kind: "decoration", props: { type: "sign" } })).toBe("pulse");
  });
});

describe("gateInputs", () => {
  it("lists sources in link order, de-duplicated, skipping missing objects", () => {
    const level = lv([obj("g", "gateAnd"), obj("a", "pressurePlate"), obj("b", "lever")], [
      link("b", "g"), link("a", "g"), link("b", "g", { event: "on" }), link("ghost", "g"), link("a", "other"),
    ]);
    expect(gateInputs(level, "g")).toEqual(["b", "a"]);
  });
});

describe("gateOrder", () => {
  it("puts a gate after the gates feeding it", () => {
    const level = lv([obj("c", "gateAnd"), obj("b", "gateNot"), obj("a", "gateOr"), obj("p", "pressurePlate")], [
      link("b", "c"), link("a", "b"), link("p", "a"),
    ]);
    expect(gateOrder(level).map((o) => o.id)).toEqual(["a", "b", "c"]);
  });
  it("survives a cycle: leftovers in placement order", () => {
    const level = lv([obj("x", "gateAnd"), obj("y", "gateOr"), obj("z", "gateNot"), obj("w", "gateOr")], [
      link("x", "y"), link("y", "x"), link("z", "z"), link("w", "x"),
    ]);
    expect(gateOrder(level).map((o) => o.id)).toEqual(["z", "w", "x", "y"]);
  });
});

describe("feedsBack", () => {
  it("finds direct, gate and non-gate loops", () => {
    expect(feedsBack(lv([], [link("n", "n")]), "n")).toBe(true);
    expect(feedsBack(lv([], [link("a", "b"), link("b", "a")]), "a")).toBe(true);
    expect(feedsBack(lv([], [link("a", "t"), link("t", "a")]), "a")).toBe(true); // through a timer
    expect(feedsBack(lv([], [link("a", "b"), link("b", "c"), link("p", "a")]), "a")).toBe(false);
  });
});

describe("gateWarnings", () => {
  it("warns about no inputs, no outputs, NOR and loops", () => {
    const g = obj("g", "gateAnd");
    expect(gateWarnings(lv([g], []), g)).toEqual([
      "⚠ No inputs: link triggers into it with the Link tool (K)",
      "⚠ Nothing linked out: its result changes nothing",
    ]);
    const n = obj("n", "gateNot");
    const level = lv([n, obj("a", "pressurePlate"), obj("b", "pressurePlate")], [link("a", "n"), link("b", "n"), link("n", "n")]);
    expect(gateWarnings(level, n)).toEqual([
      "⚠ NOT with several inputs acts as NOR: true only while none of them is",
      "Feeds back into itself: it changes at most once per turn (a loop blinks)",
    ]);
    expect(gateWarnings(level, obj("a", "pressurePlate"))).toEqual([]);
  });
});
