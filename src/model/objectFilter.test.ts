import { describe, expect, it } from "vitest";
import { CHIPS, chipOf, isShown, parseHidden, serializeHidden, type ChipId } from "./objectFilter";
import { getTrapType, isTriggerType } from "../traps/registry";

describe("chipOf", () => {
  it("maps every non-trap kind to its chip", () => {
    expect(chipOf({ kind: "playerStart" })).toBe("start");
    expect(chipOf({ kind: "stairs" })).toBe("stairs");
    expect(chipOf({ kind: "decoration" })).toBe("furniture");
    expect(chipOf({ kind: "monster" })).toBe("monsters");
    expect(chipOf({ kind: "loot" })).toBe("loot");
    expect(chipOf({ kind: "item" })).toBe("items");
  });

  it("splits traps like the map's icon colour: triggers and \"both\" vs effects", () => {
    expect(chipOf({ kind: "trap", trapType: "pressurePlate" })).toBe("triggers");
    expect(chipOf({ kind: "trap", trapType: "timer" })).toBe("triggers"); // both
    expect(chipOf({ kind: "trap", trapType: "glyph" })).toBe("triggers"); // both
    expect(chipOf({ kind: "trap", trapType: "spikes" })).toBe("effects");
  });

  it("gives logic gates their own chip, after Triggers; timers and receivers stay under Triggers", () => {
    for (const trapType of ["gateAnd", "gateOr", "gateNot"]) expect(chipOf({ kind: "trap", trapType })).toBe("gates");
    expect(chipOf({ kind: "trap", trapType: "receiver" })).toBe("triggers");
    const ids = CHIPS.map((c) => c.id);
    expect(ids.indexOf("gates")).toBe(ids.indexOf("triggers") + 1);
    expect(CHIPS.find((c) => c.id === "gates")).toMatchObject({ label: "Gates", colour: "gate" });
  });

  it("puts a door where isTriggerType does", () => {
    const want = isTriggerType(getTrapType("door")) ? "triggers" : "effects";
    expect(chipOf({ kind: "trap", trapType: "door" })).toBe(want);
  });

  it("has 10 chips with unique ids", () => {
    expect(new Set(CHIPS.map((c) => c.id)).size).toBe(10);
  });
});

describe("isShown", () => {
  it("shows everything with no chips hidden, and hides a hidden chip's kinds", () => {
    expect(isShown({ kind: "monster" }, new Set())).toBe(true);
    const hidden = new Set<ChipId>(["monsters", "effects"]);
    expect(isShown({ kind: "monster" }, hidden)).toBe(false);
    expect(isShown({ kind: "trap", trapType: "spikes" }, hidden)).toBe(false);
    expect(isShown({ kind: "trap", trapType: "lever" }, hidden)).toBe(true);
    expect(isShown({ kind: "decoration" }, hidden)).toBe(true);
  });
});

describe("parseHidden / serializeHidden", () => {
  it("keeps the gates chip, and parses a stored list from before it", () => {
    expect([...parseHidden(JSON.stringify(["gates", "triggers"]))].sort()).toEqual(["gates", "triggers"]);
    expect([...parseHidden(JSON.stringify(["triggers", "effects"]))].sort()).toEqual(["effects", "triggers"]);
  });

  it("drops unknown ids and non-strings", () => {
    expect([...parseHidden(JSON.stringify(["loot", "bogus", 3, "__proto__", "items"]))].sort()).toEqual(["items", "loot"]);
  });

  it("treats missing or bad values as every chip on", () => {
    for (const raw of [null, undefined, "", "{", "not json", "{\"a\":1}", "42", "null"]) expect(parseHidden(raw).size).toBe(0);
  });

  it("round-trips", () => {
    const s = new Set<ChipId>(["start", "triggers", "furniture"]);
    expect(parseHidden(serializeHidden(s))).toEqual(s);
    expect(parseHidden(serializeHidden(new Set())).size).toBe(0);
  });
});
