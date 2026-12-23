import { describe, expect, it } from "vitest";
import { EditorStore } from "../../model/store";
import { createProject } from "../../model/ops";
import { appliesUnchanged, committedNumber, readNumber, typedNumber, type NumberRule } from "./numberField";

const int: NumberRule = { min: 0, max: 10, integer: true };
const float: NumberRule = { min: 0, max: 1, integer: false };

describe("readNumber", () => {
  it("reads whole numbers and fractions, null for anything else", () => {
    expect(readNumber("5.7", int)).toBe(5);
    expect(readNumber("0.25", float)).toBe(0.25);
    for (const t of ["", "-", "abc", "Infinity"]) expect(readNumber(t, float)).toBeNull();
  });
});

describe("typedNumber", () => {
  it("applies a new number in range", () => {
    expect(typedNumber("7", int, 5, false)).toBe(7);
    expect(typedNumber("0.5", float, 1, false)).toBe(0.5);
  });
  it("waits on out of range, blank, a lone minus and the current value", () => {
    for (const t of ["99", "-1", "", "-", "5"]) expect(typedNumber(t, int, 5, false)).toBeNull();
  });
  it("applies the current value when mixed", () => expect(typedNumber("5", int, 5, true)).toBe(5));
});

describe("a number that isn't set yet (automatic depth, unticked height)", () => {
  it("is set by typing it or pressing Enter, not by clicking in and out", () => {
    expect(appliesUnchanged(false, true, true)).toBe(true);
    expect(appliesUnchanged(false, true, false)).toBe(false);
    expect(typedNumber("5", int, 5, appliesUnchanged(false, true, true))).toBe(5);
    expect(committedNumber("5", int, 5, appliesUnchanged(false, true, true))).toEqual({ apply: 5, reset: false });
    expect(committedNumber("5", int, 5, appliesUnchanged(false, true, false))).toEqual({ apply: null, reset: true });
  });
  it("changes nothing for a set number; mixed always applies", () => {
    expect(appliesUnchanged(false, false, true)).toBe(false);
    expect(appliesUnchanged(true, false, false)).toBe(true);
  });
});

describe("committedNumber", () => {
  const unchanged = { apply: null, reset: true };
  it("resets text that isn't a number", () => expect(committedNumber("abc", int, 5, false)).toEqual(unchanged));
  it("clamps", () => {
    expect(committedNumber("99", int, 5, false)).toEqual({ apply: 10, reset: false });
    expect(committedNumber("-4", int, 5, false)).toEqual({ apply: 0, reset: false });
  });
  it("doesn't apply an unchanged value", () => {
    expect(committedNumber("5", int, 5, false)).toEqual(unchanged);
    expect(committedNumber("5.7", int, 5, false)).toEqual(unchanged);
    expect(committedNumber("99", int, 10, false)).toEqual(unchanged);
    expect(committedNumber("0.5", float, 0.5, false)).toEqual(unchanged);
  });
  it("applies a value equal to current when mixed", () => expect(committedNumber("5", int, 5, true)).toEqual({ apply: 5, reset: false }));
});

describe("clicking in and out of a number box", () => {
  const rule: NumberRule = { min: 10, max: 400, integer: true };
  /** A monster scaled to 150% and back again with Undo, so there is something to redo. */
  function undone() {
    const store = new EditorStore(createProject());
    store.place = { kind: "monster" };
    store.placeObject(3, 3);
    const id = store.level.objects[0].id;
    store.updateObject(id, { scale: 1 }, "scale");
    store.updateObject(id, { scale: 1.5 }, "scale");
    store.undo();
    expect(store.history.canRedo).toBe(true);
    return { store, id };
  }
  const scaleOf = (s: EditorStore) => s.level.objects[0].scale;

  it("keeps redo and adds no undo step", () => {
    const { store, id } = undone();
    const r = committedNumber("100", rule, 100, false);
    if (r.apply !== null) store.updateObject(id, { scale: r.apply / 100 }, "scale");
    expect(store.history.canRedo).toBe(true);
    store.redo();
    expect(scaleOf(store)).toBe(1.5);
    store.undo();
    store.undo();
    expect(scaleOf(store)).toBeUndefined(); // the step before, not an empty one
  });

  it("needs the guard: writing an equal value does add a step and clear redo", () => {
    const { store, id } = undone();
    store.updateObject(id, { scale: 1 }, "scale");
    expect(store.history.canRedo).toBe(false);
  });
});
