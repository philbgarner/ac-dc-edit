import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clockShouldRun, createActionQueue, createTurnClock, type ClockConditions } from "./clock";

describe("createTurnClock", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("fires an idle tick every tickMs while running", () => {
    const onIdleTick = vi.fn();
    const clock = createTurnClock({ tickMs: 250, onIdleTick });
    clock.start();
    vi.advanceTimersByTime(249);
    expect(onIdleTick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdleTick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(750);
    expect(onIdleTick).toHaveBeenCalledTimes(4);
  });

  it("does nothing until started", () => {
    const onIdleTick = vi.fn();
    const clock = createTurnClock({ tickMs: 100, onIdleTick });
    clock.reset();
    vi.advanceTimersByTime(1000);
    expect(onIdleTick).not.toHaveBeenCalled();
    expect(clock.running).toBe(false);
  });

  it("reset() pushes the next idle tick out a full tickMs", () => {
    const onIdleTick = vi.fn();
    const clock = createTurnClock({ tickMs: 250, onIdleTick });
    clock.start();
    vi.advanceTimersByTime(200);
    clock.reset();
    vi.advanceTimersByTime(200);
    expect(onIdleTick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(onIdleTick).toHaveBeenCalledTimes(1);
  });

  it("stop() silences the clock and start() restarts the countdown", () => {
    const onIdleTick = vi.fn();
    const clock = createTurnClock({ tickMs: 100, onIdleTick });
    clock.start();
    vi.advanceTimersByTime(50);
    clock.stop();
    vi.advanceTimersByTime(1000);
    expect(onIdleTick).not.toHaveBeenCalled();
    clock.start();
    vi.advanceTimersByTime(100);
    expect(onIdleTick).toHaveBeenCalledTimes(1);
  });

  it("a tick handler that stops the clock isn't re-armed", () => {
    const clock = createTurnClock({ tickMs: 100, onIdleTick: () => clock.stop() });
    const spy = vi.spyOn(clock, "stop");
    clock.start();
    vi.advanceTimersByTime(1000);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("setTickMs clamps to 16 and applies from the next arm", () => {
    const onIdleTick = vi.fn();
    const clock = createTurnClock({ tickMs: 100, onIdleTick });
    clock.setTickMs(1);
    expect(clock.tickMs).toBe(16);
    clock.start();
    vi.advanceTimersByTime(16);
    expect(onIdleTick).toHaveBeenCalledTimes(1);
  });
});

describe("createActionQueue", () => {
  it("is one deep: the newest item wins", () => {
    const q = createActionQueue<string>();
    expect(q.push("a")).toBeUndefined();
    expect(q.push("b")).toBe("a");
    expect(q.size).toBe(1);
    expect(q.take()).toBe("b");
    expect(q.take()).toBeUndefined();
  });

  it("clear() empties it", () => {
    const q = createActionQueue<string>();
    q.push("a");
    expect(q.clear()).toBe("a");
    expect(q.size).toBe(0);
  });
});

describe("clockShouldRun", () => {
  const on: ClockConditions = { mode: "auto", current: true, paused: false, dead: false, destroyed: false, combat: false };
  it("follows the mode: realtime always, auto outside combat, turn-based never", () => {
    const table: [ClockConditions["mode"], boolean, boolean][] = [
      ["realtime", false, true], ["realtime", true, true],
      ["auto", false, true], ["auto", true, false],
      ["turnBased", false, false], ["turnBased", true, false],
    ];
    for (const [mode, combat, want] of table) expect(clockShouldRun({ ...on, mode, combat })).toBe(want);
  });

  it("never runs while nobody can play", () => {
    expect(clockShouldRun({ ...on, current: false })).toBe(false);
    expect(clockShouldRun({ ...on, paused: true })).toBe(false);
    expect(clockShouldRun({ ...on, dead: true })).toBe(false);
    expect(clockShouldRun({ ...on, destroyed: true })).toBe(false);
  });

  it("runs while resting in every mode, but not while paused, dead or with no level", () => {
    for (const mode of ["auto", "realtime", "turnBased"] as const) for (const combat of [false, true]) expect(clockShouldRun({ ...on, mode, combat, resting: true })).toBe(true);
    expect(clockShouldRun({ ...on, mode: "turnBased", resting: true, paused: true })).toBe(false);
    expect(clockShouldRun({ ...on, mode: "turnBased", resting: true, dead: true })).toBe(false);
    expect(clockShouldRun({ ...on, mode: "turnBased", resting: true, current: false })).toBe(false);
    expect(clockShouldRun({ ...on, mode: "turnBased", resting: true, destroyed: true })).toBe(false);
    expect(clockShouldRun({ ...on, mode: "turnBased", resting: false })).toBe(false);
  });

  it("modalOpen (an open talk) stops the clock in every mode and wins over resting", () => {
    for (const mode of ["auto", "realtime", "turnBased"] as const) for (const resting of [false, true]) {
      expect(clockShouldRun({ ...on, mode, modalOpen: true, resting })).toBe(false);
    }
    expect(clockShouldRun({ ...on, mode: "realtime", modalOpen: false })).toBe(true);
  });

  it("has no combat-menu input: only the mode and the fight decide while someone can play", () => {
    expect(Object.keys(on).sort()).toEqual(["combat", "current", "dead", "destroyed", "mode", "paused"]);
    expect(clockShouldRun({ ...on, mode: "realtime", combat: true })).toBe(true);
  });
});
