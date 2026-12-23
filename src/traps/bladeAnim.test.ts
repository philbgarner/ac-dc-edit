import { describe, expect, it } from "vitest";
import { BLADE_FRAMES, bladeEndTurn, bladeFrame, bladeRetracting, slideOut, slidesOut } from "./bladeAnim";

describe("bladeFrame", () => {
  it("is recessed when never fired", () => {
    expect(bladeFrame(undefined, 5)).toBe(0);
  });

  it("steps 1/3, full, 1/3, recessed on consecutive turns", () => {
    expect([5, 6, 7, 8, 100].map((t) => bladeFrame(5, t))).toEqual([1, 2, 1, 0, 0]);
  });

  it("restarts from a new fire turn", () => {
    expect([5, 6].map((t) => bladeFrame(5, t))).toEqual([1, 2]);
    expect([6, 7, 8, 9].map((t) => bladeFrame(6, t))).toEqual([1, 2, 1, 0]);
  });

  it("is recessed before the fire turn (rewind safety)", () => {
    expect(bladeFrame(5, 4)).toBe(0);
    expect(bladeFrame(5, 0)).toBe(0);
  });

  it("is back to recessed three turns after firing", () => {
    expect(BLADE_FRAMES).toBe(3);
    expect(bladeEndTurn(5)).toBe(8);
    expect(bladeFrame(5, bladeEndTurn(5) - 1)).toBe(1);
    expect(bladeFrame(5, bladeEndTurn(5))).toBe(0);
  });
});

describe("bladeRetracting", () => {
  it("is true only on the second 1/3-extended frame (two turns after firing)", () => {
    expect([5, 6, 7, 8].map((t) => bladeRetracting(5, t))).toEqual([false, false, true, false]);
    expect(bladeRetracting(undefined, 7)).toBe(false);
  });
});

describe("slideOut", () => {
  it("is 0, 1/3, full, 1/3, 0 over a swing", () => {
    expect([5, 6, 7, 8].map((t) => slideOut(bladeFrame(5, t)))).toEqual([1 / 3, 1, 1 / 3, 0]);
    expect(slideOut(0)).toBe(0);
  });

  it("only the disc slides", () => {
    expect(slidesOut("serratedDisc")).toBe(true);
    expect(slidesOut("axeBlade")).toBe(false);
  });
});
