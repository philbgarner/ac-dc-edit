import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createStateRng } from "./rng";

describe("createStateRng", () => {
  it("gives the same sequence as atomic-core's makeRng", () => {
    for (const seed of [0, 1, 42, 123456789, 0xffffffff]) {
      const a = makeRng(seed), b = createStateRng(seed);
      for (let i = 0; i < 50; i++) expect(b.next()).toBe(a());
    }
  });
  it("setState(getState()) replays the same values", () => {
    const r = createStateRng(9);
    r.next();
    const s = r.getState();
    const first = [r.next(), r.next(), r.next()];
    r.setState(s);
    expect([r.next(), r.next(), r.next()]).toEqual(first);
  });
  it("never returns 1, even from the state that would give exactly 1", () => {
    const rng = createStateRng(1);
    rng.setState(653637408); // the state whose next state is 0xffffffff
    expect(rng.next()).toBeLessThan(1);
    expect(rng.getState()).toBe(0xffffffff);
  });

  it("rejects bad states", () => {
    const r = createStateRng(1);
    for (const bad of [-1, 1.5, 2 ** 32, NaN, Infinity]) expect(() => r.setState(bad)).toThrow(/rng state/);
    expect(() => r.setState("3" as unknown as number)).toThrow(/rng state/);
  });
});
