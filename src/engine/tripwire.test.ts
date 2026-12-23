import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { DEFAULT_LINE_COLOR, isSnapped, tripwireDrawMode, tripwireDrawn, tripwireNear, tripwireStyle, wireSegment } from "./tripwire";

const o = (props: Record<string, unknown> = {}, extra: Partial<PlacedObject> = {}): PlacedObject => ({ id: "w", kind: "trap", trapType: "tripwire", x: 2, z: 3, props, ...extra });

describe("tripwireDrawMode", () => {
  it("is sprite only for a named sprite", () => {
    expect(tripwireDrawMode(o({ sprite: "wire" }))).toBe("sprite");
    expect(tripwireDrawMode(o({ sprite: "" }))).toBe("line");
    expect(tripwireDrawMode(o({ sprite: "   " }))).toBe("line");
    expect(tripwireDrawMode(o({ sprite: null }))).toBe("line");
    expect(tripwireDrawMode(o())).toBe("line");
  });
});

describe("isSnapped", () => {
  it("is spent, or activations at a set Max activations", () => {
    expect(isSnapped(o(), undefined)).toBe(false);
    expect(isSnapped(o(), { spent: false, activations: 5 })).toBe(false);
    expect(isSnapped(o(), { spent: true, activations: 1 })).toBe(true);
    expect(isSnapped(o({ maxActivations: 2 }), { spent: false, activations: 1 })).toBe(false);
    expect(isSnapped(o({ maxActivations: 2 }), { spent: false, activations: 2 })).toBe(true);
    expect(isSnapped(o({ maxActivations: 0 }), { spent: false, activations: 9 })).toBe(false);
    expect(isSnapped(o({ maxActivations: "x" }), { spent: false, activations: 9 })).toBe(false);
  });
});

describe("tripwireStyle", () => {
  it("defaults, validates the colour and clamps the width", () => {
    expect(tripwireStyle(o())).toEqual({ color: DEFAULT_LINE_COLOR, width: 2 });
    expect(tripwireStyle(o({ lineColor: "#FF0000", lineWidth: 5 }))).toEqual({ color: "#ff0000", width: 5 });
    expect(tripwireStyle(o({ lineColor: "red" })).color).toBe(DEFAULT_LINE_COLOR);
    expect(DEFAULT_LINE_COLOR).toBe("#70541c");
    expect(tripwireStyle(o({ lineColor: "#6b5d4a" })).color).toBe("#6b5d4a");
    expect(tripwireStyle(o({ lineColor: "#12345" })).color).toBe(DEFAULT_LINE_COLOR);
    expect(tripwireStyle(o({ lineColor: 5 })).color).toBe(DEFAULT_LINE_COLOR);
    expect(tripwireStyle(o({ lineWidth: 0 })).width).toBe(1);
    expect(tripwireStyle(o({ lineWidth: 99 })).width).toBe(8);
    expect(tripwireStyle(o({ lineWidth: "3" })).width).toBe(2);
    expect(tripwireStyle(o({ lineWidth: NaN })).width).toBe(2);
  });
});

describe("tripwireDrawn", () => {
  const ctx = (over: Partial<{ mode: "edit" | "preview"; showHidden: boolean; snapped: boolean; near: boolean }> = {}) => ({ mode: "preview" as const, showHidden: false, snapped: false, near: true, ...over });
  it("the editor always draws it, hidden or not", () => {
    expect(tripwireDrawn(o({ hidden: true }), ctx({ mode: "edit" }))).toBe(true);
  });
  it("in play: not hidden, or showHidden; never when snapped", () => {
    expect(tripwireDrawn(o({ hidden: false }), ctx())).toBe(true);
    expect(tripwireDrawn(o({ hidden: true }), ctx())).toBe(false);
    expect(tripwireDrawn(o({ hidden: true }), ctx({ showHidden: true }))).toBe(true);
    expect(tripwireDrawn(o({ hidden: false }), ctx({ snapped: true }))).toBe(false);
    expect(tripwireDrawn(o({ hidden: true }), ctx({ showHidden: true, snapped: true }))).toBe(false);
  });
});

describe("tripwireDrawn near rule", () => {
  const c = (over: Partial<{ mode: "edit" | "preview"; showHidden: boolean; snapped: boolean; near: boolean }> = {}) => ({ mode: "preview" as const, showHidden: false, snapped: false, near: true, ...over });
  it("the editor ignores near", () => {
    expect(tripwireDrawn(o({ hidden: true }), c({ mode: "edit", near: false, snapped: true }))).toBe(true);
  });
  it("in play, not near is never drawn, even shown or revealed", () => {
    expect(tripwireDrawn(o({ hidden: false }), c({ near: false }))).toBe(false);
    expect(tripwireDrawn(o({ hidden: true }), c({ near: false, showHidden: true }))).toBe(false);
  });
  it("in play, near follows the hidden and snapped rules", () => {
    expect(tripwireDrawn(o({ hidden: false }), c())).toBe(true);
    expect(tripwireDrawn(o({ hidden: true }), c())).toBe(false);
    expect(tripwireDrawn(o({ hidden: true }), c({ showHidden: true }))).toBe(true);
    expect(tripwireDrawn(o({ hidden: false }), c({ snapped: true }))).toBe(false);
  });
});

describe("tripwireNear", () => {
  const wire = o({}, { x: 2, z: 3, to: { x: 6, z: 3 } });
  it("is true on a covered cell and orthogonally beside first, middle and last", () => {
    expect(tripwireNear(wire, { x: 4, z: 3 })).toBe(true);
    for (const p of [{ x: 1, z: 3 }, { x: 2, z: 2 }, { x: 4, z: 4 }, { x: 6, z: 2 }, { x: 7, z: 3 }]) expect(tripwireNear(wire, p)).toBe(true);
  });
  it("is false diagonally and two cells away", () => {
    expect(tripwireNear(wire, { x: 1, z: 2 })).toBe(false);
    expect(tripwireNear(wire, { x: 7, z: 4 })).toBe(false);
    expect(tripwireNear(wire, { x: 0, z: 3 })).toBe(false);
    expect(tripwireNear(wire, { x: 4, z: 5 })).toBe(false);
  });
  it("handles a single cell, the map edge and a party off the grid", () => {
    const one = o({}, { x: 0, z: 0 });
    expect(tripwireNear(one, { x: 0, z: 1 })).toBe(true);
    expect(tripwireNear(one, { x: 1, z: 1 })).toBe(false);
    expect(tripwireNear(one, { x: -1, z: 0 })).toBe(true);
    expect(() => tripwireNear(one, { x: -99, z: 500 })).not.toThrow();
    expect(tripwireNear(one, { x: -99, z: 500 })).toBe(false);
  });
  it("uses supplied cells", () => {
    expect(tripwireNear(wire, { x: 9, z: 9 }, [{ x: 9, z: 8 }])).toBe(true);
  });
});

describe("wireSegment", () => {
  it("runs edge to edge along an axis-aligned span, at ankle height", () => {
    const s = wireSegment(o({}, { to: { x: 5, z: 3 } }), 3, 0)!;
    expect(s.ax).toBeCloseTo(2 * 3); // outer edge of the first cell
    expect(s.bx).toBeCloseTo(6 * 3); // outer edge of the last cell (x 5 spans 15..18)
    expect(s.az).toBeCloseTo(3.5 * 3);
    expect(s.bz).toBeCloseTo(3.5 * 3);
    expect(s.y).toBeCloseTo(0.12 * 3);
  });
  it("runs backwards and diagonally", () => {
    const back = wireSegment(o({}, { to: { x: 0, z: 3 } }), 1, 0)!;
    expect(back.ax).toBeCloseTo(3);
    expect(back.bx).toBeCloseTo(0);
    const d = wireSegment(o({}, { to: { x: 4, z: 7 } }), 1, 0)!;
    expect(d.ax).toBeCloseTo(2.5 - (2 / Math.hypot(2, 4)) * 0.5);
    expect(d.bz).toBeCloseTo(7.5 + (4 / Math.hypot(2, 4)) * 0.5);
  });
  it("applies offsets and the floor height, and is null without a span", () => {
    const s = wireSegment(o({}, { to: { x: 5, z: 3 }, offsetX: 0.25, offsetZ: -0.25, offsetY: 0.5 }), 1, 2)!;
    expect(s.ax).toBeCloseTo(2.25);
    expect(s.az).toBeCloseTo(3.25);
    expect(s.y).toBeCloseTo(2 + 0.12 + 0.5);
    expect(wireSegment(o(), 3, 0)).toBeNull();
    expect(wireSegment(o({}, { to: { x: 2, z: 3 } }), 3, 0)).toBeNull();
  });
});
