import { describe, expect, it } from "vitest";
import { createBladeAnimator } from "./bladeAnimator";

describe("blade animator", () => {
  it("steps 2, flipped 1, 0, then nothing on successive turns after the fire turn", () => {
    const a = createBladeAnimator();
    a.fire("b", 5);
    expect(a.tick(5)).toEqual([]); // the caller already showed frame 1 on the fire turn
    expect(a.tick(6)).toEqual([{ id: "b", frame: 2, flipped: false }]);
    expect(a.tick(7)).toEqual([{ id: "b", frame: 1, flipped: true }]);
    expect(a.tick(8)).toEqual([{ id: "b", frame: 0, flipped: false }]);
    expect(a.tick(9)).toEqual([]);
  });

  it("cancel stops a swing mid-flight", () => {
    const a = createBladeAnimator();
    a.fire("b", 5);
    expect(a.tick(6)).toEqual([{ id: "b", frame: 2, flipped: false }]);
    a.cancel("b");
    expect(a.tick(7)).toEqual([]);
    expect(a.tick(8)).toEqual([]);
  });

  it("does nothing when no turn passes", () => {
    const a = createBladeAnimator();
    a.fire("b", 5);
    expect(a.tick(6)).toEqual([{ id: "b", frame: 2, flipped: false }]);
    expect(a.tick(6)).toEqual([]);
    expect(a.tick(6)).toEqual([]);
  });

  it("animates blades independently", () => {
    const a = createBladeAnimator();
    a.fire("x", 1);
    a.fire("y", 2);
    expect(a.tick(2)).toEqual([{ id: "x", frame: 2, flipped: false }]);
    expect(a.tick(3)).toEqual([{ id: "x", frame: 1, flipped: true }, { id: "y", frame: 2, flipped: false }]);
    expect(a.tick(4)).toEqual([{ id: "x", frame: 0, flipped: false }, { id: "y", frame: 1, flipped: true }]);
    expect(a.tick(5)).toEqual([{ id: "y", frame: 0, flipped: false }]);
  });

  it("restarts when refired mid-animation", () => {
    const a = createBladeAnimator();
    a.fire("b", 1);
    expect(a.tick(2)).toEqual([{ id: "b", frame: 2, flipped: false }]);
    // The refire is its second swing, so it goes the other way: mirrored on the way out.
    expect(a.fire("b", 2)).toEqual({ id: "b", frame: 1, flipped: true });
    expect(a.tick(2)).toEqual([]);
    expect(a.tick(3)).toEqual([{ id: "b", frame: 2, flipped: false }]);
    expect(a.tick(4)).toEqual([{ id: "b", frame: 1, flipped: false }]);
    expect(a.tick(5)).toEqual([{ id: "b", frame: 0, flipped: false }]);
  });

  it("clear forgets running animations", () => {
    const a = createBladeAnimator();
    a.fire("b", 1);
    a.clear();
    expect(a.tick(2)).toEqual([]);
  });

  it("alternates swing direction each time it fires: the mirrored 1/3 frame moves from last to first", () => {
    const a = createBladeAnimator();
    const swing = (t: number) => [a.fire("b", t).flipped, ...[1, 2, 3].map((k) => a.tick(t + k)[0]?.flipped)];
    expect(swing(10)).toEqual([false, false, true, false]); // 1/3, full, 1/3 mirrored, rest
    expect(swing(20)).toEqual([true, false, false, false]); // 1/3 mirrored, full, 1/3, rest
    expect(swing(30)).toEqual([false, false, true, false]);
    // Each blade keeps its own count; clear() resets them.
    expect(a.fire("c", 40).flipped).toBe(false);
    a.clear();
    expect(a.fire("b", 50).flipped).toBe(false);
  });

  it("swinging is true from the fire until the blade is back to recessed, and false after cancel or clear", () => {
    const a = createBladeAnimator();
    expect(a.swinging("b")).toBe(false);
    a.fire("b", 10);
    expect(a.swinging("b")).toBe(true);
    a.tick(11);
    a.tick(12);
    expect(a.swinging("b")).toBe(true);
    a.tick(13);
    expect(a.swinging("b")).toBe(false);
    a.fire("b", 20);
    a.cancel("b");
    expect(a.swinging("b")).toBe(false);
    a.fire("b", 30);
    a.clear();
    expect(a.swinging("b")).toBe(false);
  });

  it("a spinning disc stays half out and spinning, stops for a turn, then retracts", () => {
    const a = createBladeAnimator();
    expect(a.fire("d", 5, 2)).toEqual({ id: "d", frame: 1, flipped: false, spinning: true });
    expect(a.tick(5)).toEqual([]);
    expect(a.tick(6)).toEqual([]);
    expect(a.tick(7)).toEqual([]); // still spinning on turn fired + spinTurns
    expect(a.swinging("d")).toBe(true);
    expect(a.tick(8)).toEqual([{ id: "d", frame: 1, flipped: false, spinning: false }]);
    expect(a.tick(9)).toEqual([{ id: "d", frame: 0, flipped: false, spinning: false }]);
    expect(a.swinging("d")).toBe(false);
    expect(a.tick(10)).toEqual([]);
  });

  it("refiring a spinning disc restarts it; a long idle gap goes straight to recessed", () => {
    const a = createBladeAnimator();
    a.fire("d", 1, 3);
    a.tick(3);
    a.fire("d", 3, 1);
    expect(a.tick(4)).toEqual([]);
    expect(a.tick(5)).toEqual([{ id: "d", frame: 1, flipped: false, spinning: false }]);
    a.fire("d", 10, 1);
    expect(a.tick(30)).toEqual([{ id: "d", frame: 0, flipped: false, spinning: false }]);
  });
});
