import { describe, expect, it } from "vitest";
import type { Link, LinkEvent, PlacedObject } from "../model/types";
import { countedEvent, legacyEvents, linkLabel, linkListens, mainEvent, nextUnusedEvent, objectEvents, oppositeAction, pairOf } from "./linkEvents";

const trap = (id: string, trapType: string): PlacedObject => ({ id, kind: "trap", trapType, x: 0, z: 0, props: {} });
let n = 0;
const link = (from: string, event?: LinkEvent, to = "door", action: Link["action"] = "activate"): Link => ({ id: `k${n++}`, from, to, action, ...(event !== undefined ? { event } : {}) });

describe("objectEvents", () => {
  it("lists each type's events", () => {
    expect(objectEvents(trap("p", "pressurePlate"), [])).toEqual(["enter", "leave"]);
    expect(objectEvents(trap("a", "areaTrigger"), [])).toEqual(["enter", "leave"]);
    expect(objectEvents(trap("t", "tripwire"), [])).toEqual(["enter"]);
    expect(objectEvents(trap("b", "wallButton"), [])).toEqual(["interact"]);
    expect(objectEvents(trap("l", "lever"), [])).toEqual(["on", "off"]);
    expect(objectEvents(trap("c", "treasureTamper"), [])).toEqual(["tamper"]);
    for (const t of ["receiver", "timer", "glyph", "darts", "broadcast"]) expect(objectEvents(trap("x", t), [])).toEqual([]);
    const sign: PlacedObject = { id: "s", kind: "decoration", x: 0, z: 0, props: { type: "sign" } };
    expect(objectEvents(sign, [])).toEqual([]);
  });
  it("adds per-object legacy events carried by the object's own links, in LINK_EVENTS order", () => {
    const p = trap("p", "pressurePlate");
    const links = [link("p", "tamper"), link("p", "interact"), link("other", "on"), link("p", "any"), link("p", "enter")];
    expect(objectEvents(p, links)).toEqual(["enter", "leave", "interact", "tamper"]);
    expect(legacyEvents(p, links)).toEqual(["interact", "tamper"]);
    expect(objectEvents(trap("t", "tripwire"), [link("t", "leave")])).toEqual(["enter", "leave"]);
    // A bad value from a file isn't an event.
    expect(objectEvents(p, [{ ...link("p"), event: "jump" as LinkEvent }])).toEqual(["enter", "leave"]);
  });
});

describe("countedEvent / mainEvent", () => {
  const p = trap("p", "pressurePlate");
  const lv = trap("l", "lever");
  it("pairs: the first event with no links, or when some link listens to it", () => {
    expect(countedEvent(p, [])).toBe("enter");
    expect(countedEvent(p, [link("p", "enter")])).toBe("enter");
    expect(countedEvent(p, [link("p", "leave"), link("p", "enter")])).toBe("enter");
    expect(countedEvent(p, [link("p", "any")])).toBe("enter");
    expect(countedEvent(p, [link("p")])).toBe("enter"); // absent = any
  });
  it("pairs: the second when only it is listened to (a leave-only plate, an off-only lever)", () => {
    expect(countedEvent(p, [link("p", "leave")])).toBe("leave");
    expect(countedEvent(lv, [link("l", "off")])).toBe("off");
    expect(countedEvent(lv, [link("l", "off"), link("l", "on")])).toBe("on");
  });
  it("pairs: the first when only legacy events are listened to", () => {
    expect(countedEvent(p, [link("p", "interact")])).toBe("enter");
  });
  it("single-event types: their event; others: undefined", () => {
    expect(countedEvent(trap("b", "wallButton"), [link("b", "enter")])).toBe("interact");
    expect(countedEvent(trap("c", "treasureTamper"), [])).toBe("tamper");
    expect(countedEvent(trap("r", "receiver"), [])).toBeUndefined();
    expect(mainEvent(trap("r", "timer"), [link("r")])).toBeUndefined();
    expect(mainEvent(p, [link("p", "leave")])).toBe("leave");
    expect(pairOf(trap("t", "tripwire"))).toBeNull();
    expect(pairOf(lv)).toEqual(["on", "off"]);
  });
});

describe("quest token triggers", () => {
  const blank = trap("t", "tokenTrigger");
  const cond: PlacedObject = { ...blank, props: { condition: "gems>=3" } };
  it("without a condition: no events, no pair, nothing counted (all links fire)", () => {
    expect(objectEvents(blank, [])).toEqual([]);
    expect(pairOf(blank)).toBeNull();
    expect(countedEvent(blank, [link("t")])).toBeUndefined();
    expect(objectEvents({ ...blank, props: { condition: "  " } }, [])).toEqual([]);
  });
  it("with a condition: on/off, like a lever", () => {
    expect(objectEvents(cond, [])).toEqual(["on", "off"]);
    expect(pairOf(cond)).toEqual(["on", "off"]);
    expect(countedEvent(cond, [])).toBe("on");
    expect(countedEvent(cond, [link("t", "off")])).toBe("off");
  });
  it("a leftover on link after clearing the condition shows as a legacy event", () => {
    expect(legacyEvents(blank, [link("t", "on")])).toEqual(["on"]);
    expect(countedEvent(blank, [link("t", "on")])).toBeUndefined();
  });
});

describe("nextUnusedEvent", () => {
  const p = trap("p", "pressurePlate");
  it("goes any → enter → leave, then any when every event is used", () => {
    const links: Link[] = [];
    const next = () => nextUnusedEvent(p, links, "door");
    expect(next()).toBe("any");
    links.push(link("p", "any"));
    expect(next()).toBe("enter");
    links.push(link("p", "enter"));
    expect(next()).toBe("leave");
    links.push(link("p", "leave"));
    expect(next()).toBe("any");
    // Links to other targets don't count; an absent event counts as any.
    expect(nextUnusedEvent(p, [link("p", "any", "other"), link("p", undefined)], "door")).toBe("enter");
  });
});

describe("helpers", () => {
  it("oppositeAction swaps open/close, enable/disable, lock/unlock and keeps the rest", () => {
    expect(oppositeAction("open")).toBe("close");
    expect(oppositeAction("close")).toBe("open");
    expect(oppositeAction("enable")).toBe("disable");
    expect(oppositeAction("disable")).toBe("enable");
    expect(oppositeAction("lock")).toBe("unlock");
    expect(oppositeAction("unlock")).toBe("lock");
    expect(oppositeAction("toggle")).toBe("toggle");
    expect(oppositeAction("activate")).toBe("activate");
  });
  it("linkListens: absent and any listen to everything, others to their own event", () => {
    expect(linkListens({}, "leave")).toBe(true);
    expect(linkListens({ event: "any" }, "on")).toBe(true);
    expect(linkListens({ event: "enter" }, "enter")).toBe(true);
    expect(linkListens({ event: "enter" }, "leave")).toBe(false);
  });
  it("linkLabel: the action, prefixed by a specific event", () => {
    expect(linkLabel({ action: "open" })).toBe("open");
    expect(linkLabel({ action: "open", event: "any" })).toBe("open");
    expect(linkLabel({ action: "open", event: "enter" })).toBe("enter: open");
  });
});
