import { describe, expect, it, vi } from "vitest";
import { createEmitter } from "./events";

type M = { a: number; b: string };

describe("createEmitter", () => {
  it("delivers to subscribers until they unsubscribe", () => {
    const e = createEmitter<M>();
    const seen: number[] = [];
    const off = e.on("a", (n) => seen.push(n));
    e.emit("a", 1);
    e.emit("b", "ignored");
    off();
    e.emit("a", 2);
    expect(seen).toEqual([1]);
  });

  it("once fires a single time, and off/clear remove handlers", () => {
    const e = createEmitter<M>();
    const once = vi.fn();
    const fn = vi.fn();
    e.once("b", once);
    e.on("b", fn);
    e.emit("b", "x");
    e.emit("b", "y");
    expect(once).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(2);
    e.off("b", fn);
    e.emit("b", "z");
    expect(fn).toHaveBeenCalledTimes(2);
    e.on("a", fn);
    e.clear();
    e.emit("a", 1);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("a throwing handler doesn't stop the others", () => {
    const onError = vi.fn();
    const e = createEmitter<M>(onError);
    const after = vi.fn();
    e.on("a", () => { throw new Error("boom"); });
    e.on("a", after);
    e.emit("a", 1);
    expect(after).toHaveBeenCalledWith(1);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), "a");
  });
});
