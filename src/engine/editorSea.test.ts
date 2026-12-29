import { describe, expect, it } from "vitest";
import { effectiveFluids } from "../model/fluids";
import { createLevel } from "../model/ops";
import type { PlacedObject } from "../model/types";
import { defaultProps, getTrapType } from "../traps/registry";
import { editorSea, sameFluid } from "./editorSea";

const types = effectiveFluids({});
const sea = (id: string, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType: "sea", x: 0, z: 0, props: { ...defaultProps(getTrapType("sea")!.params), ...props } });

/** 6×1: rock, then floors 1, 0, -1, -2, -4. */
function beach(...objects: PlacedObject[]) {
  const l = createLevel("A", 6, 1);
  l.cells.solid.fill(0);
  l.cells.solid[0] = 1;
  l.cells.floorH.set([0, 1, 0, -1, -2, -4]);
  l.objects = objects;
  return l;
}
const typeOf = (r: ReturnType<typeof editorSea>, i: number) => types[r!.field.cellType[i] - 1]?.id;

describe("editorSea", () => {
  it("covers every open floor below the surface, up to it, in the sea's own fluid", () => {
    const r = editorSea(beach(sea("s", { fluid: "acid" })), types, []);
    expect([...r!.sea!.mask]).toEqual([0, 0, 0, 1, 1, 1]);
    expect(r!.sea!.surface).toBe(0);
    expect([...r!.field.mass]).toEqual([0, 0, 0, 1, 2, 4]);
    expect(typeOf(r, 3)).toBe("acid");
  });

  it("a fluid that doesn't flow plays as water", () => {
    expect(typeOf(editorSea(beach(sea("s", { fluid: "sand" })), types, []), 5)).toBe("water");
  });

  it("is null without a sea, with one that starts off or disabled, and when nothing is covered", () => {
    expect(editorSea(beach(), types, [])).toBeNull();
    expect(editorSea(beach(sea("s", { startsOpen: false })), types, [])).toBeNull();
    expect(editorSea(beach(sea("s", { startsEnabled: false })), types, [])).toBeNull();
    expect(editorSea(beach(sea("s", { height: -4 })), types, [])).toBeNull();
  });

  it("the highest sea wins, and a tide stands where it is on the first turn", () => {
    expect(editorSea(beach(sea("a", { height: -3 }), sea("b", { height: -1 })), types, [])!.sea!.surface).toBe(-7);
    expect(editorSea(beach(sea("s", { tide: true, lowHeight: -2 })), types, [])!.sea!.surface).toBe(-14);
    expect(editorSea(beach(sea("s", { tide: true, lowHeight: -2, tideStart: "high" })), types, [])!.sea!.surface).toBe(0);
  });

  it("blocked cells stay dry", () => {
    expect([...editorSea(beach(sea("s")), types, [{ x: 4, z: 0 }])!.sea!.mask]).toEqual([0, 0, 0, 1, 0, 1]);
  });

  it("draws the painted water without a sea, to its depth over each floor, and not on rock", () => {
    const l = beach();
    l.cells.water.set([7, 0, 7, 3, 0, 0]);
    const r = editorSea(l, types, [])!;
    expect(r.sea).toBeNull();
    expect([...r.field.mass].map((m) => Math.round(m * 7))).toEqual([0, 0, 7, 3, 0, 0]);
    expect(typeOf(r, 2)).toBe("water");
  });

  it("a sea covers painted water below its surface and leaves the rest standing", () => {
    const l = beach(sea("s", { fluid: "acid" }));
    l.cells.water.set([0, 7, 0, 0, 7, 0]);
    const r = editorSea(l, types, [])!;
    expect([...r.field.mass]).toEqual([0, 1, 0, 1, 2, 4]);
    expect([typeOf(r, 1), typeOf(r, 4)]).toEqual(["water", "acid"]);
  });

  it("sameFluid: equal for an unrelated edit, not for another height, type or floor", () => {
    const at = (props = {}, blocked: { x: number; z: number }[] = []) => editorSea(beach(sea("s", props)), types, blocked)!.field;
    expect(sameFluid(at(), at({ drowns: "9" }))).toBe(true);
    expect(sameFluid(at(), at({ height: 1 }))).toBe(false);
    expect(sameFluid(at(), at({ fluid: "acid" }))).toBe(false);
    expect(sameFluid(at(), at({}, [{ x: 4, z: 0 }]))).toBe(false);
  });
});
