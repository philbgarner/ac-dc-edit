import { describe, expect, it } from "vitest";
import { createFreezableClock } from "./freezeClock";

describe("createFreezableClock", () => {
  it("follows real time while running", () => {
    let t = 1000;
    const c = createFreezableClock(() => t);
    expect(c.now()).toBe(1000);
    t = 1250;
    expect(c.now()).toBe(1250);
    expect(c.frozen).toBe(false);
  });

  it("stands still while frozen and resumes without a jump", () => {
    let t = 0;
    const c = createFreezableClock(() => t);
    t = 100;
    c.freeze(true);
    expect(c.frozen).toBe(true);
    t = 5000;
    expect(c.now()).toBe(100);
    c.freeze(false);
    expect(c.now()).toBe(100);
    t = 5040;
    expect(c.now()).toBe(140);
  });

  it("ignores repeated freeze/unfreeze calls and accumulates several freezes", () => {
    let t = 0;
    const c = createFreezableClock(() => t);
    c.freeze(false);
    t = 10; c.freeze(true);
    t = 20; c.freeze(true); // still frozen since 10
    t = 30; c.freeze(false);
    t = 40; c.freeze(true);
    t = 100; c.freeze(false);
    expect(c.now()).toBe(100 - 20 - 60);
  });
});
